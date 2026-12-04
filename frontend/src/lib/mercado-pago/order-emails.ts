import { z } from "zod";
import { getOrder, privateOrderUrl, publicOrder, type CheckoutConfig } from "./checkout";
import { renderOrderEmail, type OrderEmailEvent } from "./order-email-template";
import { AVARIS_TENANT_ID } from "./storefront";
import { gmailTransport, readGmailSender } from "./gmail";

const senderSchema = z.object({
  apiKey: z.string().trim().min(1),
  from: z.email(),
  replyTo: z.email(),
});

const messageSchema = z.object({
  from: z.string(),
  reply_to: z.email(),
  to: z.tuple([z.email()]),
  subject: z.string(),
  html: z.string(),
  text: z.string(),
});

type Message = z.infer<typeof messageSchema>;
type Sender = { from: string; replyTo: string } & (
  { type: "resend"; apiKey: string } | { type: "gmail"; credentials: NonNullable<Awaited<ReturnType<typeof readGmailSender>>> }
);
type EmailJob = {
  id: string;
  order_id: string;
  event: OrderEmailEvent;
  occurred_at: string;
  lease_token: string;
  attempts: number;
  payload: unknown;
  transport?: "resend" | "gmail" | null;
  smtp_started?: boolean;
};

class EmailFailure extends Error {
  constructor(readonly code: string, readonly retryable: boolean) {
    super(code);
  }
}

function trustedImage(source: string | null, storefrontOrigin: string) {
  if (!source) return null;
  try {
    const url = new URL(source);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
    if (url.origin === storefrontOrigin && url.pathname.startsWith("/products/")) return url.href;
    const storageOrigin = process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (storageOrigin && url.origin === new URL(storageOrigin).origin && url.pathname.startsWith("/storage/v1/object/public/")) {
      return url.href;
    }
  } catch {
    return null;
  }
  return null;
}

async function saveJob(config: CheckoutConfig, job: EmailJob, patch: object) {
  const { data, error } = await config.db.from("checkout_email_jobs").update(patch)
    .eq("id", job.id).eq("state", "pending").eq("lease_token", job.lease_token).select("id").maybeSingle();
  if (error || !data) throw new Error("No se pudo actualizar el aviso de Avaris.");
}

async function prepareMessage(config: CheckoutConfig, sender: Sender, job: EmailJob) {
  const order = await getOrder(config, job.order_id);
  if (order.status !== "paid" || !order.sale_id) throw new EmailFailure("order_not_paid", false);
  let notice: Parameters<typeof renderOrderEmail>[1];
  if (job.event === "order_shipped") {
    if (!order.carrier || !order.tracking) throw new EmailFailure("missing_tracking", false);
    notice = { event: job.event, date: job.occurred_at, carrier: order.carrier, tracking: order.tracking };
  } else {
    notice = { event: job.event, date: job.occurred_at };
  }
  const from = "Avaris Moda Atemporal <" + sender.from + ">";
  if (job.payload !== null) {
    const saved = messageSchema.parse(job.payload);
    if ((job.transport && job.transport !== sender.type) || saved.from !== from) {
      throw new EmailFailure("sender_changed", false);
    }
    return saved;
  }

  const details = await publicOrder(config, order);
  const message = renderOrderEmail({
    ...details,
    items: details.items.map((item) => ({ ...item, imageUrl: trustedImage(item.imageUrl, config.origin) })),
    orderUrl: privateOrderUrl(config, order.id),
  }, notice);
  const payload = messageSchema.parse({
    ...message, from, reply_to: sender.replyTo, to: [order.buyer.email],
  });
  // Keep retries identical when the provider may have accepted the original request.
  await saveJob(config, job, { payload, transport: sender.type });
  return payload;
}

async function sendMessage(config: CheckoutConfig, sender: Sender, job: EmailJob, message: Message) {
  if (sender.type === "gmail") {
    // SMTP has no idempotency key. Record the attempt before sending so an
    // interrupted worker cannot automatically send the same email twice.
    await saveJob(config, job, { smtp_started: true });
    const id = "<avaris." + job.id + "@gmail.com>";
    try {
      await gmailTransport(sender.credentials).sendMail({
        from: message.from, replyTo: message.reply_to, to: message.to,
        subject: message.subject, html: message.html, text: message.text, messageId: id,
      });
      return id;
    } catch (error) {
      const code = (error as { responseCode?: number } | null)?.responseCode;
      if (typeof code === "number" && code >= 400 && code < 500) {
        throw new EmailFailure("gmail_" + code, true);
      }
      throw new EmailFailure(typeof code === "number" && code >= 500 ? "gmail_" + code : "gmail_delivery_uncertain", false);
    }
  }
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + sender.apiKey,
      "Content-Type": "application/json",
      "Idempotency-Key": "avaris-order-email/" + job.id,
    },
    body: JSON.stringify(message),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    const retryable = [408, 409, 429].includes(response.status) || response.status >= 500;
    throw new EmailFailure("provider_" + response.status, retryable);
  }
  return z.object({ id: z.string().min(1) }).parse(await response.json()).id;
}

async function processJob(config: CheckoutConfig, sender: Sender, job: EmailJob) {
  const release = { lease_token: null, lease_until: null };
  let providerId: string;
  try {
    if (job.smtp_started) throw new EmailFailure("gmail_delivery_uncertain", false);
    const message = await prepareMessage(config, sender, job);
    providerId = await sendMessage(config, sender, job, message);
  } catch (error) {
    const failure = error instanceof EmailFailure ? error : new EmailFailure("temporary_error", true);
    if (!failure.retryable || job.attempts >= 8) {
      await saveJob(config, job, { ...release, state: "failed", last_error: failure.code, payload: null });
      return "failed";
    }
    const minutes = Math.min(60, 5 * 2 ** (job.attempts - 1));
    await saveJob(config, job, {
      ...release, smtp_started: false, last_error: failure.code,
      next_attempt_at: new Date(Date.now() + minutes * 60_000).toISOString(),
    });
    return "retry";
  }
  await saveJob(config, job, { ...release, state: "sent", provider_id: providerId, last_error: null, payload: null });
  return "sent";
}

export async function processAvarisEmails(config: CheckoutConfig) {
  if (config.tenantId !== AVARIS_TENANT_ID) return null;
  const resend = senderSchema.safeParse({
    apiKey: process.env.AVARIS_EMAIL_API_KEY,
    from: process.env.AVARIS_EMAIL_FROM,
    replyTo: process.env.AVARIS_EMAIL_REPLY_TO,
  });
  const gmail = config.credentialKey ? await readGmailSender(config) : null;
  const sender: Sender | null = gmail ? { type: "gmail", credentials: gmail, from: gmail.email, replyTo: gmail.email }
    : resend.success ? { type: "resend", ...resend.data } : null;
  if (!sender) return null;

  const { data, error } = await config.db.rpc("claim_avaris_checkout_emails");
  if (error) throw new Error("No se pudo consultar la cola de correos de Avaris.");
  const jobs = (data ?? []) as EmailJob[];
  const results = await Promise.allSettled(jobs.map((job) => processJob(config, sender, job)));
  const summary = { sent: 0, retry: 0, failed: 0 };
  for (const result of results) {
    if (result.status === "fulfilled") summary[result.value]++;
    else summary.failed++;
  }
  if (summary.failed) console.warn("Avisos de Avaris que requieren revisión", { count: summary.failed });
  return summary;
}
