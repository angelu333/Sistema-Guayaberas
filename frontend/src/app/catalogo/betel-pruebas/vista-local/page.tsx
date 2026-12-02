import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { BetelTestOrders } from "@/components/configuracion/BetelTestOrders";
import { BetelTestPayments } from "@/components/configuracion/BetelTestPayments";

export default async function LocalPreview({ searchParams }: { searchParams: Promise<{ pantalla?: string }> }) {
  if (process.env.NODE_ENV !== "development" || process.env.BETEL_LOCAL_PREVIEW !== "1") notFound();
  const host = (await headers()).get("host");
  if (!host || !/^(127\.0\.0\.1|localhost):\d+$/.test(host)) notFound();
  const { pantalla } = await searchParams;
  return <main className="min-h-screen bg-[#f6f5f0] px-4 py-8 text-[#26362e] sm:px-8">
    <div className="mx-auto max-w-6xl space-y-6">
      <header className="border-b border-[#dedfd6] pb-5">
        <p className="text-sm text-[#535e55]">Betel · Vista local con datos ficticios</p>
        <h1 className="my-3 font-serif text-4xl">Tienda y pedidos</h1>
        <nav className="flex flex-wrap gap-x-5 gap-y-3 text-sm font-medium underline underline-offset-4">
          <Link href="/catalogo/betel-pruebas">Catálogo y compra</Link>
          <Link href="?pantalla=pedidos">Pedidos y envíos</Link>
          <Link href="?pantalla=pagos">Mercado Pago</Link>
        </nav>
      </header>
      {pantalla === "pagos" ? <BetelTestPayments /> : <BetelTestOrders />}
    </div>
  </main>;
}
