import nodemailer from "nodemailer";
import { z } from "zod";
import { CheckoutError, type CheckoutConfig } from "./checkout";
import { decryptSandboxCredentials, encryptSandboxCredentials } from "./sandbox-crypto";
import { AVARIS_TENANT_ID } from "./storefront";

export const gmailCredentialsSchema = z.object({
  email: z.email().transform((email) => email.toLowerCase()).refine((email) => email.endsWith("@gmail.com")),
  appPassword: z.string().transform((password) => password.replace(/\s/g, "")).pipe(z.string().regex(/^[a-zA-Z0-9]{16}$/)),
}).strict();

type GmailCredentials = z.infer<typeof gmailCredentialsSchema>;

function avarisKey(config: CheckoutConfig) {
  if (config.tenantId !== AVARIS_TENANT_ID || !config.credentialKey) throw new CheckoutError("Gmail solo está disponible en Avaris.", 404);
  return Buffer.from(config.credentialKey, "base64");
}

export function gmailTransport(credentials: GmailCredentials) {
  return nodemailer.createTransport({
    host: "smtp.gmail.com", port: 465, secure: true,
    auth: { user: credentials.email, pass: credentials.appPassword },
    connectionTimeout: 7000, greetingTimeout: 7000, socketTimeout: 8000,
    disableFileAccess: true, disableUrlAccess: true,
  });
}

export async function gmailAddress(config: CheckoutConfig) {
  avarisKey(config);
  const { data, error } = await config.db.from("checkout_live_installation")
    .select("gmail_address,email_notifications_enabled").eq("tenant_id", config.tenantId).single();
  if (error) throw new CheckoutError("No se pudo consultar el correo de Avaris.");
  return data.email_notifications_enabled ? data.gmail_address as string | null : null;
}

export async function readGmailSender(config: CheckoutConfig) {
  const key = avarisKey(config);
  const { data, error } = await config.db.from("checkout_live_installation")
    .select("gmail_credentials,email_notifications_enabled").eq("tenant_id", config.tenantId).single();
  if (error) throw new CheckoutError("No se pudo consultar el correo de Avaris.");
  if (!data.email_notifications_enabled || !data.gmail_credentials) return null;
  return gmailCredentialsSchema.parse(decryptSandboxCredentials(key, "checkout:gmail:" + config.tenantId, data.gmail_credentials));
}

export async function connectGmail(config: CheckoutConfig, credentials: GmailCredentials) {
  const key = avarisKey(config);
  try {
    await gmailTransport(credentials).verify();
  } catch {
    throw new CheckoutError("Gmail no aceptó la conexión. Revisa que el correo y la contraseña de aplicación sean de la misma cuenta.", 400);
  }
  const encrypted = encryptSandboxCredentials(key, "checkout:gmail:" + config.tenantId, credentials);
  const { data, error } = await config.db.from("checkout_live_installation")
    .update({ gmail_address: credentials.email, gmail_credentials: encrypted, email_notifications_enabled: true })
    .eq("tenant_id", config.tenantId).select("tenant_id").maybeSingle();
  if (error || !data) throw new CheckoutError("No se pudo guardar el Gmail de Avaris.");
  return credentials.email;
}
