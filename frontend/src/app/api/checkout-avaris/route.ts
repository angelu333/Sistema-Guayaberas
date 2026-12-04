import type { NextRequest } from "next/server";
import { GET as get, POST as post } from "@/lib/mercado-pago/routes/public-checkout";

export const runtime = "nodejs";

export function GET(req: NextRequest) {
  return get("avaris", req);
}

export function POST(req: NextRequest) {
  return post("avaris", req);
}
