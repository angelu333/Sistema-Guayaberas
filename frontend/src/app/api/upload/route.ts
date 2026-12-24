import { createClient } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import { requireInternalUser } from "@/lib/supabase/verify-tenant";

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

const BUCKET_NAME = "product-images";
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const NO_STORE_HEADERS = { "Cache-Control": "private, no-store" };

function detectImageType(buffer: Buffer): { ext: "jpg" | "png" | "webp"; mime: string } | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: "jpg", mime: "image/jpeg" };
  }
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { ext: "png", mime: "image/png" };
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { ext: "webp", mime: "image/webp" };
  }
  return null;
}

// Inicializar bucket público si no existe
let bucketChecked = false;
async function ensureBucket() {
  if (bucketChecked) return;
  try {
    const { data: buckets } = await supabaseAdmin.storage.listBuckets();
    const exists = buckets?.some((b) => b.name === BUCKET_NAME);
    if (!exists) {
      await supabaseAdmin.storage.createBucket(BUCKET_NAME, {
        public: true,
        fileSizeLimit: MAX_UPLOAD_BYTES,
        allowedMimeTypes: ["image/jpeg", "image/png", "image/webp", "image/jpg"],
      });
    }
    bucketChecked = true;
  } catch (err) {
    console.warn("Aviso al verificar/crear bucket de storage:", err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const file = formData.get("file") as File | null;
    const requestedTenantId = formData.get("tenantId");

    const actor = await requireInternalUser();
    if (!actor) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401, headers: NO_STORE_HEADERS });
    }

    if (
      typeof requestedTenantId === "string" &&
      requestedTenantId.trim() !== "" &&
      requestedTenantId !== "general" &&
      requestedTenantId !== actor.tenantId
    ) {
      return NextResponse.json({ error: "Tenant no autorizado" }, { status: 403, headers: NO_STORE_HEADERS });
    }

    if (!file) {
      return NextResponse.json(
        { error: "No se proporcionó ningún archivo de imagen" },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (file.size <= 0 || file.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json(
        { error: "El archivo excede el tamaño máximo permitido de 5 MB." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const detected = detectImageType(buffer);
    if (!detected) {
      return NextResponse.json(
        { error: "Formato de imagen no válido. Solo se permiten JPG, PNG o WebP." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    await ensureBucket();

    const cleanTenant = actor.tenantId.replace(/[^a-zA-Z0-9_-]/g, "");
    const fileName = `${cleanTenant}/${Date.now()}_${Math.random().toString(36).substring(2, 8)}.${detected.ext}`;

    const { error: uploadError } = await supabaseAdmin.storage
      .from(BUCKET_NAME)
      .upload(fileName, buffer, {
        contentType: detected.mime,
        upsert: true,
      });

    if (uploadError) {
      console.error("Error al subir a Supabase Storage:", uploadError);
      return NextResponse.json({ error: uploadError.message }, { status: 500, headers: NO_STORE_HEADERS });
    }

    const { data: publicUrlData } = supabaseAdmin.storage
      .from(BUCKET_NAME)
      .getPublicUrl(fileName);

    return NextResponse.json(
      {
        url: publicUrlData.publicUrl,
        fileName,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err: any) {
    console.error("Error en endpoint /api/upload:", err);
    return NextResponse.json(
      { error: err.message || "Error al procesar la subida del archivo" },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
