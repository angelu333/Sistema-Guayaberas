import { OrderConfirmation } from "@/components/catalogo/OrderConfirmation";

export default function AvarisOrderPage({ params }: { params: Promise<{ id: string }> }) {
  return <OrderConfirmation params={params} target="avaris" />;
}
