import { NextRequest, NextResponse } from "next/server";
import { checkoutAdmin, checkoutConfig, checkoutHeaders, CheckoutError, limit } from "@/lib/mercado-pago/checkout";
import { connectGmail, gmailAddress, gmailCredentialsSchema } from "@/lib/mercado-pago/gmail";

export const runtime = "nodejs";
export const maxDuration = 30;

async function handle(req: NextRequest, connect: boolean) {
  const config = checkoutConfig("avaris");
  if (!config || req.nextUrl.origin !== config.origin || (connect && req.headers.get("origin") !== config.origin)) {
    return NextResponse.json({}, { status: 404, headers: checkoutHeaders });
  }
  try {
    const admin = await checkoutAdmin(config);
    if (!connect) return NextResponse.json({ email: await gmailAddress(config) }, { headers: checkoutHeaders });
    await limit(config, "connect-gmail:" + admin.id, 5);
    if (Number(req.headers.get("content-length") || 0) > 1024) throw new CheckoutError("Solicitud demasiado grande.", 413);
    const raw = await req.text();
    if (raw.length > 1024) throw new CheckoutError("Solicitud demasiado grande.", 413);
    let payload: unknown;
    try { payload = JSON.parse(raw); } catch { throw new CheckoutError("Revisa los datos.", 400); }
    const credentials = gmailCredentialsSchema.safeParse(payload);
    if (!credentials.success) throw new CheckoutError("Escribe un Gmail y la contraseña de aplicación de 16 caracteres.", 400);
    const email = await connectGmail(config, credentials.data);
    return NextResponse.json({ email }, { headers: checkoutHeaders });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof CheckoutError ? error.message : "No se pudo conectar el Gmail de Avaris." },
      { status: error instanceof CheckoutError ? error.status : 503, headers: checkoutHeaders },
    );
  }
}

export const GET = (req: NextRequest) => handle(req, false);
export const POST = (req: NextRequest) => handle(req, true);
