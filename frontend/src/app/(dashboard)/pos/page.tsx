"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import {
  Search,
  ShoppingCart,
  Trash2,
  Plus,
  Minus,
  CreditCard,
  Banknote,
  ArrowRightLeft,
  X,
  CheckCircle,
  User,
  Percent,
  Package,
  Printer,
  Shirt,
  Layers,
  Download,
  Loader2,
  ArrowRight,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { useTenantStore } from "@/stores/tenant.store";
import { useAuthStore } from "@/stores/auth.store";
import { useCartStore } from "@/stores/cart.store";
import { salesService } from "@/services/sales.service";
import { clientsService } from "@/services/clients.service";
import { productsService } from "@/services/products.service";
import type { ProductVariant, PaymentMethod, Client } from "@/types/domain.types";
import { createClient } from "@/lib/supabase/client";
import { calculateSaleTotals, roundSaleAmount, saleLineSubtotal } from "@/lib/pos/sale-totals";
import { POSVariantSelectModal, type GroupedPOSProduct } from "@/components/pos/POSVariantSelectModal";

const supabase = createClient();

type CheckoutStep = "cart" | "payment" | "success";

interface TicketData {
  ticketNumber: string;
  clientName: string;
  items: { sku: string; productName: string; colorName: string | null; sizeName: string | null; quantity: number; unitPrice: number; subtotal: number }[];
  subtotal: number;
  discountAmount: number;
  total: number;
  payments: { method: PaymentMethod; amount: number }[];
  change: number;
  createdAt: string;
}

function parseSaleAmount(value: string) {
  const normalized = value.trim();
  if (!/^(?:\d+(?:[.,]\d{0,2})?|[.,]\d{1,2})$/.test(normalized)) return NaN;
  const amount = Number(normalized.replace(",", "."));
  return Number.isSafeInteger(Math.round(amount * 100)) ? amount : NaN;
}

