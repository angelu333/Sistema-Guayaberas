// ================================================================
// /api/push/test — Guayabera Manager
// Envía una notificación push de prueba al usuario autenticado
// Protegido por sesión activa
// ================================================================
import { NextRequest, NextResponse } from "next/server";
import { sendPushToTenant } from "@/lib/push/send-push";
import { requireInternalUser } from "@/lib/supabase/verify-tenant";

export async function POST(req: NextRequest) {
  try {
    const { tenantId, userId } = await req.json();

    if (!tenantId || !userId) {
      return NextResponse.json(
        { error: "Se requiere tenantId y userId." },
        { status: 400 }
      );
    }

    const actor = await requireInternalUser(tenantId);
    if (!actor || actor.userId !== userId) {
      return NextResponse.json({ error: "No autorizado." }, { status: 403 });
    }

    const result = await sendPushToTenant(actor.tenantId, {
      title: "🧪 Notificación de Prueba",
      body: "¡Las notificaciones push están funcionando correctamente en Guayabera Manager!",
      tag: "test",
      data: {
        url: "/configuracion",
        type: "test",
      },
    });

    return NextResponse.json({
      success: true,
      message: `Notificación enviada a ${result.sent} dispositivo(s).`,
      ...result,
    });
  } catch (err: any) {
    console.error("[API/Push/Test] Error:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

