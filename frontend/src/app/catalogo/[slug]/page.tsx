"use client";

import { LastOrderLink, useCheckoutPilot } from "@/components/catalogo/PublicCheckout";

import { useEffect, useState, useCallback, useMemo, useRef, use } from "react";
import { useSearchParams, useRouter, usePathname } from "next/navigation";
import Link from "next/link";
import {
  Phone,
  MapPin,
  MessageCircle,
  X,
  Package,
  Eye,
  Shirt,
  ChevronRight,
  ChevronDown,
  SlidersHorizontal,
  Search,
  Check,
  Copy,
  ArrowLeft,
  LogOut,
} from "lucide-react";
import { useAuthStore } from "@/stores/auth.store";
import { authService } from "@/services/auth.service";
import {
  publicCatalogService,
  type PublicTenantInfo,
  type PublicFilterOptions,
  type PublicProductView,
} from "@/services/public-catalog.service";
import type { ProductVariant } from "@/types/domain.types";
import { ProductDetailModal } from "@/components/catalogo/ProductDetailModal";
import { PublicCartDrawer, type PublicCartItem } from "@/components/catalogo/PublicCartDrawer";
import { CookieConsentAndAnalytics } from "@/components/catalogo/CookieConsentAndAnalytics";
import { openCookieSettings, trackCatalogEvent } from "@/lib/analytics/catalog-analytics";
import { Suspense } from "react";

type FilterSectionKey = "manga" | "talla" | "color" | "modelo";

function publicCatalogShareUrl() {
  const { origin, pathname, search, hash } = window.location;
  return origin + pathname + search + (hash.startsWith("#compra-piloto=") ? "" : hash);
}

