"use client";

import { useState, useEffect, useRef } from "react";
import { X, Package, ArrowUpRight, ArrowDownLeft, RefreshCw, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { inventoryService, type StockItemView } from "@/services/inventory.service";
import type { Location } from "@/types/domain.types";

interface InventoryAdjustmentModalProps {
  tenantId: string;
  userId?: string;
  onClose: () => void;
  onSuccess: () => Promise<void>;
  preselectedVariantId?: string;
  preselectedLocationId?: string;
  requiresAssignedLocation?: boolean;
}

export function InventoryAdjustmentModal({
  tenantId,
  userId,
  onClose,
  onSuccess,
  preselectedVariantId,
  preselectedLocationId,
  requiresAssignedLocation = false,
}: InventoryAdjustmentModalProps) {
  const [locations, setLocations] = useState<Location[]>([]);
  const [stockItems, setStockItems] = useState<StockItemView[]>([]);
  const [selectedVariantId, setSelectedVariantId] = useState<string>(preselectedVariantId || "");
  const [locationChoice, setLocationChoice] = useState("");
  const [movementType, setMovementType] = useState<"ENTRADA" | "AJUSTE" | "SALIDA">("ENTRADA");
  const [quantityInput, setQuantityInput] = useState("1");
  const [reason, setReason] = useState<string>("");
  const [searchFilter, setSearchFilter] = useState<string>("");

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const submission = useRef(false);
  const [stock, setStock] = useState<{ variantId: string; locationId: string; quantity: number | null } | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([
      inventoryService.getLocations(tenantId),
      inventoryService.getAllVariantsForAdjustment(tenantId, preselectedVariantId),
    ]).then(([locs, items]) => {
      if (!active) return;
      setLocations(locs);
      setStockItems(items);
      if (locs.length === 0 || items.length === 0 || (preselectedLocationId && !locs.some((location) => location.id === preselectedLocationId))) {
        setErrorMsg("La variante o la sucursal ya no está disponible. Actualiza el inventario e intenta de nuevo.");
      }
    }).catch(() => {
      if (active) setErrorMsg("No se pudieron cargar los productos o sucursales.");
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [tenantId, preselectedVariantId, preselectedLocationId]);

  const filteredItems = stockItems.filter(
    (item) =>
      item.sku.toLowerCase().includes(searchFilter.toLowerCase()) ||
      item.productName.toLowerCase().includes(searchFilter.toLowerCase()) ||
      (item.colorName && item.colorName.toLowerCase().includes(searchFilter.toLowerCase())) ||
      (item.sizeName && item.sizeName.toLowerCase().includes(searchFilter.toLowerCase()))
  );

  const selectedItem = filteredItems.find((item) => item.variantId === selectedVariantId) || filteredItems[0];
  const variantId = selectedItem?.variantId;
  const selectedLocationId = preselectedLocationId || locationChoice || (locations.length === 1 ? locations[0].id : "");
  const locationId = locations.find((location) => location.id === selectedLocationId)?.id;
  const missingAssignedLocation = requiresAssignedLocation && !preselectedLocationId;
  const currentStock = stock && stock.variantId === variantId && stock.locationId === locationId ? stock.quantity : undefined;
  const quantity = quantityInput === "" ? NaN : Number(quantityInput);
  const validQuantity = Number.isInteger(quantity) && quantity <= 2147483647 && quantity >= (movementType === "AJUSTE" ? 0 : 1);

  useEffect(() => {
    if (!variantId || !locationId || missingAssignedLocation) return;
    let active = true;
    inventoryService.getVariantQuantity(tenantId, variantId, locationId)
      .then((quantity) => { if (active) setStock({ variantId, locationId, quantity }); })
      .catch(() => { if (active) setStock({ variantId, locationId, quantity: null }); });
    return () => { active = false; };
  }, [tenantId, variantId, locationId, missingAssignedLocation]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submission.current || !variantId || !locationId || !validQuantity || missingAssignedLocation) return;

    submission.current = true;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const result = await inventoryService.registerMovement({
        tenantId, variantId, locationId, userId,
        type: movementType,
        quantity,
        reason: reason.trim() || undefined,
      });
      if (!result.success) {
        setErrorMsg(result.error || "Ocurrió un error al registrar el movimiento.");
        return;
      }
      await onSuccess();
      onClose();
    } catch {
      setErrorMsg("No se pudo confirmar el registro. Revisa el historial antes de volver a intentarlo.");
    } finally {
      submission.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4 animate-fade-in">
      <div role="dialog" aria-modal="true" aria-labelledby="stock-movement-title" className="w-full max-w-lg max-h-full overflow-y-auto bg-white rounded-xl shadow-2xl border border-[#DDD9D0]">
        {/* Modal Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#DDD9D0] bg-[#F8F6F1]">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-[#EBF0EC] text-[#556B5D] rounded-lg">
              <Package className="w-5 h-5" />
            </div>
            <div>
              <h2 id="stock-movement-title" className="text-base font-semibold text-[#26302B]">
                Movimiento de Inventario
              </h2>
              <p className="text-xs text-[#6B7A71]">
                Registra entradas, mermas o ajustes de existencias
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={submitting}
            aria-label="Cerrar movimiento de inventario"
            className="p-1.5 text-[#6B7A71] hover:text-[#26302B] hover:bg-[#E7E3DA] rounded-lg transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Form */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {(errorMsg || missingAssignedLocation) && (
            <div role="alert" className="flex items-center gap-2 p-3 text-xs text-[#B85450] bg-[#FAEAEA] border border-[#B85450]/20 rounded-lg">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg || "Tu perfil necesita una sucursal asignada para registrar movimientos."}</span>
            </div>
          )}

          {/* Tipo de movimiento */}
          <div>
            <label className="block text-xs font-semibold text-[#6B7A71] uppercase tracking-wider mb-2">
              Tipo de Operación
            </label>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setMovementType("ENTRADA")}
                disabled={submitting}
                aria-pressed={movementType === "ENTRADA"}
                className={`flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-lg border text-xs font-medium transition-all ${
                  movementType === "ENTRADA"
                    ? "bg-[#EBF5F0] border-[#3F7D58] text-[#3F7D58] shadow-xs"
                    : "bg-white border-[#DDD9D0] text-[#6B7A71] hover:bg-[#F8F6F1]"
                }`}
              >
                <ArrowUpRight className="w-4 h-4" />
                Entrada
              </button>

              <button
                type="button"
                onClick={() => setMovementType("AJUSTE")}
                disabled={submitting}
                aria-pressed={movementType === "AJUSTE"}
                className={`flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-lg border text-xs font-medium transition-all ${
                  movementType === "AJUSTE"
                    ? "bg-[#FDF5E4] border-[#D89B2B] text-[#D89B2B] shadow-xs"
                    : "bg-white border-[#DDD9D0] text-[#6B7A71] hover:bg-[#F8F6F1]"
                }`}
              >
                <RefreshCw className="w-4 h-4" />
                Ajuste Directo
              </button>

              <button
                type="button"
                onClick={() => setMovementType("SALIDA")}
                disabled={submitting}
                aria-pressed={movementType === "SALIDA"}
                className={`flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-lg border text-xs font-medium transition-all ${
                  movementType === "SALIDA"
                    ? "bg-[#FAEAEA] border-[#B85450] text-[#B85450] shadow-xs"
                    : "bg-white border-[#DDD9D0] text-[#6B7A71] hover:bg-[#F8F6F1]"
                }`}
              >
                <ArrowDownLeft className="w-4 h-4" />
                Salida / Merma
              </button>
            </div>
          </div>

          {/* Buscador y Selección de Producto */}
          <div>
            <label htmlFor="stock-movement-variant" className="block text-xs font-semibold text-[#6B7A71] uppercase tracking-wider mb-1.5">
              Producto / Variante
            </label>
            {!preselectedVariantId && (
              <input
                type="text"
                placeholder="Buscar por SKU o modelo..."
                value={searchFilter}
                disabled={submitting}
                onChange={(e) => setSearchFilter(e.target.value)}
                className="w-full mb-2 px-3 py-1.5 text-xs border border-[#DDD9D0] rounded-lg focus:outline-none focus:border-[#556B5D]"
              />
            )}
            <select
              id="stock-movement-variant"
              value={variantId ?? ""}
              disabled={loading || submitting || !!preselectedVariantId}
              onChange={(e) => setSelectedVariantId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-[#DDD9D0] rounded-lg bg-white text-[#26302B] focus:outline-none focus:border-[#556B5D]"
              required
            >
              {filteredItems.length === 0 ? (
                <option value="">{loading ? "Cargando variantes…" : "No hay variantes encontradas"}</option>
              ) : (
                filteredItems.map((item) => (
                  <option key={item.variantId} value={item.variantId}>
                    {[item.sku, item.productName, item.colorName, item.sleeveTypeName, item.sizeName].filter(Boolean).join(" · ")}
                  </option>
                ))
              )}
            </select>
          </div>

          {/* Ubicación / Bodega */}
          <div>
            <label htmlFor="stock-movement-location" className="block text-xs font-semibold text-[#6B7A71] uppercase tracking-wider mb-1.5">
              Ubicación / Almacén
            </label>
            <select
              id="stock-movement-location"
              value={locationId ?? ""}
              onChange={(e) => setLocationChoice(e.target.value)}
              disabled={loading || submitting || !!preselectedLocationId || missingAssignedLocation}
              className="w-full px-3 py-2 text-sm border border-[#DDD9D0] rounded-lg bg-white text-[#26302B] focus:outline-none focus:border-[#556B5D]"
              required
            >
              <option value="">{loading ? "Cargando sucursales…" : "Selecciona una sucursal"}</option>
              {locations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name}
                  </option>
                ))}
            </select>
          </div>

          {/* Cantidad y Motivo */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label={movementType === "AJUSTE" ? "Nuevo total de existencias" : movementType === "ENTRADA" ? "Piezas a agregar" : "Piezas a retirar"}
              type="number"
              min={movementType === "AJUSTE" ? 0 : 1}
              step={1}
              max={2147483647}
              value={quantityInput}
              disabled={submitting}
              onChange={(e) => setQuantityInput(e.target.value)}
              required
            />

            <div>
              <label className="block text-xs font-semibold text-[#6B7A71] uppercase tracking-wider mb-1.5">
                Motivo / Referencia
              </label>
              <input
                type="text"
                placeholder="Ej. Reabastecimiento taller, merma..."
                value={reason}
                disabled={submitting}
                onChange={(e) => setReason(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#DDD9D0] rounded-lg bg-white text-[#26302B] focus:outline-none focus:border-[#556B5D]"
              />
            </div>
          </div>

          {/* Preview del Stock resultante */}
          {currentStock === null && <p className="text-xs text-[#6B7A71]">No se pudieron consultar las existencias de esta sucursal.</p>}
          {typeof currentStock === "number" && (
            <div className="p-3 bg-[#F8F6F1] rounded-lg border border-[#E7E3DA] flex items-center justify-between text-xs text-[#6B7A71]">
              <span>Stock Actual: <strong className="text-[#26302B]">{currentStock}</strong></span>
              {validQuantity && <span>
                Resultado Estimado:{" "}
                <strong className="text-[#556B5D]">
                  {movementType === "ENTRADA"
                    ? currentStock + quantity
                    : movementType === "SALIDA"
                    ? Math.max(0, currentStock - quantity)
                    : quantity}{" "}
                  unidades
                </strong>
              </span>}
            </div>
          )}

          {/* Footer Actions */}
          <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#DDD9D0]">
            <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
              Cancelar
            </Button>
            <Button type="submit" loading={submitting} disabled={loading || !variantId || !locationId || !validQuantity || missingAssignedLocation}>
              Guardar Movimiento
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
