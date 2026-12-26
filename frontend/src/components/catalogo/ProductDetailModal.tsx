"use client";

import { useState, useEffect, useRef } from "react";
import {
  X,
  ChevronLeft,
  ChevronRight,
  MessageCircle,
  Ruler,
  Shirt,
  Plus,
  Minus,
  ShoppingBag,
  CheckCircle,
  ZoomIn,
} from "lucide-react";
import type { PublicProductView } from "@/services/public-catalog.service";
import type { PublicCartItem } from "@/components/catalogo/PublicCartDrawer";
import { formatWhatsAppPhone } from "@/lib/utils/formatters";
import { ImageZoomModal } from "@/components/catalogo/ImageZoomModal";
import { PublicCheckout } from "@/components/catalogo/PublicCheckout";
import { AVARIS_TENANT_ID, MAX_CHECKOUT_ITEM_QUANTITY } from "@/lib/mercado-pago/storefront";
import { trackCatalogEvent } from "@/lib/analytics/catalog-analytics";

interface ProductDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  product: PublicProductView | null;
  tenantId?: string;
  tenantName?: string;
  tenantWhatsapp?: string | null;
  onAddToCart?: (item: PublicCartItem) => void;
  colorOptions?: { name: string; hexCode: string | null }[];
}

const FALLBACK_COLOR_HEX: Record<string, string> = {
  blanco: "#FFFFFF",
  negro: "#222624",
  "azul cielo": "#8BB8E8",
  "azul marino": "#243343",
  lino: "#E6DCCB",
  beige: "#E6DCCB",
  natural: "#E6DCCB",
  arena: "#E6DCCB",
  rosa: "#F2B8C6",
  verde: "#556B5D",
  amarillo: "#E8C55A",
  mostaza: "#E8C55A",
  gris: "#9CA3AF",
  rojo: "#8E3535",
  vino: "#8E3535",
};

function resolveColorHex(
  colorName: string,
  colorOptions?: { name: string; hexCode: string | null }[]
): string | null {
  const normalized = colorName.trim().toLowerCase();
  if (!normalized) return null;

  const matchedOption = colorOptions?.find(
    (opt) => opt.name.trim().toLowerCase() === normalized && Boolean(opt.hexCode)
  );
  if (matchedOption?.hexCode) {
    return matchedOption.hexCode;
  }

  if (FALLBACK_COLOR_HEX[normalized]) {
    return FALLBACK_COLOR_HEX[normalized];
  }

  for (const [key, hex] of Object.entries(FALLBACK_COLOR_HEX)) {
    if (normalized.includes(key)) return hex;
  }

  return null;
}

function getInitialSelection(product: PublicProductView) {
  const firstColor = product.availableColors[0] || "";

  const fixedSleeve = product.sleeveTypeName || "";
  const activeSleeve =
    fixedSleeve ||
    Array.from(
      new Set(
        product.variants
          .filter((v) => !firstColor || v.colorName === firstColor)
          .map((v) => v.sleeveTypeName)
          .filter(Boolean) as string[]
      )
    )[0] ||
    "";

  const matchingVariants = product.variants.filter(
    (v) =>
      (!firstColor || v.colorName === firstColor) &&
      (!activeSleeve || v.sleeveTypeName === activeSleeve)
  );

  const uniqueSizes = Array.from(
    new Set(matchingVariants.map((v) => v.sizeName).filter(Boolean) as string[])
  );

  const firstInStockSize = uniqueSizes.find((sz) =>
    matchingVariants.some((v) => v.sizeName === sz && (v.stock ?? 0) > 0)
  );

  return {
    color: firstColor,
    sleeve: activeSleeve,
    size: firstInStockSize || uniqueSizes[0] || "",
  };
}

const SIZE_GUIDE_ITEMS = [
  { size: "36", chest: "92 cm" },
  { size: "38", chest: "97 cm" },
  { size: "40", chest: "102 cm" },
  { size: "42", chest: "107 cm" },
  { size: "44", chest: "112 cm" },
  { size: "46", chest: "117 cm" },
];