export default function POSPage() {
  const { tenant } = useTenantStore();
  const { session } = useAuthStore();
  const cart = useCartStore();
  const effectiveTenantId = tenant?.id || session?.tenantId;

  const [variants, setVariants] = useState<ProductVariant[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [loadingVariants, setLoadingVariants] = useState(true);
  const [checkoutStep, setCheckoutStep] = useState<CheckoutStep>("cart");
  const [selectedPaymentMethod, setSelectedPaymentMethod] = useState<PaymentMethod>("cash");
  const [cashReceived, setCashReceived] = useState<string | null>(null);
  const [adjustedTotalInput, setAdjustedTotalInput] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastTicket, setLastTicket] = useState<TicketData | null>(null);
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  // Modal de Selección Rápida de Variantes (Color, Talla, Cantidad)
  const [selectedProductForModal, setSelectedProductForModal] = useState<GroupedPOSProduct | null>(null);
  
  // Estado para abrir/cerrar carrito en celulares
  const [isMobileCartOpen, setIsMobileCartOpen] = useState(false);

  const searchRef = useRef<HTMLInputElement>(null);

  const loadVariants = useCallback(async () => {
    if (!effectiveTenantId) return;
    setLoadingVariants(true);
    try {
      const data = await productsService.getProducts({
        tenantId: effectiveTenantId,
        isActive: true,
      });

      const userLocationId = session?.locationId || null;

      const mapped: ProductVariant[] = (data || []).map((v: any) => {
        let localStock = 0;
        let otherStock = 0;
        let totalStock = v.totalStock || 0;

        (v.stockByLocation || []).forEach((st: any) => {
          const qty = st.quantity || 0;
          if (userLocationId) {
            if (st.locationId === userLocationId) {
              localStock += qty;
            } else {
              otherStock += qty;
            }
          } else {
            localStock += qty;
          }
        });

        return {
          ...v,
          localStock: userLocationId ? localStock : totalStock,
          otherStock,
        };
      });

      setVariants(mapped);
    } catch (err) {
      console.error("Error al cargar variantes en POS:", err);
    } finally {
      setLoadingVariants(false);
    }
  }, [effectiveTenantId, session?.locationId]);

  const loadClients = useCallback(async () => {
    if (!effectiveTenantId) return;
    try {
      const data = await clientsService.getClients(effectiveTenantId);
      setClients(data);
    } catch (e) {
      console.error(e);
    }
  }, [effectiveTenantId]);

  useEffect(() => {
    loadVariants();
    loadClients();
  }, [loadVariants, loadClients]);

  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  // Agrupar variantes por modelo base de guayabera para el POS
  const groupedProducts: GroupedPOSProduct[] = (() => {
    const map = new Map<string, GroupedPOSProduct>();

    variants.forEach((v) => {
      if (!v.product) return;
      const pId = v.productId;

      if (!map.has(pId)) {
        map.set(pId, {
          productId: pId,
          name: v.product.name,
          categoryName: v.product.category?.name || "Guayabera",
          imageUrl: v.product.imageUrl || null,
          minPrice: v.salePrice,
          maxPrice: v.salePrice,
          totalStock: 0,
          localStock: 0,
          otherStock: 0,
          availableColors: [],
          variants: [],
        });
      }

      const entry = map.get(pId)!;
      entry.minPrice = Math.min(entry.minPrice, v.salePrice);
      entry.maxPrice = Math.max(entry.maxPrice, v.salePrice);
      entry.totalStock += v.totalStock || 0;
      entry.localStock += (v as any).localStock ?? (v.totalStock || 0);
      entry.otherStock += (v as any).otherStock ?? 0;

      if (v.color?.name && !entry.availableColors.some((c) => c.name === v.color?.name)) {
        entry.availableColors.push({
          name: v.color.name,
          hexCode: v.color.hexCode || null,
        });
      }

      entry.variants.push(v);
    });

    return Array.from(map.values());
  })();

  // Filtrar modelos por búsqueda
  const filteredProducts = groupedProducts.filter((p) => {
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return (
      p.name.toLowerCase().includes(q) ||
      p.variants.some((v) => v.sku.toLowerCase().includes(q) || v.color?.name.toLowerCase().includes(q))
    );
  });

  // Agregar al carrito desde el modal de variantes
  const handleAddToCartFromModal = (variant: ProductVariant, quantity: number) => {
    cart.addItem(variant, quantity);
  };

  const { subtotal, discountAmount, total } = calculateSaleTotals(cart.items, cart.globalDiscountPercent);
  const requestedTotal = adjustedTotalInput === null ? total : parseSaleAmount(adjustedTotalInput);
  const validTotal = Number.isFinite(requestedTotal) && requestedTotal > 0 && requestedTotal <= subtotal;
  const receivedCash = cashReceived === null ? requestedTotal : parseSaleAmount(cashReceived);
  const validPayment = validTotal && (selectedPaymentMethod !== "cash" || receivedCash >= requestedTotal);
  const change = selectedPaymentMethod === "cash" && validPayment
    ? roundSaleAmount(receivedCash - requestedTotal)
    : 0;

  const handleStartCheckout = () => {
    if (cart.items.length === 0) return;
    setErrorMsg(null);
    setAdjustedTotalInput(null);
    setCashReceived(null);
    setCheckoutStep("payment");
  };

  const handleProcessPayment = async () => {
    if (!validPayment || isSubmitting) return;
    if (!effectiveTenantId) {
      setErrorMsg("No hay un negocio activo.");
      return;
    }
    setErrorMsg(null);
    setIsSubmitting(true);

    try {
      const saleTotals = calculateSaleTotals(cart.items, cart.globalDiscountPercent, requestedTotal);
      const payments = [{ method: selectedPaymentMethod, amount: saleTotals.total }];

      const result = await salesService.completeSale({
        tenantId: effectiveTenantId,
        sellerId: session?.userId || "",
        locationId: session?.locationId || null,
        clientId: cart.clientId,
        items: cart.items,
        finalTotal: saleTotals.total,
        notes: cart.notes,
        payments,
      });

      if (!result.success || !result.ticketNumber) {
        throw new Error(result.error || "Error al registrar la venta.");
      }

      setLastTicket({
        ticketNumber: result.ticketNumber,
        clientName: clients.find((client) => client.id === cart.clientId)?.fullName || "Público General",
        items: cart.items.map((i) => ({
          sku: i.variant.sku,
          productName: i.variant.product?.name || "Guayabera",
          colorName: i.variant.color?.name || null,
          sizeName: i.variant.size?.name || null,
          sleeveName: i.variant.sleeveType?.name || null,
          quantity: i.quantity,
          unitPrice: i.unitPrice,
          subtotal: roundSaleAmount(saleLineSubtotal(i)),
        })),
        ...saleTotals,
        payments,
        change,
        createdAt: new Date().toISOString(),
      });

      cart.clearCart();
      setCheckoutStep("success");
      loadVariants();
    } catch (err: any) {
      setErrorMsg(err.message || "Error al procesar la venta.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleNewSale = () => {
    setCheckoutStep("cart");
    setLastTicket(null);
    searchRef.current?.focus();
  };

  const handlePrintTicket = () => {
    window.print();
  };

  return (
    <>
    <div className="flex flex-col lg:flex-row h-[calc(100vh-65px)] overflow-hidden bg-[#F8F6F1] print:hidden">
      {/* ============================================================
          PANEL IZQUIERDO: CATÁLOGO AGRUPADO POR MODELO DE GUAYABERA
          ============================================================ */}
      <div className="flex-1 flex flex-col min-w-0 border-r border-[#DDD9D0] bg-white">
        {/* Barra de búsqueda con botón de carrito en móvil */}
        <div className="p-3 sm:p-4 border-b border-[#DDD9D0] bg-white flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#9DAAA2]" />
            <input
              ref={searchRef}
              type="text"
              placeholder="Buscar modelo o escanear SKU..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-4 py-2.5 text-xs bg-[#F8F6F1] border border-[#DDD9D0] rounded-xl focus:outline-none focus:border-[#556B5D] focus:bg-white transition-colors"
            />
          </div>

          {/* Botón rápido de carrito en el header (solo móvil) */}
          <button
            onClick={() => setIsMobileCartOpen(true)}
            className="lg:hidden p-2.5 rounded-xl bg-[#F8F6F1] border border-[#DDD9D0] text-[#26302B] relative flex items-center justify-center shrink-0 hover:border-[#556B5D]"
            title="Ver carrito"
          >
            <ShoppingCart className="w-5 h-5 text-[#556B5D]" />
            {cart.items.length > 0 && (
              <span className="absolute -top-1 -right-1 bg-[#C49A5A] text-white text-[10px] font-bold w-4 h-4 rounded-full flex items-center justify-center">
                {cart.itemCount()}
              </span>
            )}
          </button>
        </div>

        {/* Cuadrícula de Modelos de Guayabera (1 tarjeta por modelo) */}
        <div className="flex-1 overflow-y-auto p-4 pb-28 lg:pb-4">
          {loadingVariants ? (
            <div className="flex items-center justify-center h-40 text-xs text-[#6B7A71]">
              Cargando modelos...
            </div>
          ) : filteredProducts.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-40 text-[#6B7A71] gap-2">
              <Package className="w-8 h-8 text-[#DDD9D0]" />
              <p className="text-xs">
                {searchQuery ? "Sin resultados para esa búsqueda" : "No hay modelos en el catálogo"}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3 gap-3.5">
              {filteredProducts.map((prod) => {
                const isOutOfStock = prod.totalStock <= 0;

                return (
                  <button
                    key={prod.productId}
                    onClick={() => setSelectedProductForModal(prod)}
                    className="relative text-left p-3 rounded-2xl border border-[#DDD9D0] bg-white hover:border-[#556B5D] hover:shadow-md active:scale-98 transition-all group flex flex-col justify-between"
                  >
                    <div>
                      {/* Miniatura de Foto de Portada */}
                      <div className="aspect-4/3 w-full rounded-xl overflow-hidden bg-[#F8F6F1] mb-2.5 flex items-center justify-center border border-[#DDD9D0] group-hover:scale-102 transition-transform">
                        {prod.imageUrl ? (
                          <img
                            src={prod.imageUrl}
                            alt={prod.name}
                            loading="lazy"
                            decoding="async"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <div className="w-full h-full flex flex-col items-center justify-center text-[#8FA393]">
                            <Shirt className="w-8 h-8 stroke-1" />
                          </div>
                        )}
                      </div>

                      {/* Stock Badge Inteligente */}
                      <span className={`absolute top-4 right-4 text-[10px] px-2 py-0.5 rounded-md font-bold shadow-xs ${
                        prod.localStock > 0
                          ? "bg-[#EBF5F0] text-[#3F7D58] border border-[#A7D7B9]"
                          : prod.otherStock > 0
                          ? "bg-[#FBF4E8] text-[#C49A5A] border border-[#E8D4B0]"
                          : "bg-[#FAEAEA] text-[#B85450]"
                      }`}>
                        {prod.localStock > 0
                          ? `${prod.localStock} en tienda`
                          : prod.otherStock > 0
                          ? `0 (+${prod.otherStock} bodega)`
                          : "Sobrepedido"}
                      </span>

                      {/* Nombre y Categoría */}
                      <span className="text-[10px] font-bold text-[#556B5D] uppercase tracking-wider block">
                        {prod.categoryName}
                      </span>
                      <p className="text-sm font-extrabold text-[#26302B] font-[Outfit] truncate mt-0.5">
                        {prod.name}
                      </p>

                      {/* Colores disponibles */}
                      {prod.availableColors.length > 0 && (
                        <div className="flex items-center gap-1 mt-1.5 flex-wrap">
                          {prod.availableColors.map((c) => (
                            <span
                              key={c.name}
                              className="w-2.5 h-2.5 rounded-full border border-black/15 inline-block"
                              style={{ backgroundColor: c.hexCode || "#CCCCCC" }}
                              title={c.name}
                            />
                          ))}
                          <span className="text-[10px] text-[#8FA393] ml-0.5">
                            {prod.variants.length} variante{prod.variants.length > 1 ? "s" : ""}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Precio */}
                    <div className="mt-3 pt-2 border-t border-[#DDD9D0] flex items-center justify-between">
                      <span className="text-base font-extrabold font-mono text-[#3F7D58]">
                        ${prod.minPrice.toFixed(2)}
                      </span>
                      <span className="text-[10px] font-bold text-[#556B5D] bg-[#EBF0EC] px-2 py-0.5 rounded-md">
                        Elegir Talla ➔
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* ============================================================
          PANEL DERECHO: CARRITO Y COBRO (Desktop fijo / Mobile Drawer)
          ============================================================ */}
      <div
        className={`
          fixed inset-0 z-50 flex flex-col bg-white lg:static lg:z-auto lg:w-96 lg:flex lg:bg-[#F8F6F1] lg:shrink-0 transition-all duration-300
          ${isMobileCartOpen ? "flex" : "hidden lg:flex"}
        `}
      >
        {/* Header Carrito */}
        <div className="p-4 border-b border-[#DDD9D0] bg-white flex items-center justify-between">
          <div className="flex items-center gap-2">
            <button
              onClick={() => setIsMobileCartOpen(false)}
              className="lg:hidden p-1.5 -ml-1 text-[#6B7A71] hover:text-[#26302B] rounded-xl hover:bg-[#F8F6F1] transition-colors"
              title="Volver a los modelos"
            >
              <X className="w-5 h-5" />
            </button>
            <ShoppingCart className="w-5 h-5 text-[#556B5D]" />
            <span className="font-bold text-sm text-[#26302B] font-[Outfit]">
              {checkoutStep === "payment" ? "Procesar Pago" : "Venta en Mostrador"}
            </span>
          </div>

          {cart.items.length > 0 && checkoutStep === "cart" && (
            <button
              onClick={() => cart.clearCart()}
              className="text-xs text-[#B85450] hover:underline flex items-center gap-1 font-semibold"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Limpiar
            </button>
          )}
        </div>

        {/* Selector de Cliente */}
        <div className="p-3 border-b border-[#DDD9D0] bg-white">
          <label htmlFor="pos-client" className="block text-[10px] font-bold text-[#6B7A71] uppercase tracking-wider mb-1 flex items-center justify-between">
            <span className="flex items-center gap-1">
              <User className="w-3.5 h-3.5 text-[#556B5D]" /> Cliente Asignado
            </span>
            {cart.clientName && (
              <span className="text-[10px] text-[#3F7D58] font-bold">✓ Vinculado</span>
            )}
          </label>
          <select
            id="pos-client"
            disabled={isSubmitting}
            value={cart.clientId || ""}
            onChange={(e) => {
              const val = e.target.value;
              if (!val) {
                cart.setClient(null, null);
                cart.setGlobalDiscount(0);
              } else {
                const found = clients.find((c) => c.id === val);
                if (found) {
                  cart.setClient(found.id, found.fullName);
                  cart.setGlobalDiscount(found.discountPercent);
                }
              }
            }}
            className="w-full px-2.5 py-1.5 text-xs border border-[#DDD9D0] rounded-xl bg-[#F8F6F1] text-[#26302B] focus:outline-none focus:border-[#556B5D]"
          >
            <option value="">Público General (Sin registrar)</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.fullName} {c.company ? `(${c.company})` : ""} {c.discountPercent > 0 ? `— ${c.discountPercent}% Desc.` : ""}
              </option>
            ))}
          </select>
        </div>

        {checkoutStep === "cart" && (
          <>
            {/* Items del carrito */}
            <div className="flex-1 overflow-y-auto divide-y divide-[#DDD9D0]">
              {cart.items.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-full text-[#6B7A71] gap-3 py-12">
                  <ShoppingCart className="w-12 h-12 text-[#DDD9D0]" />
                  <p className="text-xs">El carrito está vacío</p>
                  <p className="text-[10px] text-[#9DAAA2]">Seleccione un modelo para elegir talla y color</p>
                </div>
              ) : (
                cart.items.map((item) => {
                  const lineTotal = item.unitPrice * item.quantity * (1 - (item.discountPercent || 0) / 100);

                  return (
                    <div key={item.variantId} className="p-3 bg-white">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[10px] font-mono text-[#556B5D]">{item.variant.sku}</p>
                          <p className="text-xs font-bold text-[#26302B] truncate">
                            {item.variant.product?.name}
                          </p>
                          <p className="text-[10px] text-[#6B7A71]">
                            {[
                              item.variant.color?.name,
                              item.variant.size?.name ? `Talla ${item.variant.size.name}` : null,
                              item.variant.sleeveType?.name,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        </div>
                        <button
                          onClick={() => cart.removeItem(item.variantId)}
                          className="p-1 text-[#B85450] hover:bg-[#FAEAEA] rounded-lg transition-colors shrink-0"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="flex items-center justify-between mt-2">
                        {/* Cantidad */}
                        <div className="flex items-center gap-1 bg-[#F8F6F1] p-0.5 rounded-lg border border-[#DDD9D0]">
                          <button
                            onClick={() => cart.updateQuantity(item.variantId, item.quantity - 1)}
                            className="w-6 h-6 flex items-center justify-center rounded bg-white text-[#26302B] shadow-xs text-xs font-bold"
                          >
                            -
                          </button>
                          <span className="w-6 text-center text-xs font-bold font-mono">{item.quantity}</span>
                          <button
                            onClick={() => cart.updateQuantity(item.variantId, item.quantity + 1)}
                            className="w-6 h-6 flex items-center justify-center rounded bg-[#556B5D] text-white shadow-xs text-xs font-bold"
                          >
                            +
                          </button>
                        </div>

                        {/* Subtotal linea */}
                        <span className="text-xs font-bold font-mono text-[#26302B]">
                          ${lineTotal.toFixed(2)}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Totales y Botón Cobrar */}
            <div className="p-4 border-t border-[#DDD9D0] bg-white space-y-3">
              <div className="space-y-1.5 text-xs">
                <div className="flex justify-between text-[#6B7A71]">
                  <span>Subtotal:</span>
                  <span className="font-mono">${subtotal.toFixed(2)}</span>
                </div>

                {discountAmount > 0 && (
                  <div className="flex justify-between text-[#3F7D58] font-semibold">
                    <span>Descuento:</span>
                    <span className="font-mono">-${discountAmount.toFixed(2)}</span>
                  </div>
                )}

                <div className="flex justify-between text-base font-extrabold text-[#26302B] pt-2 border-t border-[#DDD9D0]">
                  <span>TOTAL:</span>
                  <span className="font-mono text-[#3F7D58] text-lg">${total.toFixed(2)} MXN</span>
                </div>
              </div>

              <Button
                className="w-full bg-[#3F7D58] hover:bg-[#326446] text-white font-bold py-3 text-sm rounded-xl shadow-md"
                disabled={cart.items.length === 0}
                onClick={handleStartCheckout}
              >
                Cobrar ${total.toFixed(2)}
              </Button>
            </div>
          </>
        )}

        {/* Pasos de Pago */}
        {checkoutStep === "payment" && (
          <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-white">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm text-[#26302B]">Método de Pago</h3>
              <button
                onClick={() => setCheckoutStep("cart")}
                disabled={isSubmitting}
                className="text-xs text-[#556B5D] hover:underline"
              >
                Volver al Carrito
              </button>
            </div>

            <section className="rounded-xl border border-[#DDD9D0] bg-[#F8F6F1] p-3 space-y-2 text-xs text-[#26302B]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">Subtotal</span>
                <span className="font-mono">${subtotal.toFixed(2)}</span>
              </div>
              {validTotal && requestedTotal < subtotal && (
                <div className="flex justify-between gap-2">
                  <span>Descuento</span>
                  <span className="font-mono">-${roundSaleAmount(subtotal - requestedTotal).toFixed(2)}</span>
                </div>
              )}
              <div className="flex items-center justify-between gap-2 border-t border-[#DDD9D0] pt-2">
                <span className="font-semibold">Total a cobrar</span>
                <strong className="font-mono text-sm">{validTotal ? `$${requestedTotal.toFixed(2)} MXN` : "—"}</strong>
              </div>
              {adjustedTotalInput === null ? (
                <Button type="button" variant="outline" size="sm" disabled={isSubmitting || subtotal <= 0} onClick={() => setAdjustedTotalInput(total.toFixed(2))}>
                  <Percent className="h-3.5 w-3.5" />
                  Ajustar total
                </Button>
              ) : (
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="pos-final-total" className="font-semibold">Total acordado (MXN)</label>
                    <button type="button" disabled={isSubmitting} onClick={() => setAdjustedTotalInput(null)} className="font-semibold text-[#556B5D] underline underline-offset-2">
                      Quitar ajuste
                    </button>
                  </div>
                  <input
                    id="pos-final-total"
                    inputMode="decimal"
                    autoFocus
                    aria-invalid={!validTotal}
                    value={adjustedTotalInput}
                    disabled={isSubmitting}
                    onFocus={(event) => event.target.select()}
                    onChange={(event) => setAdjustedTotalInput(event.target.value)}
                    className="w-full rounded-lg border border-[#DDD9D0] bg-white px-3 py-2 font-mono text-sm focus:border-[#556B5D] focus:outline-none"
                  />
                  {!validTotal && <p className="text-[#B85450]">Escribe un importe entre $0.01 y ${subtotal.toFixed(2)}.</p>}
                </div>
              )}
            </section>

            <div className="grid grid-cols-3 gap-2">
              <button
                onClick={() => setSelectedPaymentMethod("cash")}
                disabled={isSubmitting}
                className={`p-3 rounded-xl border flex flex-col items-center gap-1.5 text-xs font-bold transition-all ${
                  selectedPaymentMethod === "cash"
                    ? "bg-[#556B5D] text-white border-[#556B5D] shadow-sm"
                    : "bg-[#F8F6F1] text-[#26302B] border-[#DDD9D0]"
                }`}
              >
                <Banknote className="w-5 h-5" />
                Efectivo
              </button>

              <button
                onClick={() => setSelectedPaymentMethod("card")}
                disabled={isSubmitting}
                className={`p-3 rounded-xl border flex flex-col items-center gap-1.5 text-xs font-bold transition-all ${
                  selectedPaymentMethod === "card"
                    ? "bg-[#556B5D] text-white border-[#556B5D] shadow-sm"
                    : "bg-[#F8F6F1] text-[#26302B] border-[#DDD9D0]"
                }`}
              >
                <CreditCard className="w-5 h-5" />
                Tarjeta
              </button>

              <button
                onClick={() => setSelectedPaymentMethod("transfer")}
                disabled={isSubmitting}
                className={`p-3 rounded-xl border flex flex-col items-center gap-1.5 text-xs font-bold transition-all ${
                  selectedPaymentMethod === "transfer"
                    ? "bg-[#556B5D] text-white border-[#556B5D] shadow-sm"
                    : "bg-[#F8F6F1] text-[#26302B] border-[#DDD9D0]"
                }`}
              >
                <ArrowRightLeft className="w-5 h-5" />
                Transf.
              </button>
            </div>

            {selectedPaymentMethod === "cash" && (
              <div className="space-y-2 pt-2">
                <label htmlFor="pos-cash-received" className="block text-xs font-bold text-[#26302B]">Monto recibido en efectivo</label>
                <input
                  id="pos-cash-received"
                  inputMode="decimal"
                  value={cashReceived ?? (validTotal ? requestedTotal.toFixed(2) : "")}
                  disabled={isSubmitting}
                  onChange={(e) => setCashReceived(e.target.value)}
                  className="w-full px-3 py-2 text-base font-bold font-mono border border-[#DDD9D0] rounded-xl"
                  placeholder="0.00"
                />

                {validPayment && (
                  <div className="p-3 bg-[#EBF5F0] border border-[#A7D7B9] rounded-xl flex items-center justify-between text-xs">
                    <span className="font-bold text-[#26302B]">Cambio / Vuelto:</span>
                    <span className="font-mono font-bold text-[#3F7D58] text-base">
                      ${change.toFixed(2)} MXN
                    </span>
                  </div>
                )}
                {validTotal && !validPayment && <p className="text-xs text-[#B85450]">El efectivo recibido debe cubrir el total a cobrar.</p>}
              </div>
            )}

            {errorMsg && (
              <div className="p-3 bg-[#FAEAEA] border border-[#B85450]/30 rounded-xl text-xs text-[#B85450]">
                {errorMsg}
              </div>
            )}

            <Button
              className="w-full bg-[#3F7D58] hover:bg-[#326446] text-white font-bold py-3 text-sm rounded-xl mt-4"
              disabled={isSubmitting || !validPayment}
              onClick={handleProcessPayment}
            >
              {isSubmitting ? "Procesando venta…" : validTotal ? `Confirmar pago de $${requestedTotal.toFixed(2)}` : "Confirmar pago"}
            </Button>
          </div>
        )}

        {/* Pantalla de Éxito y Ticket */}
        {checkoutStep === "success" && lastTicket && (
          <div className="flex-1 overflow-y-auto p-5 space-y-4 bg-white flex flex-col items-center text-center">
            <div className="w-12 h-12 rounded-full bg-[#EBF5F0] text-[#3F7D58] flex items-center justify-center">
              <CheckCircle className="w-6 h-6" />
            </div>

            <div>
              <h3 className="font-bold text-base text-[#26302B]">¡Venta Completada!</h3>
              <p className="text-xs text-[#6B7A71] mt-0.5">Ticket #{lastTicket.ticketNumber}</p>
            </div>

            <div className="w-full p-4 bg-[#F8F6F1] rounded-2xl border border-[#DDD9D0] space-y-2 text-xs text-left font-mono">
              <div className="flex justify-between"><span>Subtotal</span><span>${lastTicket.subtotal.toFixed(2)}</span></div>
              {lastTicket.discountAmount > 0 && (
                <div className="flex justify-between"><span>Descuento</span><span>-${lastTicket.discountAmount.toFixed(2)}</span></div>
              )}
              <div className="flex justify-between font-bold text-sm text-[#26302B] border-b border-[#DDD9D0] pb-2">
                <span>TOTAL:</span>
                <span>${lastTicket.total.toFixed(2)}</span>
              </div>
              {lastTicket.change > 0 && (
                <div className="flex justify-between text-[#3F7D58] font-bold pt-1">
                  <span>Cambio Entregado:</span>
                  <span>${lastTicket.change.toFixed(2)}</span>
                </div>
              )}
            </div>

            <div className="w-full space-y-2 pt-2">
              <Button
                variant="outline"
                className="w-full border-[#556B5D] text-[#556B5D] hover:bg-[#556B5D]/10"
                onClick={async () => {
                  if (!lastTicket) return;
                  setDownloadingPdf(true);
                  try {
                    const { downloadSaleReceiptPDF } = await import("@/lib/pdf/sale-receipt-pdf");
                    await downloadSaleReceiptPDF(
                      {
                        ticketNumber: lastTicket.ticketNumber,
                        createdAt: lastTicket.createdAt,
                        clientName: lastTicket.clientName,
                        sellerName: session?.fullName || null,
                        locationName: tenant?.name || null,
                        subtotal: lastTicket.subtotal,
                        discountAmount: lastTicket.discountAmount,
                        total: lastTicket.total,
                        items: lastTicket.items,
                        payments: lastTicket.payments,
                        change: lastTicket.change,
                      },
                      {
                        name: tenant?.name,
                        phone: tenant?.phone,
                        email: tenant?.email,
                      }
                    );
                  } catch (err) {
                    console.error("Error al descargar ticket PDF:", err);
                    alert("Error al generar PDF del ticket.");
                  } finally {
                    setDownloadingPdf(false);
                  }
                }}
                disabled={downloadingPdf}
              >
                {downloadingPdf ? (
                  <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />
                ) : (
                  <Download className="w-4 h-4 mr-1.5" />
                )}
                {downloadingPdf ? "Generando..." : "Descargar Recibo PDF"}
              </Button>

              <Button variant="outline" className="w-full" onClick={handlePrintTicket}>
                <Printer className="w-4 h-4 mr-1.5" />
                Imprimir Ticket Térmico
              </Button>
              <Button className="w-full bg-[#556B5D] hover:bg-[#44564A]" onClick={handleNewSale}>
                Nueva Venta
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Barra Flotante Inferior de Carrito en Móvil */}
      {cart.items.length > 0 && !isMobileCartOpen && (
        <div className="lg:hidden fixed bottom-3 left-3 right-3 p-3 bg-[#26302B] text-white rounded-2xl shadow-2xl z-40 flex items-center justify-between gap-3 animate-fade-in border border-[#38463F]">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-[#556B5D] text-white flex items-center justify-center relative shadow-xs">
              <ShoppingCart className="w-5 h-5" />
              <span className="absolute -top-1 -right-1 bg-[#C49A5A] text-white text-[10px] font-bold w-5 h-5 rounded-full flex items-center justify-center border-2 border-[#26302B]">
                {cart.itemCount()}
              </span>
            </div>
            <div>
              <p className="text-[11px] text-[#A6B5AC] font-medium">{cart.itemCount()} prenda{cart.itemCount() > 1 ? "s" : ""}</p>
              <p className="text-sm font-extrabold font-mono text-white">${total.toFixed(2)} MXN</p>
            </div>
          </div>

          <button
            onClick={() => setIsMobileCartOpen(true)}
            className="px-4 py-2.5 rounded-xl bg-[#3F7D58] hover:bg-[#326446] text-white text-xs font-bold shadow-md flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer"
          >
            <span>Ver Carrito / Cobrar</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Modal de Selección Rápida de Variantes */}
      <POSVariantSelectModal
        isOpen={!!selectedProductForModal}
        onClose={() => setSelectedProductForModal(null)}
        product={selectedProductForModal}
        onAddToCart={handleAddToCartFromModal}
      />
    </div>
    {lastTicket && (
      <article className="hidden print:block print:w-[64mm] print:max-w-full print:font-mono print:text-[10px] print:leading-snug print:text-black">
        <div className="text-center border-b border-dashed border-black pb-2">
          <h1 className="font-bold text-sm">{tenant?.name || session?.companyName || "Punto de venta"}</h1>
          <p>Ticket {lastTicket.ticketNumber}</p>
          <p>{new Date(lastTicket.createdAt).toLocaleString("es-MX")}</p>
          <p>{lastTicket.clientName}</p>
        </div>
        <ul className="py-2 space-y-1.5 border-b border-dashed border-black">
          {lastTicket.items.map((item, index) => (
            <li key={index} className="break-inside-avoid">
              <p>{item.productName} {[item.colorName, item.sizeName].filter(Boolean).join(" · ")}</p>
              <div className="flex justify-between gap-2">
                <span>{item.quantity} × ${item.unitPrice.toFixed(2)}</span>
                <span>${item.subtotal.toFixed(2)}</span>
              </div>
            </li>
          ))}
        </ul>
        <div className="pt-2 space-y-1 break-inside-avoid">
          <div className="flex justify-between"><span>Subtotal</span><span>${lastTicket.subtotal.toFixed(2)}</span></div>
          {lastTicket.discountAmount > 0 && (
            <div className="flex justify-between"><span>Descuento</span><span>-${lastTicket.discountAmount.toFixed(2)}</span></div>
          )}
          <div className="flex justify-between font-bold"><span>Total (MXN)</span><span>${lastTicket.total.toFixed(2)}</span></div>
          {lastTicket.change > 0 && (
            <div className="flex justify-between"><span>Cambio</span><span>${lastTicket.change.toFixed(2)}</span></div>
          )}
        </div>
      </article>
    )}
    </>
  );
}
