import type { Metadata } from "next";
import { createClient } from "@supabase/supabase-js";

async function fetchStoreMetadata(slug: string) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;

  const cleanSlug = decodeURIComponent(slug || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "")
    .slice(0, 80);
  if (!cleanSlug) return null;

  const cleanWithoutPrefix = cleanSlug.replace(/^guayaberas-?/i, "");
  const candidates = [...new Set([cleanSlug, cleanWithoutPrefix].filter(Boolean))];

  try {
    const supabase = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data } = await supabase
      .from("tenants")
      .select("name, slug, logo_url, address, tenant_settings(ticket_header)")
      .in("slug", candidates)
      .eq("is_active", true)
      .limit(1)
      .maybeSingle();

    if (!data) return null;

    const settingsRaw = (data as { tenant_settings?: { ticket_header?: string | null } | Array<{ ticket_header?: string | null }> }).tenant_settings;
    const banner = Array.isArray(settingsRaw)
      ? settingsRaw[0]?.ticket_header
      : settingsRaw?.ticket_header;

    return {
      name: data.name as string,
      logoUrl: (data.logo_url as string | null) || null,
      address: (data.address as string | null) || null,
      banner: banner?.trim() || null,
    };
  } catch {
    return null;
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const store = await fetchStoreMetadata(slug);

  if (!store) {
    return {
      title: "Catálogo Digital de Guayaberas",
      description: "Explora modelos, tallas y disponibilidad en tiempo real.",
    };
  }

  const title = `${store.name} — Catálogo Digital`;
  const description =
    store.banner ||
    (store.address
      ? `Catálogo digital de ${store.name} (${store.address}). Consulta tallas, colores y disponibilidad.`
      : `Catálogo digital oficial de ${store.name}. Consulta modelos, tallas, colores y disponibilidad.`);

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: "website",
      locale: "es_MX",
      siteName: store.name,
      ...(store.logoUrl
        ? {
            images: [
              {
                url: store.logoUrl,
                alt: store.name,
              },
            ],
          }
        : {}),
    },
    twitter: {
      card: store.logoUrl ? "summary_large_image" : "summary",
      title,
      description,
      ...(store.logoUrl ? { images: [store.logoUrl] } : {}),
    },
  };
}

export default function PublicCatalogSlugLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
