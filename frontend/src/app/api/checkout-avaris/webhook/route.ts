import type { NextRequest } from "next/server";
import { POST as post } from "@/lib/mercado-pago/routes/webhook";

export const runtime = "nodejs";

export function POST(req: NextRequest) {
  return post("avaris", req);
}
