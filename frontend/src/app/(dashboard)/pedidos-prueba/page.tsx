import { BetelTestOrders } from "@/components/configuracion/BetelTestOrders";

export default function TestOrdersPage() {
  return <div className="page-container space-y-6">
    <div>
      <h1 className="font-[Outfit] text-2xl font-extrabold tracking-tight text-[#26302B]">Pedidos y envíos</h1>
      <p className="mt-0.5 text-xs text-[#6B7A71]">Preparación y seguimiento de las compras de Betel Pruebas</p>
    </div>
    <BetelTestOrders />
  </div>;
}