export function ProductDetailModal({
  isOpen,
  onClose,
  product,
  tenantId,
  tenantName = "Guayaberas Ábito & Montejo",
  tenantWhatsapp,
  onAddToCart,
  colorOptions,
}: ProductDetailModalProps) {
  if (!isOpen || !product) return null;

  return (
    <ProductDetailModalContent
      key={product.cardKey || product.productId}
      onClose={onClose}
      product={product}
      tenantId={tenantId}
      tenantName={tenantName}
      tenantWhatsapp={tenantWhatsapp}
      onAddToCart={onAddToCart}
      colorOptions={colorOptions}
    />
  );
}

interface ProductDetailModalContentProps {
  onClose: () => void;
  product: PublicProductView;
  tenantId?: string;
  tenantName: string;
  tenantWhatsapp?: string | null;
  onAddToCart?: (item: PublicCartItem) => void;
  colorOptions?: { name: string; hexCode: string | null }[];
}

function ProductDetailModalContent({
  onClose,
  product,
  tenantId,
  tenantName,
  tenantWhatsapp,
  onAddToCart,
  colorOptions,
}: ProductDetailModalContentProps) {
  const initialSelection = getInitialSelection(product);

  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const [selectedColor, setSelectedColor] = useState<string>(initialSelection.color);
  const [selectedSleeve, setSelectedSleeve] = useState<string>(initialSelection.sleeve);
  const [selectedSize, setSelectedSize] = useState<string>(initialSelection.size);
  const [quantity, setQuantity] = useState(1);
  const [showSizeGuide, setShowSizeGuide] = useState(false);
  const [addedSuccess, setAddedSuccess] = useState(false);
  const [isZoomOpen, setIsZoomOpen] = useState(false);

  const touchStartXRef = useRef<number | null>(null);
  const addedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
      if (addedTimerRef.current) clearTimeout(addedTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isZoomOpen) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isZoomOpen, onClose]);

  const images =
    product.images && product.images.length > 0
      ? product.images.map((img) => img.url)
      : product.imageUrl
      ? [product.imageUrl]
      : [];

  const currentColor = selectedColor || product.availableColors[0] || "";

  // Mangas reactivas para el color seleccionado
  const sleevesForColor = product.variants
    .filter((v) => !currentColor || v.colorName === currentColor)
    .map((v) => v.sleeveTypeName)
    .filter(Boolean) as string[];
  const availableSleeves = Array.from(new Set(sleevesForColor));
  const currentSleeve =
    selectedSleeve && availableSleeves.includes(selectedSleeve)
      ? selectedSleeve
      : availableSleeves[0] || "";

  // Tallas reactivas para Color + Tipo de Manga
  const sizesForColorAndSleeve = product.variants
    .filter(
      (v) =>
        (!currentColor || v.colorName === currentColor) &&
        (!currentSleeve || v.sleeveTypeName === currentSleeve)
    )
    .map((v) => v.sizeName)
    .filter(Boolean) as string[];
  const availableSizes = Array.from(new Set(sizesForColorAndSleeve));

  const currentSize =
    selectedSize && availableSizes.includes(selectedSize)
      ? selectedSize
      : availableSizes[0] || "";

  const hasMultipleColors = product.availableColors.length > 1;
  const hasMultipleSleeves = availableSleeves.length > 1;
  const hasLongSizeLabels = availableSizes.some((s) => s.length > 4);

  const hasAnySoldOutSize = availableSizes.some((size) => {
    const v = product.variants.find(
      (variant) =>
        (!currentColor || variant.colorName === currentColor) &&
        (!currentSleeve || variant.sleeveTypeName === currentSleeve) &&
        variant.sizeName === size
    );
    return (v?.stock ?? 0) <= 0;
  });

  // Variante exacta
  const matchingVariant = product.variants.find(
    (v) =>
      (!currentColor || v.colorName === currentColor) &&
      (!currentSleeve || v.sleeveTypeName === currentSleeve) &&
      (!currentSize || v.sizeName === currentSize)
  );

  const finalPrice = matchingVariant ? matchingVariant.salePrice : product.minPrice;
  const currentStock = matchingVariant ? matchingVariant.stock : 0;
  const isOutOfStock = matchingVariant ? matchingVariant.stock <= 0 : false;
  const isLowStock = currentStock > 0 && currentStock <= 3;

  const formattedUnitPrice = finalPrice.toLocaleString("es-MX", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const formattedSubtotal = (finalPrice * quantity).toLocaleString("es-MX", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  const handleColorChange = (newColor: string) => {
    setSelectedColor(newColor);

    const sleeves = product.variants
      .filter((v) => v.colorName === newColor)
      .map((v) => v.sleeveTypeName)
      .filter(Boolean) as string[];
    const uniqueSleeves = Array.from(new Set(sleeves));
    const newSleeve = uniqueSleeves.includes(selectedSleeve)
      ? selectedSleeve
      : uniqueSleeves[0] || "";
    setSelectedSleeve(newSleeve);

    const validVariants = product.variants.filter(
      (v) => v.colorName === newColor && (!newSleeve || v.sleeveTypeName === newSleeve)
    );
    const unique = Array.from(
      new Set(validVariants.map((v) => v.sizeName).filter(Boolean) as string[])
    );
    if (!unique.includes(selectedSize)) {
      const nextInStock = unique.find((sz) =>
        validVariants.some((v) => v.sizeName === sz && (v.stock ?? 0) > 0)
      );
      setSelectedSize(nextInStock || unique[0] || "");
    }
  };

  const handleSleeveChange = (newSleeve: string) => {
    setSelectedSleeve(newSleeve);
    const validVariants = product.variants.filter(
      (v) => (!currentColor || v.colorName === currentColor) && v.sleeveTypeName === newSleeve
    );
    const unique = Array.from(
      new Set(validVariants.map((v) => v.sizeName).filter(Boolean) as string[])
    );
    if (!unique.includes(selectedSize)) {
      const nextInStock = unique.find((sz) =>
        validVariants.some((v) => v.sizeName === sz && (v.stock ?? 0) > 0)
      );
      setSelectedSize(nextInStock || unique[0] || "");
    }
  };

  const handlePrevImage = () => {
    if (images.length <= 1) return;
    setActiveImageIndex((prev) => (prev === 0 ? images.length - 1 : prev - 1));
  };

  const handleNextImage = () => {
    if (images.length <= 1) return;
    setActiveImageIndex((prev) => (prev === images.length - 1 ? 0 : prev + 1));
  };

  const handleGalleryTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    touchStartXRef.current = e.touches[0]?.clientX ?? null;
  };

  const handleGalleryTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (touchStartXRef.current === null || images.length <= 1) {
      touchStartXRef.current = null;
      return;
    }
    const endX = e.changedTouches[0]?.clientX ?? touchStartXRef.current;
    const deltaX = endX - touchStartXRef.current;
    touchStartXRef.current = null;

    if (Math.abs(deltaX) > 40) {
      if (deltaX < 0) handleNextImage();
      else handlePrevImage();
    }
  };

  const selectedItem: PublicCartItem | null = matchingVariant
    ? {
        cartItemId: `${product.productId}-${currentColor}-${currentSleeve}-${currentSize}`,
        productId: product.productId,
        variantId: matchingVariant.variantId,
        productName: `${product.name}${currentSleeve ? ` (${currentSleeve})` : ""}`,
        colorName: currentColor,
        sizeName: currentSize,
        unitPrice: finalPrice,
        quantity,
        imageUrl: images[0] || product.imageUrl || null,
      }
    : null;

  const handleAddToCartClick = () => {
    if (!onAddToCart || !selectedItem || isOutOfStock || addedSuccess) return;
    trackCatalogEvent("add_to_cart", {
      tenantId: tenantId || "",
      productId: product.productId,
      productName: product.name,
      quantity,
      unitPrice: finalPrice,
    });
    onAddToCart(selectedItem);
    setAddedSuccess(true);
    addedTimerRef.current = setTimeout(() => {
      setAddedSuccess(false);
      onClose();
    }, 1200);
  };

  const handleSendWhatsApp = () => {
    const rawPhone = tenantWhatsapp || "";
    const phone = formatWhatsAppPhone(rawPhone);
    if (!phone) {
      alert("No hay número de WhatsApp registrado.");
      return;
    }
    trackCatalogEvent("whatsapp_click", {
      tenantId: tenantId || "",
      productId: product.productId,
      productName: product.name,
      quantity,
    });
    const totalAmount = (finalPrice * quantity).toLocaleString("es-MX", {
      style: "currency",
      currency: "MXN",
    });
    const message =
      `¡Hola ${tenantName}! Me interesa adquirir lo siguiente:\n\n` +
      `Prenda: ${product.name}\n` +
      `Color: ${currentColor || "Estándar"}\n` +
      `Manga: ${currentSleeve || "Estándar"}\n` +
      `Talla: ${currentSize || "Estándar"}\n` +
      `Cantidad: ${quantity} pieza${quantity > 1 ? "s" : ""}\n` +
      `Total estimado: ${totalAmount} MXN\n\n` +
      `¿Tienen disponibilidad? ¿Hacen envíos?`;

    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(message)}`, "_blank");
  };

  const singleColorHex = currentColor ? resolveColorHex(currentColor, colorOptions) : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end md:items-center justify-center p-0 md:p-4 lg:p-6 font-[Outfit]"
      style={{ backgroundColor: "rgba(38,48,43,0.72)", backdropFilter: "blur(6px)" }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={product.name}
        className="relative w-full md:max-w-3xl lg:max-w-4xl max-h-[94dvh] md:max-h-[88vh] flex flex-col md:flex-row rounded-t-3xl md:rounded-3xl overflow-hidden shadow-2xl bg-white animate-slide-up-sheet md:animate-fade-in"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Indicador sutil de arrastre en móvil */}
        <span
          aria-hidden="true"
          className="md:hidden absolute top-2 left-1/2 -translate-x-1/2 z-30 w-10 h-1 rounded-full bg-[#26302B]/20 pointer-events-none"
        />

        {/* Botón flotante para cerrar (único con title="Cerrar ventana") */}
        <button
          type="button"
          onClick={onClose}
          className="absolute top-3 right-3 z-30 w-9 h-9 rounded-full bg-white/90 backdrop-blur-md text-[#26302B] hover:bg-white border border-[#E4DDD1]/80 shadow-md flex items-center justify-center transition-all cursor-pointer"
          title="Cerrar ventana"
          aria-label="Cerrar ventana"
        >
          <X className="w-4 h-4" />
        </button>

        {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
            GALERÍA FOTOGRÁFICA PROTAGONISTA
        ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
        <div
          onTouchStart={handleGalleryTouchStart}
          onTouchEnd={handleGalleryTouchEnd}
          className="relative w-full md:w-[47%] lg:w-1/2 shrink-0 bg-[#F3EDE2] h-[38dvh] min-h-[248px] max-h-[340px] sm:h-[42dvh] sm:max-h-[380px] md:h-auto md:max-h-none md:min-h-[500px] overflow-hidden select-none"
        >
          {images.length > 0 ? (
            <>
              {/* Fondo ambiental suave para evitar franjas vacías en móvil */}
              <img
                src={images[activeImageIndex]}
                alt=""
                aria-hidden="true"
                className="absolute inset-0 w-full h-full object-cover scale-110 blur-2xl opacity-25 pointer-events-none"
              />
              <img
                src={images[activeImageIndex]}
                alt={product.name}
                onClick={() => setIsZoomOpen(true)}
                className="relative z-10 w-full h-full object-contain md:object-cover object-center md:object-top transition-transform duration-300 cursor-zoom-in"
              />
            </>
          ) : (
            <div className="relative z-10 w-full h-full flex flex-col items-center justify-center text-[#C49A5A] gap-2 p-8">
              <Shirt className="w-16 h-16 stroke-1" />
              <span className="text-xs text-[#8B7D6B] font-medium">Sin fotografía</span>
            </div>
          )}

          {/* Cápsula superior izquierda: Ampliar + Contador */}
          {images.length > 0 && (
            <div className="absolute top-3 left-3 z-20 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setIsZoomOpen(true)}
                className="h-8 px-2.5 rounded-full bg-white/90 backdrop-blur-md border border-[#E4DDD1]/80 text-[#26302B] hover:bg-white text-[11px] font-bold inline-flex items-center gap-1 shadow-sm transition-colors cursor-pointer"
                title="Ampliar imagen"
                aria-label="Ampliar imagen"
              >
                <ZoomIn className="w-3.5 h-3.5 text-[#556B5D]" />
                <span className="hidden sm:inline">Ampliar</span>
              </button>
              {images.length > 1 && (
                <span className="h-7 px-2 rounded-full bg-[#26302B]/75 backdrop-blur-md text-white text-[10px] font-bold inline-flex items-center">
                  {activeImageIndex + 1} / {images.length}
                </span>
              )}
            </div>
          )}

          {/* Flechas laterales */}
          {images.length > 1 && (
            <>
              <button
                type="button"
                onClick={handlePrevImage}
                aria-label="Imagen anterior"
                className="absolute left-2.5 top-1/2 -translate-y-1/2 z-20 w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-white/85 backdrop-blur-md text-[#26302B] hover:bg-white border border-[#E4DDD1]/70 shadow-sm flex items-center justify-center transition-all cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleNextImage}
                aria-label="Siguiente imagen"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 z-20 w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-white/85 backdrop-blur-md text-[#26302B] hover:bg-white border border-[#E4DDD1]/70 shadow-sm flex items-center justify-center transition-all cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </>
          )}

          {/* Miniaturas flotantes tipo glass */}
          {images.length > 1 && (
            <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5 px-2 py-1.5 rounded-2xl bg-white/85 backdrop-blur-md border border-white/80 shadow-lg max-w-[90%] overflow-x-auto no-scrollbar">
              {images.map((imgUrl, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setActiveImageIndex(idx)}
                  aria-label={`Ver foto ${idx + 1}`}
                  className={`w-9 h-10 sm:w-10 sm:h-11 rounded-xl overflow-hidden border-2 transition-all shrink-0 cursor-pointer ${
                    activeImageIndex === idx
                      ? "border-[#26302B] shadow-xs scale-105"
                      : "border-transparent opacity-65 hover:opacity-100"
                  }`}
                >
                  <img src={imgUrl} alt="" className="w-full h-full object-cover object-top" />
                </button>
              ))}
            </div>
          )}
        </div>

        {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
            PANEL DERECHO / INFERIOR: DETALLES Y COMPRA
        ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
        <div className="w-full md:w-[53%] lg:w-1/2 flex flex-col flex-1 min-h-0 bg-white overflow-hidden">
          <div className="px-4 pt-3.5 pb-4 sm:px-5 md:p-6 space-y-3.5 md:space-y-4 flex-1 overflow-y-auto">
            {/* 1) Categoría + Estado de disponibilidad en tiempo real */}
            <div className="flex items-center justify-between gap-2 flex-wrap md:pr-11">
              {product.categoryName ? (
                <span className="text-[10px] font-extrabold px-2.5 py-0.5 rounded-full uppercase tracking-wider bg-[#F5EFE3] text-[#9A7234] border border-[#E6DAC6]">
                  {product.categoryName}
                </span>
              ) : (
                <span />
              )}

              <span
                className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border inline-flex items-center gap-1.5 ${
                  isOutOfStock
                    ? "bg-[#FAEAEA] text-[#A14A46] border-[#E7B7B2]"
                    : isLowStock
                    ? "bg-[#FBF4E8] text-[#9A671A] border-[#EAD0A2]"
                    : "bg-[#EBF5F0] text-[#2D6A46] border-[#BCE0CA]"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`w-1.5 h-1.5 rounded-full ${
                    isOutOfStock
                      ? "bg-[#A14A46]"
                      : isLowStock
                      ? "bg-[#C49A5A]"
                      : "bg-[#2D6A46]"
                  }`}
                />
                {isOutOfStock
                  ? "Agotado en esta talla"
                  : isLowStock
                  ? `¡Últimas ${currentStock} pza${currentStock !== 1 ? "s" : ""}!`
                  : `${currentStock} pza${currentStock !== 1 ? "s" : ""} disponible${currentStock !== 1 ? "s" : ""}`}
              </span>
            </div>

            {/* 2) Título, Precio y Fichas Compactas cuando hay 1 sola opción */}
            <div>
              <h2 className="text-lg sm:text-xl md:text-[22px] font-extrabold tracking-tight text-[#26302B] leading-snug">
                {product.name}
              </h2>

              <div className="flex items-baseline flex-wrap gap-x-2 gap-y-1 mt-1">
                <span className="text-2xl sm:text-[28px] font-extrabold text-[#26302B] tracking-tight tabular-nums">
                  ${formattedUnitPrice}
                </span>
                <span className="text-xs font-bold text-[#8B7D6B]">MXN</span>
                {quantity > 1 && (
                  <span className="text-[11px] font-bold px-2 py-0.5 rounded-lg bg-[#EBF0EC] text-[#356847] tabular-nums">
                    Subtotal: ${formattedSubtotal}
                  </span>
                )}
              </div>

              {product.maxPrice > product.minPrice && (
                <p className="text-[11px] mt-0.5 text-[#8B7D6B]">
                  Precios desde ${product.minPrice.toFixed(2)} hasta ${product.maxPrice.toFixed(2)} MXN
                </p>
              )}

              {/* Fichas informativas compactas cuando color o manga tienen una sola opción */}
              {((!hasMultipleColors && currentColor) || (!hasMultipleSleeves && currentSleeve)) && (
                <div className="flex flex-wrap items-center gap-1.5 pt-2.5">
                  {!hasMultipleColors && currentColor && (
                    <span className="bg-[#FAF7F2] border border-[#E4DDD1] text-[#26302B] text-[11px] font-bold px-2.5 py-1 rounded-full inline-flex items-center gap-1.5">
                      {singleColorHex && (
                        <span
                          aria-hidden="true"
                          className="w-2.5 h-2.5 rounded-full border border-black/20 shrink-0"
                          style={{ backgroundColor: singleColorHex }}
                        />
                      )}
                      <span>Color: {currentColor}</span>
                    </span>
                  )}
                  {!hasMultipleSleeves && currentSleeve && (
                    <span className="bg-[#FAF7F2] border border-[#E4DDD1] text-[#26302B] text-[11px] font-bold px-2.5 py-1 rounded-full inline-flex items-center gap-1.5">
                      <Shirt className="w-3 h-3 text-[#C49A5A] shrink-0" />
                      <span>{currentSleeve}</span>
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* 3) Descripción */}
            {product.description && (
              <p className="text-xs leading-relaxed text-[#6E6254]">{product.description}</p>
            )}

            {/* 4) Selector interactivo de Color (solo si hay 2+ colores) */}
            {hasMultipleColors && (
              <div>
                <p className="text-xs font-extrabold uppercase tracking-wider text-[#26302B] mb-2">
                  Color
                  {currentColor && (
                    <span className="text-xs font-bold normal-case tracking-normal text-[#556B5D] ml-1.5">
                      · {currentColor}
                    </span>
                  )}
                </p>
                <div className="flex flex-wrap gap-2">
                  {product.availableColors.map((color) => {
                    const hex = resolveColorHex(color, colorOptions);
                    const isActive = currentColor === color;
                    return (
                      <button
                        key={color}
                        type="button"
                        onClick={() => handleColorChange(color)}
                        className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-all inline-flex items-center gap-1.5 cursor-pointer ${
                          isActive
                            ? "border-[#556B5D] bg-[#EEF3EE] text-[#26302B] ring-1 ring-[#556B5D]"
                            : "border-[#E4DDD1] bg-white text-[#26302B] hover:border-[#C49A5A]"
                        }`}
                      >
                        {hex && (
                          <span
                            aria-hidden="true"
                            className="w-3 h-3 rounded-full border border-black/20 shrink-0"
                            style={{ backgroundColor: hex }}
                          />
                        )}
                        <span>{color}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 5) Selector interactivo de Tipo de Manga (solo si hay 2+ mangas) */}
            {hasMultipleSleeves && (
              <div>
                <p className="text-xs font-extrabold uppercase tracking-wider text-[#26302B] mb-2">
                  Tipo de manga
                  {currentSleeve && (
                    <span className="text-xs font-bold normal-case tracking-normal text-[#556B5D] ml-1.5">
                      · {currentSleeve}
                    </span>
                  )}
                </p>
                <div className="flex flex-wrap gap-2">
                  {availableSleeves.map((slv) => {
                    const isActive = currentSleeve === slv;
                    return (
                      <button
                        key={slv}
                        type="button"
                        onClick={() => handleSleeveChange(slv)}
                        className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                          isActive
                            ? "bg-[#26302B] text-white border-[#26302B] shadow-2xs"
                            : "bg-white text-[#26302B] border-[#E4DDD1] hover:border-[#556B5D]"
                        }`}
                      >
                        {slv}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 6) Selector de Talla estilo tienda de moda */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-2">
                <p className="text-xs font-extrabold uppercase tracking-wider text-[#26302B]">
                  Talla
                  {currentSize && (
                    <span className="text-xs font-bold normal-case tracking-normal text-[#556B5D] ml-1.5">
                      · {currentSize}
                    </span>
                  )}
                </p>
                <button
                  type="button"
                  onClick={() => setShowSizeGuide((prev) => !prev)}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-[#9A7234] hover:text-[#26302B] underline underline-offset-2 transition-colors cursor-pointer"
                >
                  <Ruler className="w-3.5 h-3.5" />
                  <span>Guía de tallas</span>
                </button>
              </div>

              {availableSizes.length === 0 ? (
                <p className="text-xs px-3 py-2 rounded-xl border text-[#A14A46] bg-[#FAEAEA] border-[#E7B7B2]">
                  Sin tallas disponibles en esta combinación.
                </p>
              ) : (
                <div
                  className={
                    hasLongSizeLabels
                      ? "grid grid-cols-3 sm:grid-cols-4 gap-2"
                      : "grid grid-cols-5 sm:grid-cols-6 gap-2"
                  }
                >
                  {availableSizes.map((size) => {
                    const variantForSize = product.variants.find(
                      (v) =>
                        (!currentColor || v.colorName === currentColor) &&
                        (!currentSleeve || v.sleeveTypeName === currentSleeve) &&
                        v.sizeName === size
                    );
                    const isSoldOut = (variantForSize?.stock ?? 0) <= 0;
                    const isSelected = currentSize === size;
                    return (
                      <button
                        key={size}
                        type="button"
                        onClick={() => {
                          if (!isSoldOut) setSelectedSize(size);
                        }}
                        disabled={isSoldOut}
                        title={isSoldOut ? `Talla ${size} agotada` : `Talla ${size}`}
                        aria-label={isSoldOut ? `Talla ${size} agotada` : `Talla ${size}`}
                        className={`h-10 sm:h-11 rounded-xl text-xs sm:text-sm font-extrabold relative overflow-hidden flex items-center justify-center transition-all ${
                          isSoldOut
                            ? "bg-[#F5F2EC] text-[#B8B0A4] border border-[#E8E2D8] cursor-not-allowed"
                            : isSelected
                            ? "bg-[#26302B] text-white border-2 border-[#26302B] shadow-xs cursor-pointer"
                            : "bg-white text-[#26302B] border border-[#DCD4C6] hover:border-[#556B5D] hover:bg-[#FAF7F2] cursor-pointer"
                        }`}
                      >
                        <span>{size}</span>
                        {isSoldOut && (
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute w-[140%] h-[1.5px] bg-[#CFC7BA] -rotate-25"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              {hasAnySoldOutSize && (
                <p className="text-[10px] text-[#8B7D6B] mt-1.5">
                  Las tallas tachadas están agotadas temporalmente.
                </p>
              )}

              {/* Guía de tallas desplegable en cuadrícula limpia */}
              {showSizeGuide && (
                <div className="mt-2.5 p-3 rounded-2xl border bg-[#FAF7F2] border-[#E4DDD1]">
                  <p className="text-[11px] font-extrabold text-[#26302B] mb-2">
                    Medidas aproximadas de pecho
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                    {SIZE_GUIDE_ITEMS.map((row) => (
                      <div
                        key={row.size}
                        className="px-2.5 py-1.5 rounded-lg bg-white border border-[#EAE3D7] text-[11px] flex items-center justify-between gap-1"
                      >
                        <span className="font-extrabold text-[#26302B]">Talla {row.size}</span>
                        <span className="font-medium text-[#6E6254]">{row.chest}</span>
                      </div>
                    ))}
                  </div>
                  <p className="mt-2 text-[10px] font-medium text-[#9A7234]">
                    ¿Dudas con tu talla? Escríbenos por WhatsApp para asesorarte.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
              PIE FIJO COMPACTO DE ALTA CONVERSIÓN
          ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
          <div className="px-4 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:px-5 sm:py-4 border-t border-[#EAE3D7] bg-white shrink-0 space-y-2 shadow-[0_-6px_20px_rgba(38,48,43,0.06)]">
            {tenantId === AVARIS_TENANT_ID && (
              <PublicCheckout
                tenantId={tenantId}
                items={selectedItem && !isOutOfStock && !addedSuccess ? [selectedItem] : []}
                direct
                blockedReason={
                  selectedItem && !isOutOfStock && !addedSuccess
                    ? quantity > currentStock
                      ? "Reduce la cantidad a las piezas disponibles."
                      : quantity > MAX_CHECKOUT_ITEM_QUANTITY
                      ? `Puedes comprar hasta ${MAX_CHECKOUT_ITEM_QUANTITY} piezas de esta variante en un pedido.`
                      : undefined
                    : undefined
                }
              />
            )}

            {/* Fila 1: Stepper de cantidad + Botón principal Agregar al Pedido */}
            <div className="flex items-center gap-2.5">
              <div className="h-11 px-1 rounded-xl bg-[#FAF7F2] border border-[#E4DDD1] flex items-center shrink-0">
                <button
                  type="button"
                  aria-label="Reducir cantidad"
                  onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                  className="w-8 h-9 rounded-lg hover:bg-white text-[#26302B] flex items-center justify-center transition-colors cursor-pointer"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <span className="min-w-[28px] text-center font-extrabold text-xs sm:text-sm text-[#26302B] tabular-nums">
                  {quantity}
                </span>
                <button
                  type="button"
                  aria-label="Aumentar cantidad"
                  onClick={() => setQuantity((q) => Math.min(isOutOfStock ? 1 : 99, q + 1))}
                  className="w-8 h-9 rounded-lg hover:bg-white text-[#26302B] flex items-center justify-center transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>

              <button
                type="button"
                onClick={handleAddToCartClick}
                disabled={isOutOfStock || !matchingVariant || addedSuccess}
                className="flex-1 h-11 px-4 rounded-xl text-xs sm:text-sm font-extrabold text-white flex items-center justify-center gap-2 shadow-sm transition-all active:scale-[0.99] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                style={{ backgroundColor: addedSuccess ? "#3F7D58" : "#26302B" }}
              >
                {addedSuccess ? (
                  <>
                    <CheckCircle className="w-4 h-4 text-white shrink-0" />
                    <span>¡Agregado al Pedido!</span>
                  </>
                ) : (
                  <>
                    <ShoppingBag className="w-4 h-4 shrink-0" />
                    <span>Agregar al Pedido</span>
                  </>
                )}
              </button>
            </div>

            {/* Fila 2: WhatsApp estilizado */}
            <button
              type="button"
              onClick={handleSendWhatsApp}
              className="w-full h-10 rounded-xl text-xs font-bold bg-[#EBF7F0] hover:bg-[#DCF2E5] text-[#186A3B] border border-[#A8DFC0] flex items-center justify-center gap-2 transition-all active:scale-[0.99] cursor-pointer"
            >
              <MessageCircle className="w-4 h-4 text-[#1FA855] shrink-0" />
              <span>Pedir por WhatsApp</span>
            </button>
          </div>
        </div>
      </div>

      {/* Modal de Zoom */}
      <ImageZoomModal
        isOpen={isZoomOpen}
        onClose={() => setIsZoomOpen(false)}
        images={images}
        initialIndex={activeImageIndex}
        productName={product.name}
      />
    </div>
  );
}
