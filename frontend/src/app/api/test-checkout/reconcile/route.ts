import type { NextRequest } from "next/server";
import { GET as get } from "@/lib/mercado-pago/routes/reconciliation";

export const runtime = "nodejs";

export function GET(req: NextRequest) {
  return get("test", req);
}