function normalizeComparableText(value?: string | null): string {
  return (value || "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function PublicCatalogContent({ slug }: { slug: string }) {
  useCheckoutPilot(slug);
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { session, setSession, logout } = useAuthStore();

  const handleLogout = async () => {
    try {
      await authService.logout();
      logout();
      router.push("/login");
    } catch (err) {
      console.error("Error al cerrar sesión:", err);
      logout();
      router.push("/login");
    }
  };

  const [tenantInfo, setTenantInfo] = useState<PublicTenantInfo | null>(null);
  const [filterOptions, setFilterOptions] = useState<PublicFilterOptions>({
    modelos: [],
    colores: [],
    tallas: [],
    mangas: [],
  });

  const [allVariants, setAllVariants] = useState<ProductVariant[]>([]);
  const [selectedProductForModal, setSelectedProductForModal] = useState<PublicProductView | null>(null);
  const [loading, setLoading] = useState(true);
  const [copiedLink, setCopiedLink] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  // Estado del panel móvil de filtros (Bottom Sheet)
  const [isFilterSheetOpen, setIsFilterSheetOpen] = useState(false);
  const [modelSearchQuery, setModelSearchQuery] = useState("");
  const mangaSectionRef = useRef<HTMLDivElement | null>(null);
  const tallaSectionRef = useRef<HTMLDivElement | null>(null);
  const colorSectionRef = useRef<HTMLDivElement | null>(null);
  const modeloSectionRef = useRef<HTMLDivElement | null>(null);

  // Estado del Carrito / Lista de Pedido Público
  const [cartItems, setCartItems] = useState<PublicCartItem[]>([]);
  const [searchText, setSearchText] = useState("");
  const trackedTenantViewRef = useRef<string | null>(null);

  const selectedModelo = searchParams.get("modelo") || "";
  const selectedManga = searchParams.get("manga") || "";
  const selectedTalla = searchParams.get("talla") || "";
  const selectedColor = searchParams.get("color") || "";

  // Clave derivada para reiniciar paginación automáticamente al cambiar cualquier filtro
  const filterPaginationKey = `${selectedModelo}|${selectedManga}|${selectedTalla}|${selectedColor}|${searchText.trim()}`;
  const [paginationState, setPaginationState] = useState<{ key: string; count: number }>({
    key: filterPaginationKey,
    count: 16,
  });
  const visibleCount = paginationState.key === filterPaginationKey ? paginationState.count : 16;

  const setVisibleCount = useCallback(
    (updater: number | ((prev: number) => number)) => {
      setPaginationState((prev) => {
        const current = prev.key === filterPaginationKey ? prev.count : 16;
        const next = typeof updater === "function" ? updater(current) : updater;
        return { key: filterPaginationKey, count: next };
      });
    },
    [filterPaginationKey]
  );

  // Carga única por tienda; el filtrado se resuelve instantáneamente en memoria
  const loadData = useCallback(async () => {
    setLoading(true);
    const bundle = await publicCatalogService.getPublicBundleBySlug(slug);
    if (!bundle || !bundle.tenant) {
      setTenantInfo(null);
      setAllVariants([]);
      setLoading(false);
      return;
    }
    setTenantInfo(bundle.tenant);
    setFilterOptions(bundle.filterOptions);
    setAllVariants(bundle.catalog || []);
    setLoading(false);
  }, [slug]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadData();
  }, [loadData]);

  const groupedProducts = useMemo(() => {
    let filtered = allVariants;

    if (selectedModelo) {
      const m = selectedModelo.toLowerCase();
      filtered = filtered.filter(
        (item) =>
          item.productId.toLowerCase() === m ||
          (item.product?.name || "").toLowerCase().includes(m)
      );
    }
    if (selectedManga) {
      const sl = selectedManga.toLowerCase();
      filtered = filtered.filter(
        (item) =>
          item.sleeveTypeId?.toLowerCase() === sl ||
          (item.sleeveType?.name || "").toLowerCase().includes(sl)
      );
    }
    if (selectedTalla) {
      const t = selectedTalla.toLowerCase();
      filtered = filtered.filter(
        (item) =>
          item.sizeId?.toLowerCase() === t ||
          (item.size?.name || "").toLowerCase() === t
      );
    }
    if (selectedColor) {
      const c = selectedColor.toLowerCase();
      filtered = filtered.filter(
        (item) =>
          item.colorId?.toLowerCase() === c ||
          (item.color?.name || "").toLowerCase().includes(c)
      );
    }

    return publicCatalogService.groupProductsForCatalog(filtered);
  }, [allVariants, selectedModelo, selectedManga, selectedTalla, selectedColor]);

  useEffect(() => {
    if (tenantInfo?.id && trackedTenantViewRef.current !== tenantInfo.id) {
      trackedTenantViewRef.current = tenantInfo.id;
      trackCatalogEvent("catalog_view", {
        slug: tenantInfo.slug,
        tenantId: tenantInfo.id,
      });
    }
  }, [tenantInfo?.id, tenantInfo?.slug]);

  // Revalidación ligera de sesión solo cuando hay indicio de sesión autenticada
  useEffect(() => {
    const hasSessionHint =
      Boolean(useAuthStore.getState().session) ||
      document.cookie.includes("sb-") ||
      document.cookie.includes("-auth-token");

    if (!hasSessionHint) return;

    let cancelled = false;
    authService
      .getCurrentSession()
      .then((freshSession) => {
        if (!cancelled) {
          setSession(freshSession);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSession(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [setSession]);

  useEffect(() => {
    const handleScroll = () => setScrolled(window.scrollY > 160);
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  // Bloqueo de scroll y cierre con Escape cuando el panel móvil de filtros está abierto
  useEffect(() => {
    if (!isFilterSheetOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsFilterSheetOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isFilterSheetOpen]);

  const openFilterSheet = (section?: FilterSectionKey) => {
    setModelSearchQuery("");
    setIsFilterSheetOpen(true);
    if (section) {
      requestAnimationFrame(() => {
        const targetMap: Record<FilterSectionKey, HTMLDivElement | null> = {
          manga: mangaSectionRef.current,
          talla: tallaSectionRef.current,
          color: colorSectionRef.current,
          modelo: modeloSectionRef.current,
        };
        targetMap[section]?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
    }
  };

  const updateFilters = (key: "modelo" | "talla" | "color" | "manga", value: string) => {
    const params = new URLSearchParams(searchParams.toString());
    if (value) params.set(key, value);
    else params.delete(key);
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  const clearDropdownFilters = () => {
    router.replace(pathname, { scroll: false });
  };

  const clearAllFilters = () => {
    setSearchText("");
    router.replace(pathname, { scroll: false });
  };

  const handleCopyLink = () => {
    navigator.clipboard.writeText(publicCatalogShareUrl());
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2500);
  };

  const handleShareWhatsApp = () => {
    const url = publicCatalogShareUrl();
    const text = `¡Hola! Te invito a ver nuestro catálogo digital de ${tenantInfo?.name || "nuestra tienda"}: ${url}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
  };

  // Manejadores del Carrito
  const handleAddToCart = (newItem: PublicCartItem) => {
    setCartItems((prev) => {
      const index = prev.findIndex((i) => i.cartItemId === newItem.cartItemId);
      if (index >= 0) {
        const updated = [...prev];
        updated[index] = { ...updated[index], quantity: updated[index].quantity + newItem.quantity };
        return updated;
      }
      return [...prev, newItem];
    });
  };

  const handleUpdateCartQuantity = (cartItemId: string, newQuantity: number) => {
    setCartItems((prev) =>
      prev.map((item) => (item.cartItemId === cartItemId ? { ...item, quantity: newQuantity } : item))
    );
  };

  const handleRemoveCartItem = (cartItemId: string) => {
    setCartItems((prev) => prev.filter((item) => item.cartItemId !== cartItemId));
  };

  const handleClearCart = () => setCartItems([]);

  // Filtrado predictivo instantáneo por texto en el cliente
  const displayedProducts = useMemo(() => {
    if (!searchText.trim()) return groupedProducts;
    const q = searchText.toLowerCase().trim();
    return groupedProducts.filter((p) => {
      const matchName = p.name.toLowerCase().includes(q);
      const matchCategory = p.categoryName?.toLowerCase().includes(q);
      const matchColor = p.availableColors.some((c) => c.toLowerCase().includes(q));
      return matchName || matchCategory || matchColor;
    });
  }, [groupedProducts, searchText]);

  const filteredModelOptions = useMemo(() => {
    const q = modelSearchQuery.trim().toLowerCase();
    if (!q) return filterOptions.modelos;
    return filterOptions.modelos.filter((m) => m.name.toLowerCase().includes(q));
  }, [filterOptions.modelos, modelSearchQuery]);

  const selectedColorHex = useMemo(() => {
    if (!selectedColor) return null;
    const found = filterOptions.colores.find(
      (c) => c.name.toLowerCase() === selectedColor.toLowerCase()
    );
    return found?.hexCode || null;
  }, [filterOptions.colores, selectedColor]);

  const activeDropdownFilterCount = [
    selectedModelo,
    selectedManga,
    selectedTalla,
    selectedColor,
  ].filter(Boolean).length;

  const hasActiveDropdownFilters = activeDropdownFilterCount > 0;
  const hasActiveFilters = Boolean(hasActiveDropdownFilters || searchText.trim());
  const hasAnyFilterOptions =
    filterOptions.mangas.length > 0 ||
    filterOptions.tallas.length > 0 ||
    filterOptions.colores.length > 0 ||
    filterOptions.modelos.length > 0 ||
    hasActiveDropdownFilters;

  if (!tenantInfo && !loading) {
    return (
      <div className="min-h-screen bg-[#FAF7F2] flex flex-col items-center justify-center p-8 text-center font-[Outfit]">
        <div className="w-16 h-16 rounded-2xl bg-[#EDE7DA] text-[#C49A5A] flex items-center justify-center mb-4 border border-[#E4DDD1]">
          <Shirt className="w-8 h-8" />
        </div>
        <h1 className="text-xl font-bold text-[#26302B]">Tienda no encontrada</h1>
        <p className="text-xs text-[#8B7D6B] max-w-sm mt-1">
          No existe ninguna tienda registrada con el enlace &ldquo;{slug}&rdquo;.
        </p>
      </div>
    );
  }

  // Permisos de personal de la tienda actual (nunca expuestos a visitantes externos ni otras empresas)
  const isStoreStaff = Boolean(
    session && tenantInfo && session.tenantId === tenantInfo.id && session.role !== "buyer"
  );
  const canShareCatalog = Boolean(
    isStoreStaff && (session?.role === "admin" || session?.role === "seller")
  );

  // Evitar repetir el nombre de la tienda en la franja dorada superior
  const rawBanner = tenantInfo?.bannerText?.trim() || "";
  const customAnnouncement =
    rawBanner && normalizeComparableText(rawBanner) !== normalizeComparableText(tenantInfo?.name)
      ? rawBanner
      : null;

  return (
    <div
      className="min-h-screen flex flex-col pb-20"
      style={{ backgroundColor: "#FAF7F2", fontFamily: "'Outfit', sans-serif" }}
    >
      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          BARRA SUPERIOR EXCLUSIVA PARA PERSONAL DE LA TIENDA
      ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      {isStoreStaff && (
        <div className="bg-[#1E2722] text-[#FAF7F2] border-b border-[#C49A5A]/35">
          <div className="max-w-7xl mx-auto px-3.5 sm:px-6 py-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Link
                href="/dashboard"
                className="inline-flex items-center gap-1.5 h-8 px-2.5 sm:px-3 text-xs font-bold rounded-lg bg-[#2A3630] hover:bg-[#35443C] text-[#FAF7F2] border border-[#C49A5A]/30 transition-colors shrink-0"
                title="Regresar al panel de administración"
              >
                <ArrowLeft className="w-3.5 h-3.5 text-[#C49A5A]" />
                <span className="hidden sm:inline">Volver al Panel</span>
                <span className="sm:hidden">Panel</span>
              </Link>
              <span className="hidden sm:inline-flex text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[#C49A5A]/15 text-[#E5C185]">
                Modo equipo
              </span>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {canShareCatalog && (
                <>
                  <button
                    type="button"
                    onClick={handleCopyLink}
                    className={`inline-flex items-center gap-1.5 h-8 px-2.5 sm:px-3 text-xs font-bold rounded-lg border transition-all cursor-pointer ${
                      copiedLink
                        ? "bg-[#3F7D58] text-white border-[#3F7D58]"
                        : "bg-white/10 hover:bg-white/15 text-white border-white/20"
                    }`}
                    title="Copiar enlace del catálogo al portapapeles"
                  >
                    {copiedLink ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-white shrink-0" />
                        <span className="hidden sm:inline">¡Enlace Copiado!</span>
                        <span className="sm:hidden">Copiado</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-[#E5C185] shrink-0" />
                        <span className="hidden sm:inline">Copiar enlace</span>
                        <span className="sm:hidden">Copiar</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleShareWhatsApp}
                    aria-label="Compartir catálogo por WhatsApp"
                    className="inline-flex items-center gap-1.5 h-8 px-2.5 sm:px-3 text-xs font-bold rounded-lg bg-[#25D366] hover:bg-[#1EBE5D] text-white transition-all cursor-pointer"
                    title="Compartir catálogo por WhatsApp"
                  >
                    <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden sm:inline">Compartir</span>
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={handleLogout}
                aria-label="Cerrar sesión"
                className="inline-flex items-center justify-center gap-1.5 h-8 w-8 sm:w-auto sm:px-2.5 text-xs font-bold rounded-lg bg-white/5 hover:bg-[#B85450]/25 text-[#F2B8B5] border border-white/15 transition-all cursor-pointer"
                title="Cerrar sesión"
              >
                <LogOut className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">Salir</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          FRANJA SUPERIOR DE ANUNCIO (SIN REPETIR EL NOMBRE)
      ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      {customAnnouncement ? (
        <div
          style={{ backgroundColor: "#C49A5A" }}
          className="text-white text-[10px] sm:text-[11px] text-center py-1 sm:py-1.5 px-3 font-semibold tracking-[0.12em] uppercase truncate"
        >
          {customAnnouncement}
        </div>
      ) : (
        <div
          aria-hidden="true"
          className="h-[3px] w-full bg-gradient-to-r from-[#26302B] via-[#C49A5A] to-[#26302B]"
        />
      )}

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          HEADER VITRINA "BOUTIQUE CENTRADA" (OPCIÓN A)
      ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      <header
        className="border-b border-[#E6DEC8]"
        style={{ background: "linear-gradient(180deg, #F3ECE0 0%, #FAF7F2 100%)" }}
      >
        <div className="max-w-3xl mx-auto px-4 pt-4 pb-3.5 sm:pt-6 sm:pb-5 flex flex-col items-center text-center">
          {/* Medallón / Placa Blanca de Logo Protagonista */}
          <div className="p-1.5 rounded-2xl bg-white shadow-[0_6px_20px_rgba(38,48,43,0.09)] ring-1 ring-[#C49A5A]/45 border border-[#EDE5D6]">
            {tenantInfo?.logoUrl ? (
              <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-xl overflow-hidden bg-white flex items-center justify-center">
                <img
                  src={tenantInfo.logoUrl}
                  alt={tenantInfo?.name || "Logo de la tienda"}
                  className="w-full h-full object-contain"
                />
              </div>
            ) : (
              <div
                className="w-16 h-16 sm:w-20 sm:h-20 rounded-xl flex items-center justify-center font-extrabold text-2xl sm:text-3xl border border-[#C49A5A]/30"
                style={{ backgroundColor: "#26302B", color: "#C49A5A" }}
              >
                {tenantInfo?.name?.slice(0, 1).toUpperCase() || "G"}
              </div>
            )}
          </div>

          {/* Sello editorial sutil */}
          <div className="mt-2.5 flex items-center justify-center gap-2">
            <span aria-hidden="true" className="w-5 h-px bg-[#C49A5A]/60" />
            <span className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-[#9A7234]">
              Catálogo Oficial
            </span>
            <span aria-hidden="true" className="w-5 h-px bg-[#C49A5A]/60" />
          </div>

          {/* Nombre protagonista de la tienda */}
          <h1 className="mt-1 font-extrabold text-xl sm:text-2xl md:text-[28px] tracking-tight leading-tight text-[#26302B] max-w-xl">
            {tenantInfo?.name || "Catálogo Digital"}
          </h1>

          {/* Contacto / ubicación refinada */}
          {(tenantInfo?.phone || tenantInfo?.address) && (
            <div className="mt-2 flex flex-wrap items-center justify-center gap-2 text-xs">
              {tenantInfo?.phone && (
                <a
                  href={`tel:${tenantInfo.phone.replace(/[^\d+]/g, "")}`}
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/85 border border-[#E4DDD1] hover:border-[#C49A5A] text-[11px] sm:text-xs font-semibold text-[#26302B] shadow-2xs transition-colors"
                >
                  <Phone className="w-3 h-3 text-[#C49A5A] shrink-0" />
                  <span>{tenantInfo.phone}</span>
                </a>
              )}
              {tenantInfo?.address && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white/60 border border-[#EAE3D5] text-[11px] sm:text-xs text-[#7D705F] max-w-[260px] sm:max-w-md truncate">
                  <MapPin className="w-3 h-3 text-[#C49A5A] shrink-0" />
                  <span className="truncate">{tenantInfo.address}</span>
                </span>
              )}
            </div>
          )}
        </div>
      </header>

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          BARRA COMPACTA FLOTANTE AL HACER SCROLL
      ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      <div
        aria-hidden={!scrolled}
        className={`fixed top-0 inset-x-0 z-40 bg-[#FAF7F2]/95 backdrop-blur-md border-b border-[#E4DDD1] transition-all duration-250 ${
          scrolled
            ? "translate-y-0 opacity-100 shadow-md"
            : "-translate-y-full opacity-0 pointer-events-none"
        }`}
      >
        <div className="max-w-7xl mx-auto px-3.5 sm:px-6 h-12 flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-white p-0.5 border border-[#C49A5A]/40 shadow-2xs shrink-0 flex items-center justify-center overflow-hidden">
              {tenantInfo?.logoUrl ? (
                <img
                  src={tenantInfo.logoUrl}
                  alt=""
                  className="w-full h-full object-contain rounded-md"
                />
              ) : (
                <div className="w-full h-full rounded-md bg-[#26302B] text-[#C49A5A] flex items-center justify-center font-extrabold text-xs">
                  {tenantInfo?.name?.slice(0, 1).toUpperCase() || "G"}
                </div>
              )}
            </div>
            <span className="font-extrabold text-sm text-[#26302B] truncate">
              {tenantInfo?.name || "Catálogo Digital"}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {canShareCatalog && (
              <>
                <button
                  type="button"
                  tabIndex={scrolled ? 0 : -1}
                  onClick={handleCopyLink}
                  className={`h-8 px-2.5 rounded-xl border text-[11px] font-bold inline-flex items-center gap-1 transition-all cursor-pointer ${
                    copiedLink
                      ? "bg-[#3F7D58] text-white border-[#3F7D58]"
                      : "bg-white text-[#26302B] border-[#E4DDD1] hover:border-[#C49A5A]"
                  }`}
                  title="Copiar enlace del catálogo"
                >
                  {copiedLink ? (
                    <Check className="w-3.5 h-3.5 text-white shrink-0" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-[#C49A5A] shrink-0" />
                  )}
                  <span className="hidden sm:inline">{copiedLink ? "Copiado" : "Copiar"}</span>
                </button>
                <button
                  type="button"
                  tabIndex={scrolled ? 0 : -1}
                  onClick={handleShareWhatsApp}
                  aria-label="Compartir catálogo por WhatsApp"
                  className="h-8 w-8 sm:w-auto sm:px-2.5 rounded-xl bg-[#25D366] hover:bg-[#1EBE5D] text-white text-[11px] font-bold inline-flex items-center justify-center gap-1 transition-all cursor-pointer"
                  title="Compartir catálogo por WhatsApp"
                >
                  <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline">WhatsApp</span>
                </button>
              </>
            )}

            <button
              type="button"
              tabIndex={scrolled ? 0 : -1}
              onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
              className="h-8 px-2.5 rounded-xl bg-white border border-[#E4DDD1] hover:border-[#C49A5A] text-[11px] font-bold text-[#26302B] inline-flex items-center gap-1.5 shadow-2xs cursor-pointer"
            >
              <Search className="w-3.5 h-3.5 text-[#C49A5A]" />
              <span>Buscar</span>
            </button>
          </div>
        </div>
      </div>

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          BARRA COMPACTA DE BÚSQUEDA + FILTROS INTELIGENTES
      ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      <section
        aria-label="Búsqueda y filtros del catálogo"
        className="max-w-7xl w-full mx-auto px-3.5 sm:px-6 pt-3 sm:pt-5 pb-1"
      >
        {/* Fila principal: Buscador + Botón de Filtros en móvil */}
        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#8B7D6B] pointer-events-none" />
            <input
              type="text"
              inputMode="search"
              enterKeyHint="search"
              aria-label="Buscar por modelo, bordado o color"
              placeholder="Buscar modelo o color..."
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              className="w-full h-10 sm:h-11 pl-9 sm:pl-10 pr-9 text-base sm:text-sm placeholder:text-xs sm:placeholder:text-sm font-semibold rounded-xl sm:rounded-2xl border bg-white text-[#26302B] placeholder:text-[#8B7D6B]/75 shadow-2xs transition-all focus:outline-hidden focus:border-[#556B5D] focus:ring-2 focus:ring-[#556B5D]/20"
              style={{ borderColor: searchText ? "#556B5D" : "#E4DDD1" }}
            />
            {searchText && (
              <button
                type="button"
                onClick={() => setSearchText("")}
                aria-label="Limpiar búsqueda"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#8B7D6B] hover:text-[#26302B] rounded-full hover:bg-[#FAF7F2] transition-colors cursor-pointer"
                title="Limpiar búsqueda"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Botón compacto de Filtros (Solo Móvil < md) */}
          <button
            type="button"
            onClick={() => openFilterSheet()}
            aria-expanded={isFilterSheetOpen}
            aria-controls="mobile-filters-sheet"
            className={`md:hidden shrink-0 h-10 px-3.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 shadow-2xs transition-all cursor-pointer ${
              hasActiveDropdownFilters
                ? "bg-[#26302B] text-white border-[#26302B]"
                : "bg-white text-[#26302B] border-[#E4DDD1] hover:border-[#C49A5A]"
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-[#C49A5A] shrink-0" />
            <span>Filtros</span>
            {activeDropdownFilterCount > 0 && (
              <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#C49A5A] text-white text-[10px] font-extrabold flex items-center justify-center">
                {activeDropdownFilterCount}
              </span>
            )}
          </button>
        </div>

        {/* Tira horizontal de acceso rápido en Móvil (< md) */}
        {!loading && hasAnyFilterOptions && (
          <div className="md:hidden mt-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {/* Chips directos de Manga (cuando hay 1 a 4 opciones) */}
            {filterOptions.mangas.length > 0 && filterOptions.mangas.length <= 4 ? (
              filterOptions.mangas.map((sl) => {
                const isActive = selectedManga.toLowerCase() === sl.name.toLowerCase();
                return (
                  <button
                    key={sl.id}
                    type="button"
                    onClick={() => updateFilters("manga", isActive ? "" : sl.name)}
                    className={`h-7 px-2.5 rounded-full text-[11px] font-bold border shrink-0 flex items-center gap-1 transition-all cursor-pointer ${
                      isActive
                        ? "bg-[#26302B] text-white border-[#26302B]"
                        : "bg-white text-[#26302B] border-[#E4DDD1] active:bg-[#EDE7DA]"
                    }`}
                  >
                    <span>{sl.name}</span>
                    {isActive && <X className="w-3 h-3 text-[#C49A5A]" />}
                  </button>
                );
              })
            ) : (filterOptions.mangas.length > 4 || selectedManga) ? (
              selectedManga ? (
                <div className="h-7 pl-2.5 pr-1 rounded-full bg-[#26302B] text-white border border-[#26302B] text-[11px] font-bold shrink-0 inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => openFilterSheet("manga")}
                    className="cursor-pointer"
                  >
                    {selectedManga}
                  </button>
                  <button
                    type="button"
                    onClick={() => updateFilters("manga", "")}
                    aria-label="Quitar filtro de manga"
                    className="p-0.5 rounded-full hover:bg-white/15 cursor-pointer"
                  >
                    <X className="w-3 h-3 text-[#C49A5A]" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => openFilterSheet("manga")}
                  className="h-7 px-2.5 rounded-full text-[11px] font-semibold bg-white text-[#26302B] border border-[#E4DDD1] shrink-0 inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>Manga</span>
                  <ChevronDown className="w-3 h-3 text-[#8B7D6B]" />
                </button>
              )
            ) : null}

            {/* Chip inteligente: Talla */}
            {(filterOptions.tallas.length > 0 || selectedTalla) &&
              (selectedTalla ? (
                <div className="h-7 pl-2.5 pr-1 rounded-full bg-[#556B5D] text-white border border-[#556B5D] text-[11px] font-bold shrink-0 inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => openFilterSheet("talla")}
                    className="cursor-pointer"
                  >
                    Talla {selectedTalla}
                  </button>
                  <button
                    type="button"
                    onClick={() => updateFilters("talla", "")}
                    aria-label="Quitar filtro de talla"
                    className="p-0.5 rounded-full hover:bg-white/20 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => openFilterSheet("talla")}
                  className="h-7 px-2.5 rounded-full text-[11px] font-semibold bg-white text-[#26302B] border border-[#E4DDD1] shrink-0 inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>Talla</span>
                  <ChevronDown className="w-3 h-3 text-[#8B7D6B]" />
                </button>
              ))}

            {/* Chip inteligente: Color */}
            {(filterOptions.colores.length > 0 || selectedColor) &&
              (selectedColor ? (
                <div className="h-7 pl-2.5 pr-1 rounded-full bg-[#556B5D] text-white border border-[#556B5D] text-[11px] font-bold shrink-0 inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => openFilterSheet("color")}
                    className="inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {selectedColorHex && (
                      <span
                        className="w-2.5 h-2.5 rounded-full border border-white/60 shrink-0"
                        style={{ backgroundColor: selectedColorHex }}
                      />
                    )}
                    <span>{selectedColor}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => updateFilters("color", "")}
                    aria-label="Quitar filtro de color"
                    className="p-0.5 rounded-full hover:bg-white/20 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => openFilterSheet("color")}
                  className="h-7 px-2.5 rounded-full text-[11px] font-semibold bg-white text-[#26302B] border border-[#E4DDD1] shrink-0 inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>Color</span>
                  <ChevronDown className="w-3 h-3 text-[#8B7D6B]" />
                </button>
              ))}

            {/* Chip inteligente: Modelo */}
            {(filterOptions.modelos.length > 0 || selectedModelo) &&
              (selectedModelo ? (
                <div className="h-7 pl-2.5 pr-1 rounded-full bg-[#556B5D] text-white border border-[#556B5D] text-[11px] font-bold shrink-0 inline-flex items-center gap-1 max-w-[180px]">
                  <button
                    type="button"
                    onClick={() => openFilterSheet("modelo")}
                    className="truncate cursor-pointer"
                  >
                    {selectedModelo}
                  </button>
                  <button
                    type="button"
                    onClick={() => updateFilters("modelo", "")}
                    aria-label="Quitar filtro de modelo"
                    className="p-0.5 rounded-full hover:bg-white/20 shrink-0 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => openFilterSheet("modelo")}
                  className="h-7 px-2.5 rounded-full text-[11px] font-semibold bg-white text-[#26302B] border border-[#E4DDD1] shrink-0 inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>Modelo</span>
                  <ChevronDown className="w-3 h-3 text-[#8B7D6B]" />
                </button>
              ))}
          </div>
        )}

        {/* Barra horizontal de 4 Selects en Escritorio y Tablet (≥ md) */}
        <div
          className="hidden md:block mt-3 bg-white border rounded-2xl px-4 py-3 shadow-2xs"
          style={{ borderColor: "#E4DDD1" }}
        >
          <div className="grid grid-cols-4 gap-3">
            {/* 1. SELECT MODELO */}
            <div className="flex flex-col gap-1">
              <label className="text-[10px] font-bold uppercase tracking-wider text-[#8B7D6B]">
                Modelo
              </label>
              <select
                value={selectedModelo}
                onChange={(e) => updateFilters("modelo", e.target.value)}
                className="w-full px-3 py-2 text-xs font-semibold rounded-xl border bg-[#FAF7F2] text-[#26302B] focus:outline-none focus:border-[#556B5D] cursor-pointer transition-all"
                style={{ borderColor: selectedModelo ? "#556B5D" : "#E4DDD1" }}
              >
                <option value="">Todos los modelos</option>
                {filterOptions.modelos.map((m) => (
                  <option key={m.id} value={m.name}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>

            {/* 2. SELECT TIPO DE MANGA */}
            <div className="flex flex-col gap-1">
              <label className="text-[10px] font-bold uppercase tracking-wider text-[#8B7D6B]">
                Manga
              </label>
              <select
                value={selectedManga}
                onChange={(e) => updateFilters("manga", e.target.value)}
                className="w-full px-3 py-2 text-xs font-semibold rounded-xl border bg-[#FAF7F2] text-[#26302B] focus:outline-none focus:border-[#556B5D] cursor-pointer transition-all"
                style={{ borderColor: selectedManga ? "#556B5D" : "#E4DDD1" }}
              >
                <option value="">Todas las mangas</option>
                {filterOptions.mangas.map((sl) => (
                  <option key={sl.id} value={sl.name}>
                    {sl.name}
                  </option>
                ))}
              </select>
            </div>

            {/* 3. SELECT TALLA */}
            <div className="flex flex-col gap-1">
              <label className="text-[10px] font-bold uppercase tracking-wider text-[#8B7D6B]">
                Talla
              </label>
              <select
                value={selectedTalla}
                onChange={(e) => updateFilters("talla", e.target.value)}
                className="w-full px-3 py-2 text-xs font-semibold rounded-xl border bg-[#FAF7F2] text-[#26302B] focus:outline-none focus:border-[#556B5D] cursor-pointer transition-all"
                style={{ borderColor: selectedTalla ? "#556B5D" : "#E4DDD1" }}
              >
                <option value="">Todas las tallas</option>
                {filterOptions.tallas.map((t) => (
                  <option key={t.id} value={t.name}>
                    Talla {t.name}
                  </option>
                ))}
              </select>
            </div>

            {/* 4. SELECT COLOR */}
            <div className="flex flex-col gap-1">
              <label className="text-[10px] font-bold uppercase tracking-wider text-[#8B7D6B]">
                Color
              </label>
              <select
                value={selectedColor}
                onChange={(e) => updateFilters("color", e.target.value)}
                className="w-full px-3 py-2 text-xs font-semibold rounded-xl border bg-[#FAF7F2] text-[#26302B] focus:outline-none focus:border-[#556B5D] cursor-pointer transition-all"
                style={{ borderColor: selectedColor ? "#556B5D" : "#E4DDD1" }}
              >
                <option value="">Todos los colores</option>
                {filterOptions.colores.map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </section>

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          CUADRÍCULA DE PRODUCTOS
      ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      <div className="max-w-7xl w-full mx-auto px-3.5 sm:px-6 pt-2 pb-4 flex-1">
        {/* Encabezado compacto del listado */}
        <div className="flex items-center justify-between gap-2 mb-2.5 sm:mb-4">
          <p className="text-[11px] sm:text-xs font-semibold text-[#8B7D6B]">
            {loading
              ? "Cargando..."
              : displayedProducts.length <= visibleCount
              ? `${displayedProducts.length} modelo${displayedProducts.length !== 1 ? "s" : ""} disponible${
                  displayedProducts.length !== 1 ? "s" : ""
                }`
              : `Mostrando ${Math.min(visibleCount, displayedProducts.length)} de ${displayedProducts.length} modelos`}
          </p>

          {hasActiveFilters && (
            <div className="flex items-center gap-2 flex-wrap justify-end">
              {/* Chips resumen solo en escritorio */}
              <div className="hidden md:flex items-center gap-1.5 flex-wrap">
                {searchText && (
                  <span className="text-[10px] font-bold bg-[#FAF7F2] text-[#556B5D] px-2 py-0.5 rounded-md border border-[#556B5D]">
                    Búsqueda: &ldquo;{searchText}&rdquo;
                  </span>
                )}
                {selectedModelo && (
                  <span className="text-[10px] font-bold bg-[#EBF0EC] text-[#556B5D] px-2 py-0.5 rounded-md border border-[#A7D7B9]">
                    Modelo: {selectedModelo}
                  </span>
                )}
                {selectedManga && (
                  <span className="text-[10px] font-bold bg-[#EBF0EC] text-[#556B5D] px-2 py-0.5 rounded-md border border-[#A7D7B9]">
                    Manga: {selectedManga}
                  </span>
                )}
                {selectedTalla && (
                  <span className="text-[10px] font-bold bg-[#EBF0EC] text-[#556B5D] px-2 py-0.5 rounded-md border border-[#A7D7B9]">
                    Talla: {selectedTalla}
                  </span>
                )}
                {selectedColor && (
                  <span className="text-[10px] font-bold bg-[#EBF0EC] text-[#556B5D] px-2 py-0.5 rounded-md border border-[#A7D7B9]">
                    Color: {selectedColor}
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={clearAllFilters}
                className="text-[11px] sm:text-xs text-[#B85450] hover:underline inline-flex items-center gap-1 font-bold cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Limpiar filtros</span>
              </button>
            </div>
          )}
        </div>

        {loading ? (
          <div className="flex flex-col items-center justify-center py-20 gap-3 text-[#8B7D6B]">
            <div className="w-10 h-10 border-4 border-[#C49A5A] border-t-transparent rounded-full animate-spin" />
            <p className="text-xs font-semibold">Cargando catálogo...</p>
          </div>
        ) : displayedProducts.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-14 text-center rounded-2xl border-2 border-dashed border-[#E4DDD1] bg-white p-6 sm:p-8">
            <Package className="w-12 h-12 mb-3 text-[#E4DDD1]" />
            <p className="text-base font-bold text-[#26302B]">No encontramos modelos con ese criterio</p>
            <p className="text-xs text-[#8B7D6B] mt-1 max-w-xs">
              {searchText
                ? `No hay modelos que coincidan con "${searchText}".`
                : "Prueba seleccionando otra combinación de talla, manga o color."}
            </p>
            <button
              type="button"
              onClick={clearAllFilters}
              className="mt-4 px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-[#556B5D] hover:bg-[#44564A] transition-colors cursor-pointer"
            >
              Ver todos los modelos
            </button>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-5">
              {displayedProducts.slice(0, visibleCount).map((p) => {
                const isOutOfStock = p.totalStock <= 0;
                const isLowStock = p.totalStock > 0 && p.totalStock <= 3;
                const isCorta = (p.sleeveTypeName || "").toLowerCase().includes("corta");
                return (
                  <div
                    key={p.cardKey ?? p.productId}
                    onClick={() => {
                      trackCatalogEvent("product_view", {
                        slug,
                        productId: p.productId,
                        productName: p.name,
                      });
                      setSelectedProductForModal(p);
                    }}
                    className="group cursor-pointer rounded-2xl overflow-hidden flex flex-col bg-white border border-[#E4DDD1] hover:border-[#556B5D] hover:shadow-lg transition-all"
                  >
                    {/* Fotografía — Ratio 3:4 con Lazy Loading */}
                    <div className="relative overflow-hidden aspect-3/4 bg-[#F5EFE3]">
                      {p.imageUrl ? (
                        <img
                          src={p.imageUrl}
                          alt={p.name}
                          loading="lazy"
                          decoding="async"
                          className="w-full h-full object-cover object-top transition-transform duration-500 group-hover:scale-105"
                        />
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-[#C49A5A]">
                          <Shirt className="w-12 h-12 sm:w-14 sm:h-14 stroke-1" />
                          <span className="text-[11px] text-[#8B7D6B]">Confección Fina</span>
                        </div>
                      )}

                      {/* Overlay con botón al hacer hover en escritorio */}
                      <div className="absolute inset-0 hidden sm:flex items-end justify-center pb-4 opacity-0 group-hover:opacity-100 transition-opacity duration-250 bg-gradient-to-t from-black/60 via-transparent to-transparent">
                        <span className="text-white text-xs font-bold px-4 py-1.5 rounded-full bg-white/20 backdrop-blur-xs border border-white/30 flex items-center gap-1">
                          <Eye className="w-3.5 h-3.5" />
                          Ver Modelo
                        </span>
                      </div>

                      {/* Badge tipo de manga — arriba izquierda */}
                      {p.sleeveTypeName && (
                        <div className="absolute top-2 left-2">
                          <span
                            className={`text-[9px] sm:text-[10px] font-bold px-2 py-0.5 rounded-full shadow-xs ${
                              isCorta ? "bg-[#3F7D58] text-white" : "bg-[#26302B] text-white"
                            }`}
                          >
                            {p.sleeveTypeName}
                          </span>
                        </div>
                      )}

                      {/* Badge de Disponibilidad — arriba derecha */}
                      <div className="absolute top-2 right-2">
                        {isOutOfStock ? (
                          <span className="text-[9px] sm:text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#B85450] text-white shadow-xs">
                            Agotado
                          </span>
                        ) : isLowStock ? (
                          <span className="text-[9px] sm:text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#C49A5A] text-white shadow-xs">
                            Pocas piezas
                          </span>
                        ) : (
                          <span className="text-[9px] sm:text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#3F7D58] text-white shadow-xs">
                            Disponible
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Contenido debajo de la foto */}
                    <div className="p-2.5 sm:p-3.5 flex flex-col gap-1.5 flex-1">
                      <h3 className="font-extrabold text-xs sm:text-sm text-[#26302B] leading-snug line-clamp-2 group-hover:text-[#556B5D] transition-colors">
                        {p.name}
                      </h3>

                      {/* Chips de colores disponibles */}
                      {p.availableColors.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1">
                          {p.availableColors.slice(0, 3).map((col) => (
                            <span
                              key={col}
                              className="text-[10px] px-1.5 py-0.2 rounded bg-[#EDE7DA] text-[#7D705F] font-medium"
                            >
                              {col}
                            </span>
                          ))}
                          {p.availableColors.length > 3 && (
                            <span className="text-[10px] font-bold text-[#C49A5A]">
                              +{p.availableColors.length - 3}
                            </span>
                          )}
                        </div>
                      )}

                      {/* Mangas/tallas de respaldo cuando la tarjeta no trae desglose por talla */}
                      {((!p.sleeveTypeName && p.availableSleeves && p.availableSleeves.length > 0) ||
                        (p.stockBySize.length === 0 && p.availableSizes.length > 0)) && (
                        <div className="flex flex-wrap items-center gap-1">
                          {!p.sleeveTypeName &&
                            p.availableSleeves?.map((sl) => (
                              <span
                                key={sl}
                                className="text-[10px] font-semibold px-1.5 py-0.2 rounded bg-[#EBF0EC] text-[#556B5D] border border-[#A7D7B9]/60"
                              >
                                {sl}
                              </span>
                            ))}

                          {p.stockBySize.length === 0 &&
                            p.availableSizes.map((sz) => (
                              <span
                                key={sz}
                                className="text-[10px] font-bold px-1.5 py-0.2 rounded border border-[#E4DDD1] text-[#26302B] bg-[#F5EFE3]"
                              >
                                {sz}
                              </span>
                            ))}
                        </div>
                      )}

                      {/* Existencia visible por talla, compacta y legible */}
                      {p.stockBySize.length > 0 && (
                        <div className="pt-0.5">
                          <div className="flex items-center justify-between gap-1 mb-1">
                            <p className="text-[9px] sm:text-[10px] font-bold uppercase tracking-wide text-[#8B7D6B]">
                              Existencia por talla
                            </p>
                            <span className="text-[9px] font-semibold text-[#9C8E7B]">pzas</span>
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {p.stockBySize.map(({ sizeName, stock }) => {
                              const hasStock = stock > 0;
                              return hasStock ? (
                                <span
                                  key={sizeName}
                                  title={`Talla ${sizeName}: ${stock} pieza${stock !== 1 ? "s" : ""} disponible${stock !== 1 ? "s" : ""}`}
                                  className="text-[9px] sm:text-[10px] px-1.5 py-0.5 rounded-md border bg-[#EBF5F0] text-[#2D6A46] border-[#B8DEC6] inline-flex items-center gap-1 leading-tight"
                                >
                                  <span className="font-extrabold">{sizeName}</span>
                                  <span className="text-[#3F7D58]/80 font-bold">· {stock}</span>
                                </span>
                              ) : (
                                <span
                                  key={sizeName}
                                  title={`Talla ${sizeName}: Agotada`}
                                  className="text-[9px] sm:text-[10px] px-1.5 py-0.5 rounded-md border bg-[#F6F2EC] text-[#ABA194] border-[#E6DFD3] line-through decoration-[#C5BCB0] font-semibold leading-tight"
                                >
                                  {sizeName}
                                </span>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Precio */}
                      <div className="flex items-center justify-between mt-auto pt-2 border-t border-[#EDE7DA]">
                        <div>
                          <span className="text-[9px] sm:text-[10px] text-[#8B7D6B] block">Precio</span>
                          <p className="text-xs sm:text-sm font-extrabold text-[#556B5D]">
                            ${p.minPrice.toFixed(2)}
                            <span className="text-[9px] sm:text-[10px] font-normal text-[#8B7D6B] ml-0.5">
                              MXN
                            </span>
                          </p>
                        </div>
                        <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-full bg-[#EDE7DA] text-[#556B5D] flex items-center justify-center shrink-0">
                          <ChevronRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Botón de Paginación Progresiva / Cargar Más */}
            {visibleCount < displayedProducts.length && (
              <div className="mt-8 flex flex-col items-center justify-center gap-3 py-4">
                <p className="text-xs text-[#8B7D6B] font-medium">
                  Mostrando{" "}
                  <span className="font-bold text-[#26302B]">
                    {Math.min(visibleCount, displayedProducts.length)}
                  </span>{" "}
                  de <span className="font-bold text-[#26302B]">{displayedProducts.length}</span> modelos
                </p>

                <div className="w-48 h-1.5 bg-[#EDE7DA] rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#556B5D] rounded-full transition-all duration-300"
                    style={{
                      width: `${
                        (Math.min(visibleCount, displayedProducts.length) / displayedProducts.length) * 100
                      }%`,
                    }}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
                  <button
                    type="button"
                    onClick={() => setVisibleCount((prev) => prev + 16)}
                    className="px-6 py-2.5 rounded-xl text-xs font-bold text-white bg-[#556B5D] hover:bg-[#44564A] transition-all shadow-xs hover:shadow-md active:scale-98 cursor-pointer flex items-center gap-2"
                  >
                    <span>
                      Cargar más modelos (+{Math.min(16, displayedProducts.length - visibleCount)})
                    </span>
                  </button>

                  {displayedProducts.length - visibleCount > 16 && (
                    <button
                      type="button"
                      onClick={() => setVisibleCount(displayedProducts.length)}
                      className="px-4 py-2.5 rounded-xl text-xs font-semibold text-[#556B5D] bg-[#EBF0EC] hover:bg-[#DFE8E1] border border-[#A7D7B9]/60 transition-all cursor-pointer"
                    >
                      Ver todos ({displayedProducts.length})
                    </button>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          PANEL DESLIZABLE DE FILTROS EN MÓVIL (BOTTOM SHEET)
      ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      {isFilterSheetOpen && (
        <div
          className="fixed inset-0 z-60 md:hidden flex items-end justify-center bg-[#26302B]/60 backdrop-blur-[2px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsFilterSheetOpen(false);
          }}
        >
          <div
            id="mobile-filters-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Filtros de búsqueda"
            className="w-full max-w-lg max-h-[84vh] bg-[#FAF7F2] rounded-t-3xl shadow-2xl border-t border-[#E4DDD1] flex flex-col overflow-hidden animate-slide-up-sheet"
          >
            {/* Cabecera del Bottom Sheet */}
            <div className="bg-white border-b border-[#E4DDD1] px-4 pt-2.5 pb-3 shrink-0">
              <div className="w-10 h-1 rounded-full bg-[#DDD5C7] mx-auto mb-2.5" />
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <SlidersHorizontal className="w-4 h-4 text-[#C49A5A]" />
                  <h2 className="text-sm font-extrabold text-[#26302B] uppercase tracking-wider">
                    Filtros de Búsqueda
                  </h2>
                  {activeDropdownFilterCount > 0 && (
                    <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#26302B] text-white text-[11px] font-extrabold flex items-center justify-center">
                      {activeDropdownFilterCount}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {hasActiveDropdownFilters && (
                    <button
                      type="button"
                      onClick={clearDropdownFilters}
                      className="text-xs font-bold text-[#B85450] hover:underline px-1.5 py-1 cursor-pointer"
                    >
                      Limpiar
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsFilterSheetOpen(false)}
                    aria-label="Cerrar panel de filtros"
                    className="w-8 h-8 rounded-full bg-[#FAF7F2] border border-[#E4DDD1] text-[#26302B] flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>

            {/* Cuerpo desplazable con controles táctiles */}
            <div className="flex-1 overflow-y-auto p-4 space-y-5">
              {/* 1. TIPO DE MANGA */}
              {filterOptions.mangas.length > 0 && (
                <div ref={mangaSectionRef}>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#7D705F]">
                      Tipo de Manga
                    </span>
                    {selectedManga && (
                      <button
                        type="button"
                        onClick={() => updateFilters("manga", "")}
                        className="text-[11px] font-bold text-[#556B5D] cursor-pointer"
                      >
                        Ver todas
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => updateFilters("manga", "")}
                      className={`min-h-9 px-3.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                        !selectedManga
                          ? "bg-[#26302B] text-white border-[#26302B]"
                          : "bg-white text-[#26302B] border-[#E4DDD1]"
                      }`}
                    >
                      Todas
                    </button>
                    {filterOptions.mangas.map((sl) => {
                      const active = selectedManga.toLowerCase() === sl.name.toLowerCase();
                      return (
                        <button
                          key={sl.id}
                          type="button"
                          onClick={() => updateFilters("manga", active ? "" : sl.name)}
                          className={`min-h-9 px-3.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                            active
                              ? "bg-[#26302B] text-white border-[#26302B]"
                              : "bg-white text-[#26302B] border-[#E4DDD1]"
                          }`}
                        >
                          {sl.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 2. TALLA */}
              {filterOptions.tallas.length > 0 && (
                <div ref={tallaSectionRef}>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#7D705F]">
                      Talla
                    </span>
                    {selectedTalla && (
                      <button
                        type="button"
                        onClick={() => updateFilters("talla", "")}
                        className="text-[11px] font-bold text-[#556B5D] cursor-pointer"
                      >
                        Ver todas
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => updateFilters("talla", "")}
                      className={`min-h-10 px-3.5 rounded-xl text-xs font-extrabold border transition-all cursor-pointer ${
                        !selectedTalla
                          ? "bg-[#556B5D] text-white border-[#556B5D]"
                          : "bg-white text-[#26302B] border-[#E4DDD1]"
                      }`}
                    >
                      Todas
                    </button>
                    {filterOptions.tallas.map((t) => {
                      const active = selectedTalla.toLowerCase() === t.name.toLowerCase();
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => updateFilters("talla", active ? "" : t.name)}
                          className={`min-w-11 min-h-10 px-3 rounded-xl text-xs font-extrabold border transition-all cursor-pointer ${
                            active
                              ? "bg-[#556B5D] text-white border-[#556B5D]"
                              : "bg-white text-[#26302B] border-[#E4DDD1]"
                          }`}
                        >
                          {t.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 3. COLOR */}
              {filterOptions.colores.length > 0 && (
                <div ref={colorSectionRef}>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#7D705F]">
                      Color
                    </span>
                    {selectedColor && (
                      <button
                        type="button"
                        onClick={() => updateFilters("color", "")}
                        className="text-[11px] font-bold text-[#556B5D] cursor-pointer"
                      >
                        Ver todos
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => updateFilters("color", "")}
                      className={`min-h-9 px-3.5 rounded-full text-xs font-bold border transition-all cursor-pointer ${
                        !selectedColor
                          ? "bg-[#556B5D] text-white border-[#556B5D]"
                          : "bg-white text-[#26302B] border-[#E4DDD1]"
                      }`}
                    >
                      Todos
                    </button>
                    {filterOptions.colores.map((c) => {
                      const active = selectedColor.toLowerCase() === c.name.toLowerCase();
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => updateFilters("color", active ? "" : c.name)}
                          className={`min-h-9 px-3 rounded-full text-xs font-bold border inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                            active
                              ? "bg-[#EEF3EE] text-[#26302B] border-[#556B5D] ring-1 ring-[#556B5D]"
                              : "bg-white text-[#26302B] border-[#E4DDD1]"
                          }`}
                        >
                          {c.hexCode && (
                            <span
                              className="w-3 h-3 rounded-full border border-black/15 shrink-0"
                              style={{ backgroundColor: c.hexCode }}
                            />
                          )}
                          <span>{c.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 4. MODELO */}
              {filterOptions.modelos.length > 0 && (
                <div ref={modeloSectionRef}>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#7D705F]">
                      Modelo ({filterOptions.modelos.length})
                    </span>
                    {selectedModelo && (
                      <button
                        type="button"
                        onClick={() => updateFilters("modelo", "")}
                        className="text-[11px] font-bold text-[#556B5D] cursor-pointer"
                      >
                        Ver todos
                      </button>
                    )}
                  </div>

                  {filterOptions.modelos.length > 8 && (
                    <div className="relative mb-2">
                      <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[#8B7D6B] pointer-events-none" />
                      <input
                        type="text"
                        inputMode="search"
                        value={modelSearchQuery}
                        onChange={(e) => setModelSearchQuery(e.target.value)}
                        placeholder="Filtrar lista de modelos..."
                        className="w-full h-9 pl-8 pr-8 text-base placeholder:text-xs font-medium rounded-xl border border-[#E4DDD1] bg-white text-[#26302B] focus:outline-hidden focus:border-[#556B5D]"
                      />
                      {modelSearchQuery && (
                        <button
                          type="button"
                          onClick={() => setModelSearchQuery("")}
                          aria-label="Limpiar búsqueda de modelos"
                          className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#8B7D6B] cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}

                  <div className="max-h-44 overflow-y-auto rounded-2xl border border-[#E4DDD1] bg-white divide-y divide-[#F0EBE1]">
                    <button
                      type="button"
                      onClick={() => updateFilters("modelo", "")}
                      className={`w-full px-3.5 py-2.5 text-left text-xs font-bold flex items-center justify-between cursor-pointer ${
                        !selectedModelo ? "bg-[#EBF0EC] text-[#26302B]" : "text-[#26302B] hover:bg-[#FAF7F2]"
                      }`}
                    >
                      <span>Todos los modelos</span>
                      {!selectedModelo && <Check className="w-4 h-4 text-[#556B5D] shrink-0" />}
                    </button>
                    {filteredModelOptions.map((m) => {
                      const active = selectedModelo.toLowerCase() === m.name.toLowerCase();
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => updateFilters("modelo", active ? "" : m.name)}
                          className={`w-full px-3.5 py-2.5 text-left text-xs font-semibold flex items-center justify-between gap-2 cursor-pointer ${
                            active ? "bg-[#EBF0EC] text-[#26302B] font-bold" : "text-[#26302B] hover:bg-[#FAF7F2]"
                          }`}
                        >
                          <span className="truncate">{m.name}</span>
                          {active && <Check className="w-4 h-4 text-[#556B5D] shrink-0" />}
                        </button>
                      );
                    })}
                    {filteredModelOptions.length === 0 && (
                      <p className="px-3.5 py-3 text-xs text-[#8B7D6B] text-center">
                        Ningún modelo coincide con &ldquo;{modelSearchQuery}&rdquo;
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Pie fijo del Bottom Sheet */}
            <div className="bg-white border-t border-[#E4DDD1] p-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] flex items-center gap-2.5 shrink-0">
              {hasActiveDropdownFilters && (
                <button
                  type="button"
                  onClick={clearDropdownFilters}
                  className="h-11 px-4 rounded-xl border border-[#E4DDD1] bg-[#FAF7F2] text-xs font-bold text-[#B85450] shrink-0 cursor-pointer"
                >
                  Limpiar
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsFilterSheetOpen(false)}
                className="flex-1 h-11 rounded-xl bg-[#556B5D] hover:bg-[#44564A] text-white text-xs font-extrabold shadow-sm transition-colors cursor-pointer"
              >
                Ver {displayedProducts.length} modelo{displayedProducts.length !== 1 ? "s" : ""}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
          FOOTER ELEGANTE Y COMPACTO
      ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */}
      <footer className="mt-12 bg-[#26302B] text-[#E7E3DA]">
        <div className="max-w-7xl mx-auto px-6 py-8 grid grid-cols-1 sm:grid-cols-3 gap-6 text-xs">
          {/* Identidad */}
          <div>
            <div className="flex items-center gap-2.5 mb-2">
              {tenantInfo?.logoUrl ? (
                <img src={tenantInfo.logoUrl} alt={tenantInfo.name} className="w-8 h-8 object-contain rounded-lg" />
              ) : (
                <div className="w-8 h-8 rounded-lg bg-[#323F38] text-[#C49A5A] flex items-center justify-center font-bold text-sm border border-[#C49A5A]/30">
                  {tenantInfo?.name?.slice(0, 1) || "G"}
                </div>
              )}
              <span className="font-extrabold text-sm text-white">
                {tenantInfo?.name || "Guayabera Manager"}
              </span>
            </div>
            <p className="text-[#8FA393] leading-relaxed">
              Confección artesanal yucateca. Prendas finas de calidad premium.
            </p>
          </div>

          {/* Contacto */}
          <div>
            <h4 className="font-bold uppercase tracking-wider mb-2 text-[#C49A5A]">Contacto</h4>
            <div className="space-y-1.5 text-[#8FA393]">
              {tenantInfo?.phone && (
                <p className="flex items-center gap-2">
                  <Phone className="w-3.5 h-3.5 text-[#C49A5A]" /> {tenantInfo.phone}
                </p>
              )}
              {tenantInfo?.address && (
                <p className="flex items-start gap-2">
                  <MapPin className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[#C49A5A]" /> {tenantInfo.address}
                </p>
              )}
            </div>
          </div>

          {/* Calidad y Legales */}
          <div>
            <h4 className="font-bold uppercase tracking-wider mb-2 text-[#C49A5A]">
              Garantía y Privacidad
            </h4>
            <p className="text-[#8FA393] leading-relaxed">
              Bordado artesanal a mano · Talla exacta · Envíos a todo México
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px]">
              <Link
                href={`/catalogo/${encodeURIComponent(slug)}/privacidad`}
                className="text-[#E7E3DA] hover:text-[#C49A5A] underline underline-offset-2 transition-colors"
              >
                Aviso de Privacidad
              </Link>
              <Link
                href={`/catalogo/${encodeURIComponent(slug)}/terminos`}
                className="text-[#E7E3DA] hover:text-[#C49A5A] underline underline-offset-2 transition-colors"
              >
                Términos y Condiciones
              </Link>
              <button
                type="button"
                onClick={openCookieSettings}
                className="text-[#8FA393] hover:text-[#C49A5A] underline underline-offset-2 transition-colors cursor-pointer"
              >
                Configurar cookies
              </button>
              {session && !isStoreStaff && (
                <button
                  type="button"
                  onClick={handleLogout}
                  className="text-[#E7E3DA] hover:text-[#F2B8B5] underline underline-offset-2 transition-colors cursor-pointer inline-flex items-center gap-1"
                >
                  <LogOut className="w-3 h-3" />
                  <span>Cerrar sesión</span>
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="border-t border-[#38463F] text-center text-[11px] text-[#6B7A71] py-3">
          © {new Date().getFullYear()} {tenantInfo?.name || "Guayabera Manager"} · Powered by{" "}
          <span className="text-[#C49A5A] font-semibold">Guayabera Manager</span>
        </div>
      </footer>

      <CookieConsentAndAnalytics
        slug={slug}
        gaMeasurementId={tenantInfo?.gaMeasurementId}
        metaPixelId={tenantInfo?.metaPixelId}
      />

      {/* Modal de Detalle con botón Agregar a la lista */}
      <ProductDetailModal
        isOpen={!!selectedProductForModal}
        onClose={() => setSelectedProductForModal(null)}
        product={selectedProductForModal}
        tenantId={tenantInfo?.id}
        tenantName={tenantInfo?.name}
        tenantWhatsapp={tenantInfo?.whatsapp || tenantInfo?.phone}
        onAddToCart={handleAddToCart}
        colorOptions={filterOptions.colores}
      />

      <LastOrderLink tenantId={tenantInfo?.id} />
      {/* Drawer / Flotante de Carrito de Pedido Múltiple */}
      <PublicCartDrawer
        items={cartItems}
        onUpdateQuantity={handleUpdateCartQuantity}
        onRemoveItem={handleRemoveCartItem}
        onClearCart={handleClearCart}
        tenantId={tenantInfo?.id}
        tenantName={tenantInfo?.name}
        tenantWhatsapp={tenantInfo?.whatsapp || tenantInfo?.phone}
      />
    </div>
  );
}

export default function PublicCatalogPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-[#FAF7F2]">
          <div className="w-8 h-8 border-3 border-[#C49A5A] border-t-transparent rounded-full animate-spin" />
        </div>
      }
    >
      <PublicCatalogContent slug={slug} />
    </Suspense>
  );
}
