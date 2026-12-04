import { BetelPayments } from "@/components/configuracion/BetelPayments";

export default function AvarisPaymentsPage() {
  return <div className="page-container space-y-6">
    <div>
      <h1 className="font-[Outfit] text-2xl font-extrabold tracking-tight text-[#26302B]">Mercado Pago</h1>
      <p className="mt-0.5 text-xs text-[#6B7A71]">Conexión y configuración de pagos para Avaris Moda Atemporal</p>
    </div>
    <BetelPayments target="avaris" />
  </div>;
}
