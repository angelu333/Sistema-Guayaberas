import { Header } from "@/components/layout/Header";
import { BetelTestPayments } from "@/components/configuracion/BetelTestPayments";

export default function TestPaymentsPage() {
  return <div>
    <Header title="Mercado Pago" subtitle="Configuración de Betel Pruebas" />
    <main className="page-container"><BetelTestPayments /></main>
  </div>;
}
