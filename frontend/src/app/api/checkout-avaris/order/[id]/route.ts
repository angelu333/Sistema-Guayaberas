import type { NextRequest } from "next/server";
import { POST as post } from "@/lib/mercado-pago/routes/private-order";

export const runtime = "nodejs";

export function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  return post("avaris", req, context);
}
