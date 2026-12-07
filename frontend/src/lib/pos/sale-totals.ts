import type { CartItem } from "@/types/domain.types";

export function saleLineSubtotal(item: CartItem) {
  return item.unitPrice * item.quantity * (1 - item.discountPercent / 100);
}

export function roundSaleAmount(amount: number) {
  return Math.round((amount + Number.EPSILON * Math.abs(amount)) * 100) / 100;
}

export function calculateSaleTotals(
  items: CartItem[],
  discountPercent: number,
  finalTotal?: number,
) {
  const lineSubtotal = items.reduce((sum, item) => sum + saleLineSubtotal(item), 0);
  const subtotal = roundSaleAmount(lineSubtotal);
  const total = finalTotal ?? roundSaleAmount(lineSubtotal * (1 - discountPercent / 100));
  return { subtotal, total, discountAmount: roundSaleAmount(subtotal - total) };
}

export function getSaleAdjustmentPercent(items: CartItem[], finalTotal: number) {
  const subtotal = items.reduce((sum, item) => sum + saleLineSubtotal(item), 0);
  if (finalTotal >= subtotal) return 0;
  // The existing checkout RPC accepts a percentage and rounds the payment to cents.
  // Calculate it from the unrounded subtotal and bias half-cent discounts toward rounding up.
  const discount = subtotal - finalTotal + Math.max(subtotal * Number.EPSILON * 4, 1e-10);
  return 100 * discount / subtotal;
}
