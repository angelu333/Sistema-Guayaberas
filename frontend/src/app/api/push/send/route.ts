// ================================================================
// /api/push/send — Guayabera Manager
// Este endpoint no acepta peticiones HTTP directas.
// ================================================================
import { NextResponse } from "next/server";

export async function GET() {
  return NextResponse.json({ error: "Endpoint interno. Usa /api/push/send-sale o /api/push/test." }, { status: 405 });
}
