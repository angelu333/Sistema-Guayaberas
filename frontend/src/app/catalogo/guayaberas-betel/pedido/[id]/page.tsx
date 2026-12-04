import { OrderConfirmation } from "@/components/catalogo/OrderConfirmation";

export default function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  return <OrderConfirmation params={params} target="live" />;
}
