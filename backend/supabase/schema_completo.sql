-- ==============================================================================
-- SISTEMA GUAYABERAS — SCHEMA MAESTRO COMPLETO Y ACTUALIZADO (HASTA MIGRACIÓN 038)
-- Ejecutar este archivo completo en el SQL Editor de un nuevo proyecto de Supabase.
-- Instalación exclusiva en una base NUEVA y vacía; NO actualiza bases existentes.
-- Incluye: tablas base, Storage, keepalive (021), rol buyer (022), seguridad RLS
-- blindada (015/034/037), campos de analítica (036) y operaciones atómicas (035/038).
-- No incluye las tablas exclusivas del checkout de Betel/Avaris (023-030).
-- No ejecutar migraciones históricas encima de este archivo consolidado.
-- Ver docs/GUIA_BASE_NUEVA_Y_MIGRACION.md para importar una sola tienda.
-- ==============================================================================

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.tenants') IS NOT NULL THEN
    RAISE EXCEPTION 'Instalación cancelada: ya existe public.tenants. Use una migración incremental para bases existentes.';
  END IF;
END $$;

-- 1. Extensiones necesarias
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ==============================================================================
-- 2. TABLAS BASE MULTI-TENANT
-- ==============================================================================

-- 2.1 Empresas (Tenants)
CREATE TABLE IF NOT EXISTS public.tenants (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name          TEXT NOT NULL,
  slug          TEXT NOT NULL UNIQUE,          -- URL del catalogo: /catalogo/[slug]
  rfc           TEXT,
  phone         TEXT,
  email         TEXT,
  address       TEXT,
  logo_url      TEXT,
  whatsapp      TEXT,
  is_active     BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2.2 Planes de Suscripción
CREATE TABLE IF NOT EXISTS public.tenant_plans (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  plan_type            TEXT NOT NULL DEFAULT 'trial' CHECK (plan_type IN ('trial', 'basic', 'pro', 'enterprise')),
  status               TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'cancelled')),
  trial_ends_at        TIMESTAMPTZ,
  current_period_start TIMESTAMPTZ,
  current_period_end   TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2.3 Configuraciones por Empresa
CREATE TABLE IF NOT EXISTS public.tenant_settings (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            UUID NOT NULL UNIQUE REFERENCES public.tenants(id) ON DELETE CASCADE,
  currency             TEXT NOT NULL DEFAULT 'MXN',
  timezone             TEXT NOT NULL DEFAULT 'America/Merida',
  low_stock_threshold  INTEGER NOT NULL DEFAULT 5,
  allow_negative_stock BOOLEAN NOT NULL DEFAULT false,
  ticket_header        TEXT,
  ticket_footer        TEXT,
  ga_measurement_id    TEXT,
  meta_pixel_id        TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON COLUMN public.tenant_settings.ga_measurement_id IS
  'ID de medición opcional de Google Analytics 4 (ej. G-XXXXXXXXXX) para el catálogo público.';

COMMENT ON COLUMN public.tenant_settings.meta_pixel_id IS
  'ID numérico opcional de Meta Pixel (Facebook/Instagram) para el catálogo público.';

-- ==============================================================================
-- 3. SUCURSALES / UBICACIONES
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.ubicaciones (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  description TEXT,
  phone       TEXT,
  address     TEXT,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ==============================================================================
-- 4. PERFILES DE USUARIO (Vinculados a auth.users)
-- ==============================================================================
CREATE TABLE IF NOT EXISTS public.user_profiles (
  id          UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  tenant_id   UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  location_id UUID REFERENCES public.ubicaciones(id) ON DELETE SET NULL,
  full_name   TEXT NOT NULL,
  role        TEXT NOT NULL DEFAULT 'seller' CHECK (role IN ('admin', 'seller', 'production', 'buyer')),
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ==============================================================================
-- 5. CATÁLOGO BASE: CATEGORÍAS, COLORES, TALLAS, TIPOS DE MANGA
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.categorias (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.colores (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  hex_code    TEXT,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.tallas (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.tipos_manga (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ==============================================================================
-- 6. PRODUCTOS, VARIANTES Y GALERÍAS
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.productos (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  description TEXT,
  category_id UUID REFERENCES public.categorias(id) ON DELETE SET NULL,
  image_url   TEXT,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.imagenes_producto (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  product_id  UUID NOT NULL REFERENCES public.productos(id) ON DELETE CASCADE,
  url         TEXT NOT NULL,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  is_primary  BOOLEAN NOT NULL DEFAULT false,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.variantes_producto (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  product_id     UUID NOT NULL REFERENCES public.productos(id) ON DELETE CASCADE,
  color_id       UUID REFERENCES public.colores(id) ON DELETE SET NULL,
  size_id        UUID REFERENCES public.tallas(id) ON DELETE SET NULL,
  sleeve_type_id UUID REFERENCES public.tipos_manga(id) ON DELETE SET NULL,
  sku            TEXT NOT NULL,
  cost_price     NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  sale_price     NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  min_stock      INTEGER NOT NULL DEFAULT 5,
  is_active      BOOLEAN NOT NULL DEFAULT true,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_variant_sku_per_tenant UNIQUE (tenant_id, sku)
);

CREATE TABLE IF NOT EXISTS public.imagenes_variante (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  variant_id  UUID NOT NULL REFERENCES public.variantes_producto(id) ON DELETE CASCADE,
  url         TEXT NOT NULL,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  is_primary  BOOLEAN NOT NULL DEFAULT false,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ==============================================================================
-- 7. INVENTARIO, STOCK Y MOVIMIENTOS
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.existencias (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  variant_id  UUID NOT NULL REFERENCES public.variantes_producto(id) ON DELETE CASCADE,
  location_id UUID NOT NULL REFERENCES public.ubicaciones(id) ON DELETE CASCADE,
  quantity    INTEGER NOT NULL DEFAULT 0,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uk_existencias_variante_ubicacion UNIQUE (variant_id, location_id)
);

CREATE TABLE IF NOT EXISTS public.movimientos_inventario (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  variant_id      UUID NOT NULL REFERENCES public.variantes_producto(id) ON DELETE CASCADE,
  location_id     UUID NOT NULL REFERENCES public.ubicaciones(id) ON DELETE CASCADE,
  type            TEXT NOT NULL CHECK (type IN ('ENTRADA', 'SALIDA', 'AJUSTE', 'VENTA', 'DEVOLUCION')),
  quantity        INTEGER NOT NULL,
  quantity_before INTEGER NOT NULL DEFAULT 0,
  quantity_after  INTEGER NOT NULL DEFAULT 0,
  reason          TEXT,
  reference_id    UUID,
  user_id         UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Transferencias entre sucursales
CREATE TABLE IF NOT EXISTS public.transferencias (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  folio               TEXT NOT NULL,
  origen_location_id  UUID NOT NULL REFERENCES public.ubicaciones(id) ON DELETE RESTRICT,
  destino_location_id UUID NOT NULL REFERENCES public.ubicaciones(id) ON DELETE RESTRICT,
  status              TEXT NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente', 'en_transito', 'completada', 'cancelada')),
  notes               TEXT,
  created_by          UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  completed_at        TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uk_folio_per_tenant UNIQUE (tenant_id, folio),
  CONSTRAINT chk_different_locations CHECK (origen_location_id <> destino_location_id)
);

CREATE TABLE IF NOT EXISTS public.detalle_transferencias (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  transferencia_id  UUID NOT NULL REFERENCES public.transferencias(id) ON DELETE CASCADE,
  variant_id        UUID NOT NULL REFERENCES public.variantes_producto(id) ON DELETE RESTRICT,
  quantity          INTEGER NOT NULL CHECK (quantity > 0),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ==============================================================================
-- 8. CLIENTES, VENTAS Y PUNTO DE VENTA (POS)
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.clientes (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  full_name        TEXT NOT NULL,
  phone            TEXT,
  email            TEXT,
  type             TEXT NOT NULL DEFAULT 'regular' CHECK (type IN ('regular', 'wholesale')),
  company          TEXT,
  rfc              TEXT,
  address          TEXT,
  discount_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
  notes            TEXT,
  is_active        BOOLEAN NOT NULL DEFAULT true,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ventas (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  ticket_number   TEXT NOT NULL,
  client_id       UUID REFERENCES public.clientes(id) ON DELETE SET NULL,
  seller_id       UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  location_id     UUID REFERENCES public.ubicaciones(id) ON DELETE SET NULL,
  subtotal        NUMERIC(10,2) NOT NULL DEFAULT 0,
  discount_amount NUMERIC(10,2) NOT NULL DEFAULT 0,
  total           NUMERIC(10,2) NOT NULL DEFAULT 0,
  status          TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'cancelled', 'refunded')),
  notes           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_ticket_per_tenant UNIQUE (tenant_id, ticket_number)
);

CREATE TABLE IF NOT EXISTS public.detalle_ventas (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  sale_id      UUID NOT NULL REFERENCES public.ventas(id) ON DELETE CASCADE,
  variant_id   UUID NOT NULL REFERENCES public.variantes_producto(id) ON DELETE RESTRICT,
  quantity     INTEGER NOT NULL CHECK (quantity > 0),
  unit_price   NUMERIC(10,2) NOT NULL,
  discount_pct NUMERIC(5,2) NOT NULL DEFAULT 0,
  subtotal     NUMERIC(10,2) NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.pagos_venta (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  sale_id     UUID NOT NULL REFERENCES public.ventas(id) ON DELETE CASCADE,
  method      TEXT NOT NULL CHECK (method IN ('cash', 'card', 'transfer')),
  amount      NUMERIC(10,2) NOT NULL CHECK (amount > 0),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ==============================================================================
-- 9. COTIZACIONES
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.rangos_mayoreo (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name              TEXT NOT NULL,
  min_quantity      INTEGER NOT NULL CHECK (min_quantity >= 1),
  max_quantity      INTEGER CHECK (max_quantity >= min_quantity),
  discount_percent  NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (discount_percent >= 0 AND discount_percent <= 100),
  is_active         BOOLEAN NOT NULL DEFAULT true,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.cotizaciones (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  quote_number     TEXT NOT NULL,
  client_id        UUID REFERENCES public.clientes(id) ON DELETE SET NULL,
  client_name      TEXT NOT NULL,
  client_phone     TEXT,
  status           TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'sent', 'accepted', 'rejected', 'converted')),
  total_pieces     INTEGER NOT NULL DEFAULT 0,
  subtotal         NUMERIC(10,2) NOT NULL DEFAULT 0,
  discount_amount  NUMERIC(10,2) NOT NULL DEFAULT 0,
  total_amount     NUMERIC(10,2) NOT NULL DEFAULT 0,
  valid_days       INTEGER NOT NULL DEFAULT 15,
  notes            TEXT,
  created_by       UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.detalle_cotizaciones (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  quote_id          UUID NOT NULL REFERENCES public.cotizaciones(id) ON DELETE CASCADE,
  variant_id        UUID NOT NULL REFERENCES public.variantes_producto(id) ON DELETE RESTRICT,
  quantity          INTEGER NOT NULL CHECK (quantity > 0),
  unit_price        NUMERIC(10,2) NOT NULL DEFAULT 0,
  discount_percent  NUMERIC(5,2) NOT NULL DEFAULT 0,
  final_unit_price  NUMERIC(10,2) NOT NULL DEFAULT 0,
  subtotal          NUMERIC(10,2) NOT NULL DEFAULT 0,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ==============================================================================
-- 10. PRODUCCIÓN, TALLER, INSUMOS Y COMPRAS
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.proveedores (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  contact_name  TEXT,
  phone         TEXT,
  email         TEXT,
  type          TEXT NOT NULL DEFAULT 'telas' CHECK (type IN ('taller', 'telas', 'insumos', 'bordado', 'otro')),
  city          TEXT,
  notes         TEXT,
  is_active     BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.insumos (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name           TEXT NOT NULL,
  category       TEXT NOT NULL DEFAULT 'tela' CHECK (category IN ('tela', 'boton', 'hilo', 'etiqueta', 'otro')),
  unit           TEXT NOT NULL DEFAULT 'metros' CHECK (unit IN ('metros', 'piezas', 'rollos', 'gramos')),
  current_stock  NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (current_stock >= 0),
  min_stock      NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (min_stock >= 0),
  cost_per_unit  NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (cost_per_unit >= 0),
  supplier_id    UUID REFERENCES public.proveedores(id) ON DELETE SET NULL,
  is_active      BOOLEAN NOT NULL DEFAULT true,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.recetas_produccion (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  product_id      UUID NOT NULL REFERENCES public.productos(id) ON DELETE CASCADE,
  insumo_id       UUID NOT NULL REFERENCES public.insumos(id) ON DELETE CASCADE,
  quantity_needed NUMERIC(10,2) NOT NULL CHECK (quantity_needed > 0),
  notes           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_product_insumo UNIQUE (product_id, insumo_id)
);

CREATE TABLE IF NOT EXISTS public.etapas_produccion (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  sort_order  INTEGER NOT NULL DEFAULT 1,
  is_final    BOOLEAN NOT NULL DEFAULT false,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ordenes_produccion (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  order_number       TEXT NOT NULL,
  variant_id         UUID NOT NULL REFERENCES public.variantes_producto(id) ON DELETE RESTRICT,
  current_stage_id   UUID REFERENCES public.etapas_produccion(id) ON DELETE SET NULL,
  target_quantity    INTEGER NOT NULL CHECK (target_quantity > 0),
  completed_quantity INTEGER NOT NULL DEFAULT 0 CHECK (completed_quantity >= 0),
  status             TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed', 'cancelled')),
  assigned_to        TEXT,
  target_location_id UUID REFERENCES public.ubicaciones(id) ON DELETE SET NULL,
  notes              TEXT,
  created_by         UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at       TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.compras (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  order_number  TEXT NOT NULL,
  supplier_id   UUID REFERENCES public.proveedores(id) ON DELETE SET NULL,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'received', 'cancelled')),
  total_cost    NUMERIC(10,2) NOT NULL DEFAULT 0,
  notes         TEXT,
  created_by    UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  received_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.detalle_compras (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  purchase_id   UUID NOT NULL REFERENCES public.compras(id) ON DELETE CASCADE,
  variant_id    UUID NOT NULL REFERENCES public.variantes_producto(id) ON DELETE RESTRICT,
  quantity      INTEGER NOT NULL CHECK (quantity > 0),
  unit_cost     NUMERIC(10,2) NOT NULL DEFAULT 0,
  location_id   UUID REFERENCES public.ubicaciones(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ==============================================================================
-- 11. AUDITORÍA Y SUSCRIPCIONES PUSH WEB
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.auditoria (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  entity        TEXT NOT NULL CHECK (entity IN ('PRODUCTO', 'PRECIO', 'INVENTARIO', 'VENTA', 'CLIENTE', 'USUARIO')),
  action        TEXT NOT NULL CHECK (action IN ('CREAR', 'ACTUALIZAR', 'ELIMINAR', 'AJUSTE', 'CANCELAR')),
  record_id     UUID,
  details       TEXT NOT NULL,
  old_data      JSONB,
  new_data      JSONB,
  user_id       UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint    TEXT NOT NULL UNIQUE,
  p256dh      TEXT NOT NULL,
  auth        TEXT NOT NULL,
  user_agent  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ==============================================================================
-- 12. FUNCIONES AUXILIARES DE IDENTIDAD, TRIGGERS Y SECUENCIAS
-- ==============================================================================

-- Función para obtener el tenant_id del usuario logueado
CREATE OR REPLACE FUNCTION public.get_current_tenant_id()
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = ''
AS $$
BEGIN
  RETURN (
    SELECT tenant_id
    FROM public.user_profiles
    WHERE id = auth.uid()
    LIMIT 1
  );
END;
$$;

-- Función para obtener el rol del usuario logueado
CREATE OR REPLACE FUNCTION public.get_current_user_role()
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = ''
AS $$
BEGIN
  RETURN (
    SELECT role
    FROM public.user_profiles
    WHERE id = auth.uid()
    LIMIT 1
  );
END;
$$;

-- Valida que el usuario autenticado esté activo y tenga rol operativo interno
-- (excluye 'buyer' y usuarios inactivos). (Migración 037)
CREATE OR REPLACE FUNCTION public.is_internal_user()
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_profiles
    WHERE id = auth.uid()
      AND is_active = true
      AND role IN ('admin', 'seller', 'production')
  );
$$;

REVOKE ALL ON FUNCTION public.is_internal_user() FROM PUBLIC;
-- Se otorga EXECUTE también a anon porque las políticas RLS de tablas públicas y
-- privadas evalúan esta función (si auth.uid() es NULL devuelve false sin filtrar datos).
GRANT EXECUTE ON FUNCTION public.is_internal_user() TO anon, authenticated, service_role;

-- Función para actualizar updated_at automáticamente
CREATE OR REPLACE FUNCTION public.update_updated_at_column()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- Se conserva por compatibilidad con instalaciones anteriores que la usan en
-- push_subscriptions. Las demás tablas usan la función genérica anterior.
CREATE OR REPLACE FUNCTION public.update_push_subscription_timestamp()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- Secuencias: dos solicitudes simultáneas no reciben el mismo folio.
CREATE SEQUENCE public.ticket_number_seq;
CREATE SEQUENCE public.transfer_folio_seq;

CREATE OR REPLACE FUNCTION public.generate_ticket_number(p_tenant_id UUID)
RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_number TEXT; v_ticket TEXT;
BEGIN
  IF auth.uid() IS NULL OR p_tenant_id IS DISTINCT FROM public.get_current_tenant_id() THEN
    RAISE EXCEPTION 'Negocio no autorizado';
  END IF;
  LOOP
    v_number := nextval('public.ticket_number_seq')::TEXT;
    v_ticket := 'TK-' || to_char(now(), 'YYYYMMDD') || '-' || lpad(v_number, greatest(4, length(v_number)), '0');
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.ventas WHERE tenant_id = p_tenant_id AND ticket_number = v_ticket);
  END LOOP;
  RETURN v_ticket;
END;
$$;
REVOKE ALL ON FUNCTION public.generate_ticket_number(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.generate_ticket_number(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.generate_transfer_folio(p_tenant_id UUID)
RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_date TEXT;
  v_number TEXT;
  v_folio TEXT;
BEGIN
  v_date := TO_CHAR(now(), 'YYYYMMDD');
  IF auth.uid() IS NULL OR p_tenant_id IS DISTINCT FROM public.get_current_tenant_id() THEN
    RAISE EXCEPTION 'Negocio no autorizado';
  END IF;
  LOOP
    v_number := nextval('public.transfer_folio_seq')::TEXT;
    v_folio := 'TRF-' || v_date || '-' || lpad(v_number, greatest(4, length(v_number)), '0');
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.transferencias WHERE tenant_id = p_tenant_id AND folio = v_folio);
  END LOOP;
  RETURN v_folio;
END;
$$;
REVOKE ALL ON FUNCTION public.generate_transfer_folio(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.generate_transfer_folio(UUID) TO authenticated;

-- Trigger automático para descontar/sumar existencias por movimiento de inventario
CREATE OR REPLACE FUNCTION public.update_stock_on_movement()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_current_qty INTEGER := 0;
  v_new_qty INTEGER := 0;
BEGIN
  -- Serializa movimientos del mismo SKU/sucursal, incluso sin existencia previa.
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.variant_id::text || '/' || NEW.location_id::text, 0));
  SELECT quantity INTO v_current_qty
  FROM public.existencias
  WHERE variant_id = NEW.variant_id AND location_id = NEW.location_id;

  IF v_current_qty IS NULL THEN
    v_current_qty := 0;
  END IF;

  IF NEW.type IN ('ENTRADA', 'DEVOLUCION') THEN
    v_new_qty := v_current_qty + NEW.quantity;
  ELSIF NEW.type IN ('SALIDA', 'VENTA') THEN
    v_new_qty := v_current_qty - NEW.quantity;
    IF v_new_qty < 0 THEN
      v_new_qty := 0;
    END IF;
  ELSIF NEW.type = 'AJUSTE' THEN
    v_new_qty := NEW.quantity;
  ELSE
    v_new_qty := v_current_qty + NEW.quantity;
  END IF;

  NEW.quantity_before := v_current_qty;
  NEW.quantity_after := v_new_qty;

  INSERT INTO public.existencias (tenant_id, variant_id, location_id, quantity, updated_at)
  VALUES (NEW.tenant_id, NEW.variant_id, NEW.location_id, v_new_qty, now())
  ON CONFLICT (variant_id, location_id)
  DO UPDATE SET quantity = v_new_qty, updated_at = now();

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_update_stock_on_movement ON public.movimientos_inventario;
CREATE TRIGGER trg_update_stock_on_movement
  BEFORE INSERT ON public.movimientos_inventario
  FOR EACH ROW EXECUTE FUNCTION public.update_stock_on_movement();

-- Función y trigger: Al registrar una nueva empresa (tenant),
-- inicializar automáticamente su sucursal Matriz, categoría, tipos de manga, tallas y colores base.
CREATE OR REPLACE FUNCTION public.initialize_tenant_defaults()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  -- 1. Crear Sucursal Matriz
  INSERT INTO public.ubicaciones (tenant_id, name, description, is_active)
  VALUES (NEW.id, 'Sucursal Matriz', 'Tienda principal y bodega', true)
  ON CONFLICT DO NOTHING;

  -- 2. Crear Categoría inicial
  INSERT INTO public.categorias (tenant_id, name, is_active)
  VALUES (NEW.id, 'Guayaberas', true)
  ON CONFLICT DO NOTHING;

  -- 3. Crear Tipos de Manga estándar
  INSERT INTO public.tipos_manga (tenant_id, name, is_active) VALUES
    (NEW.id, 'Manga Corta', true),
    (NEW.id, 'Manga Larga', true)
  ON CONFLICT DO NOTHING;

  -- 4. Crear Tallas estándar de Guayaberas
  INSERT INTO public.tallas (tenant_id, name, sort_order, is_active) VALUES
    (NEW.id, '36', 1, true),
    (NEW.id, '38', 2, true),
    (NEW.id, '40', 3, true),
    (NEW.id, '42', 4, true),
    (NEW.id, '44', 5, true),
    (NEW.id, '46', 6, true),
    (NEW.id, '48', 7, true),
    (NEW.id, 'CH', 8, true),
    (NEW.id, 'M',  9, true),
    (NEW.id, 'G',  10, true),
    (NEW.id, 'XL', 11, true),
    (NEW.id, 'XXL',12, true)
  ON CONFLICT DO NOTHING;

  -- 5. Crear Colores estándar
  INSERT INTO public.colores (tenant_id, name, hex_code, is_active) VALUES
    (NEW.id, 'Blanco', '#FFFFFF', true),
    (NEW.id, 'Hueso', '#F5F5DC', true),
    (NEW.id, 'Negro', '#1C1C1C', true),
    (NEW.id, 'Azul Cielo', '#87CEEB', true),
    (NEW.id, 'Azul Marino', '#000080', true),
    (NEW.id, 'Beige', '#D4C4A8', true),
    (NEW.id, 'Palo de Rosa', '#DDA0DD', true)
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_initialize_tenant_defaults ON public.tenants;
CREATE TRIGGER trg_initialize_tenant_defaults
  AFTER INSERT ON public.tenants
  FOR EACH ROW EXECUTE FUNCTION public.initialize_tenant_defaults();

-- ==============================================================================
-- 13. FUNCIONES RPC OPERATIVAS Y DE SEGURIDAD (MIGRACIONES 021, 034, 035, 037, 038)
-- ==============================================================================

-- 13.1 Keepalive seguro para proyectos Supabase Free (Migración 021)
CREATE OR REPLACE FUNCTION public.keepalive()
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = pg_catalog
AS $$
  SELECT jsonb_build_object(
    'ok', true,
    'checked_at', now()
  );
$$;

REVOKE ALL ON FUNCTION public.keepalive() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.keepalive() TO anon, authenticated;

-- 13.2 Lectura puntual de una cotización pública por UUID exacto (Migración 034)
CREATE OR REPLACE FUNCTION public.get_public_quote(p_quote_id uuid)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'id', c.id,
    'tenant_id', c.tenant_id,
    'quote_number', c.quote_number,
    'client_id', c.client_id,
    'client_name', c.client_name,
    'client_phone', c.client_phone,
    'status', c.status,
    'total_pieces', c.total_pieces,
    'subtotal', c.subtotal,
    'discount_amount', c.discount_amount,
    'total_amount', c.total_amount,
    'valid_days', c.valid_days,
    'notes', c.notes,
    'created_at', c.created_at,
    'tenants', jsonb_build_object(
      'name', t.name,
      'phone', t.phone,
      'email', t.email,
      'address', t.address,
      'rfc', t.rfc,
      'logo_url', t.logo_url
    ),
    'detalle_cotizaciones', coalesce((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', d.id,
          'variant_id', d.variant_id,
          'quantity', d.quantity,
          'unit_price', d.unit_price,
          'discount_percent', d.discount_percent,
          'final_unit_price', d.final_unit_price,
          'subtotal', d.subtotal,
          'variantes_producto', jsonb_build_object(
            'sku', v.sku,
            'productos', jsonb_build_object('name', p.name),
            'colores', CASE WHEN col.id IS NOT NULL THEN jsonb_build_object('name', col.name) ELSE NULL END,
            'tallas', CASE WHEN tal.id IS NOT NULL THEN jsonb_build_object('name', tal.name) ELSE NULL END,
            'tipos_manga', CASE WHEN tm.id IS NOT NULL THEN jsonb_build_object('name', tm.name) ELSE NULL END
          )
        )
        ORDER BY d.id
      )
      FROM public.detalle_cotizaciones d
      LEFT JOIN public.variantes_producto v ON v.id = d.variant_id
      LEFT JOIN public.productos p ON p.id = v.product_id
      LEFT JOIN public.colores col ON col.id = v.color_id
      LEFT JOIN public.tallas tal ON tal.id = v.size_id
      LEFT JOIN public.tipos_manga tm ON tm.id = v.sleeve_type_id
      WHERE d.quote_id = c.id
    ), '[]'::jsonb)
  )
  FROM public.cotizaciones c
  JOIN public.tenants t ON t.id = c.tenant_id
  WHERE c.id = p_quote_id
    AND t.is_active = true;
$$;

REVOKE ALL ON FUNCTION public.get_public_quote(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_quote(uuid) TO anon, authenticated, service_role;

-- 13.3 Alta atómica de empresa desde /api/auth/register (solo service_role) (Migración 037)
CREATE OR REPLACE FUNCTION public.register_tenant_atomic(
  p_user_id uuid,
  p_company_name text,
  p_slug text,
  p_full_name text,
  p_email text,
  p_phone text DEFAULT NULL,
  p_rfc text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant_id uuid;
BEGIN
  INSERT INTO public.tenants (name, slug, phone, rfc, email, is_active)
  VALUES (p_company_name, p_slug, p_phone, p_rfc, lower(p_email), true)
  RETURNING id INTO v_tenant_id;

  INSERT INTO public.tenant_settings (
    tenant_id, currency, timezone, low_stock_threshold, allow_negative_stock
  )
  VALUES (v_tenant_id, 'MXN', 'America/Merida', 5, false);

  INSERT INTO public.tenant_plans (
    tenant_id, plan_type, status, trial_ends_at
  )
  VALUES (v_tenant_id, 'trial', 'active', now() + interval '30 days');

  INSERT INTO public.user_profiles (
    id, tenant_id, full_name, role, is_active
  )
  VALUES (p_user_id, v_tenant_id, p_full_name, 'admin', true);

  RETURN v_tenant_id;
END;
$$;

REVOKE ALL ON FUNCTION public.register_tenant_atomic(uuid, text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.register_tenant_atomic(uuid, text, text, text, text, text, text) TO service_role;

-- 13.4 POS atómico universal para cualquier tenant activo (Migración 035)
CREATE OR REPLACE FUNCTION public.complete_pos_sale(
  p_seller_id uuid,
  p_items jsonb,
  p_payments jsonb,
  p_client_id uuid DEFAULT NULL,
  p_discount numeric DEFAULT 0,
  p_notes text DEFAULT '',
  p_location_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid;
  v_location uuid;
  v_user_location uuid;
  v_role text;
  v_allow_negative boolean := false;
  v_has_reservations boolean := to_regclass('public.checkout_reservations') IS NOT NULL;
  v_item jsonb;
  v_payment jsonb;
  v_subtotal numeric := 0;
  v_discount numeric;
  v_total numeric;
  v_paid numeric := 0;
  v_stock integer := 0;
  v_reserved integer := 0;
  v_sale uuid;
  v_ticket text;
BEGIN
  SELECT tenant_id, role, location_id
    INTO v_tenant, v_role, v_user_location
    FROM public.user_profiles
   WHERE id = auth.uid() AND is_active;

  IF auth.uid() IS NULL
     OR p_seller_id IS DISTINCT FROM auth.uid()
     OR v_tenant IS NULL
     OR v_role IS NULL
     OR v_role NOT IN ('admin', 'seller') THEN
    RAISE EXCEPTION 'Usuario de ventas no autorizado';
  END IF;

  v_location := coalesce(p_location_id, v_user_location);
  IF v_location IS NULL THEN
    SELECT id INTO v_location
      FROM public.ubicaciones
     WHERE tenant_id = v_tenant AND is_active
     ORDER BY created_at, id
     LIMIT 1;
  END IF;

  IF (v_role = 'seller' AND v_user_location IS NOT NULL AND v_location IS DISTINCT FROM v_user_location)
     OR NOT EXISTS (
       SELECT 1 FROM public.ubicaciones
        WHERE id = v_location AND tenant_id = v_tenant AND is_active
     ) THEN
    RAISE EXCEPTION 'Sucursal no autorizada';
  END IF;

  IF p_client_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.clientes WHERE id = p_client_id AND tenant_id = v_tenant
  ) THEN
    RAISE EXCEPTION 'Cliente no autorizado';
  END IF;

  IF p_discount IS NULL OR p_discount NOT BETWEEN 0 AND 100
     OR jsonb_typeof(p_items) IS DISTINCT FROM 'array'
     OR jsonb_typeof(p_payments) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Datos de venta invalidos';
  END IF;

  IF jsonb_array_length(p_items) = 0 OR jsonb_array_length(p_payments) = 0 THEN
    RAISE EXCEPTION 'Faltan articulos o pagos';
  END IF;

  SELECT coalesce(allow_negative_stock, false) INTO v_allow_negative
    FROM public.tenant_settings
   WHERE tenant_id = v_tenant;

  FOR v_item IN
    SELECT value FROM jsonb_array_elements(p_items) ORDER BY value->>'variantId'
  LOOP
    IF NOT EXISTS (
      SELECT 1
        FROM public.variantes_producto v
        JOIN public.productos p ON p.id = v.product_id
       WHERE v.id = (v_item->>'variantId')::uuid
         AND v.tenant_id = v_tenant
         AND p.tenant_id = v_tenant
         AND v.is_active
         AND p.is_active
    ) THEN
      RAISE EXCEPTION 'Producto no autorizado';
    END IF;

    IF (v_item->>'quantity') IS NULL OR (v_item->>'quantity')::integer <= 0
       OR (v_item->>'unitPrice') IS NULL OR (v_item->>'unitPrice')::numeric < 0
       OR (v_item->>'discountPercent') IS NULL
       OR (v_item->>'discountPercent')::numeric NOT BETWEEN 0 AND 100 THEN
      RAISE EXCEPTION 'Cantidad o precio invalido';
    END IF;

    v_subtotal := v_subtotal
      + (v_item->>'quantity')::integer
      * (v_item->>'unitPrice')::numeric
      * (1 - (v_item->>'discountPercent')::numeric / 100);

    PERFORM pg_advisory_xact_lock(
      hashtextextended((v_item->>'variantId') || '/' || v_location::text, 0)
    );
  END LOOP;

  v_discount := v_subtotal * p_discount / 100;
  v_total := round(v_subtotal - v_discount, 2);
  IF v_total <= 0 THEN
    RAISE EXCEPTION 'El total debe ser mayor que cero';
  END IF;

  FOR v_payment IN SELECT value FROM jsonb_array_elements(p_payments) LOOP
    IF (v_payment->>'method') IS NULL
       OR (v_payment->>'method') NOT IN ('cash', 'card', 'transfer')
       OR (v_payment->>'amount') IS NULL
       OR (v_payment->>'amount')::numeric <= 0 THEN
      RAISE EXCEPTION 'Pago invalido';
    END IF;
    v_paid := v_paid + (v_payment->>'amount')::numeric;
  END LOOP;

  IF round(v_paid, 2) <> v_total THEN
    RAISE EXCEPTION 'Los pagos no coinciden con el total';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_tenant::text, 27));
  v_ticket := public.generate_ticket_number(v_tenant);

  INSERT INTO public.ventas (
    tenant_id, ticket_number, client_id, seller_id, location_id,
    subtotal, discount_amount, total, status, notes
  )
  VALUES (
    v_tenant, v_ticket, p_client_id, p_seller_id, v_location,
    v_subtotal, v_discount, v_total, 'completed', nullif(p_notes, '')
  )
  RETURNING id INTO v_sale;

  FOR v_item IN
    SELECT value FROM jsonb_array_elements(p_items) ORDER BY value->>'variantId'
  LOOP
    IF NOT coalesce(v_allow_negative, false) THEN
      SELECT coalesce(quantity, 0) INTO v_stock
        FROM public.existencias
       WHERE tenant_id = v_tenant
         AND variant_id = (v_item->>'variantId')::uuid
         AND location_id = v_location;

      v_reserved := 0;
      IF v_has_reservations THEN
        EXECUTE 'SELECT coalesce(sum(quantity), 0)::integer FROM public.checkout_reservations WHERE variant_id = $1 AND location_id = $2'
           INTO v_reserved
          USING (v_item->>'variantId')::uuid, v_location;
      END IF;

      IF coalesce(v_stock, 0) - coalesce(v_reserved, 0) < (v_item->>'quantity')::integer THEN
        RAISE EXCEPTION 'Existencia insuficiente';
      END IF;
    END IF;

    INSERT INTO public.detalle_ventas (
      tenant_id, sale_id, variant_id, quantity, unit_price, discount_pct, subtotal
    )
    VALUES (
      v_tenant,
      v_sale,
      (v_item->>'variantId')::uuid,
      (v_item->>'quantity')::integer,
      (v_item->>'unitPrice')::numeric,
      (v_item->>'discountPercent')::numeric,
      round(
        (v_item->>'quantity')::integer
        * (v_item->>'unitPrice')::numeric
        * (1 - (v_item->>'discountPercent')::numeric / 100),
        2
      )
    );

    INSERT INTO public.movimientos_inventario (
      tenant_id, variant_id, location_id, type, quantity, reason, user_id
    )
    VALUES (
      v_tenant,
      (v_item->>'variantId')::uuid,
      v_location,
      'VENTA',
      (v_item->>'quantity')::integer,
      'Venta ' || v_ticket,
      p_seller_id
    );
  END LOOP;

  FOR v_payment IN SELECT value FROM jsonb_array_elements(p_payments) LOOP
    INSERT INTO public.pagos_venta (tenant_id, sale_id, method, amount)
    VALUES (v_tenant, v_sale, v_payment->>'method', (v_payment->>'amount')::numeric);
  END LOOP;

  RETURN jsonb_build_object('saleId', v_sale, 'ticketNumber', v_ticket);
END;
$$;

REVOKE ALL ON FUNCTION public.complete_pos_sale(uuid, jsonb, jsonb, uuid, numeric, text, uuid)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_pos_sale(uuid, jsonb, jsonb, uuid, numeric, text, uuid)
  TO authenticated;

-- 13.5 Traspaso atómico entre sucursales (Migración 035)
CREATE OR REPLACE FUNCTION public.create_atomic_transfer(
  p_user_id uuid,
  p_origen_location_id uuid,
  p_destino_location_id uuid,
  p_items jsonb,
  p_notes text DEFAULT ''
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid;
  v_role text;
  v_has_reservations boolean := to_regclass('public.checkout_reservations') IS NOT NULL;
  v_item jsonb;
  v_stock integer := 0;
  v_reserved integer := 0;
  v_folio text;
  v_transfer_id uuid;
BEGIN
  SELECT tenant_id, role INTO v_tenant, v_role
    FROM public.user_profiles
   WHERE id = auth.uid() AND is_active;

  IF auth.uid() IS NULL
     OR p_user_id IS DISTINCT FROM auth.uid()
     OR v_tenant IS NULL
     OR v_role IS NULL
     OR v_role = 'buyer' THEN
    RAISE EXCEPTION 'Usuario no autorizado para traspasos';
  END IF;

  IF p_origen_location_id IS NULL
     OR p_destino_location_id IS NULL
     OR p_origen_location_id = p_destino_location_id THEN
    RAISE EXCEPTION 'Las sucursales de origen y destino deben ser distintas';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.ubicaciones
     WHERE id = p_origen_location_id AND tenant_id = v_tenant AND is_active
  ) OR NOT EXISTS (
    SELECT 1 FROM public.ubicaciones
     WHERE id = p_destino_location_id AND tenant_id = v_tenant AND is_active
  ) THEN
    RAISE EXCEPTION 'Sucursal no autorizada';
  END IF;

  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'El traspaso debe incluir al menos un articulo';
  END IF;

  FOR v_item IN
    SELECT value FROM jsonb_array_elements(p_items) ORDER BY value->>'variantId'
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM public.variantes_producto
       WHERE id = (v_item->>'variantId')::uuid AND tenant_id = v_tenant AND is_active
    ) THEN
      RAISE EXCEPTION 'Variante no autorizada';
    END IF;
    IF (v_item->>'quantity') IS NULL OR (v_item->>'quantity')::integer <= 0 THEN
      RAISE EXCEPTION 'Cantidad invalida en traspaso';
    END IF;

    PERFORM pg_advisory_xact_lock(
      hashtextextended((v_item->>'variantId') || '/' || p_origen_location_id::text, 0)
    );
    PERFORM pg_advisory_xact_lock(
      hashtextextended((v_item->>'variantId') || '/' || p_destino_location_id::text, 0)
    );
  END LOOP;

  v_folio := public.generate_transfer_folio(v_tenant);

  INSERT INTO public.transferencias (
    tenant_id, folio, origen_location_id, destino_location_id,
    status, notes, created_by, completed_at
  )
  VALUES (
    v_tenant, v_folio, p_origen_location_id, p_destino_location_id,
    'completada', nullif(trim(coalesce(p_notes, '')), ''), p_user_id, now()
  )
  RETURNING id INTO v_transfer_id;

  FOR v_item IN
    SELECT value FROM jsonb_array_elements(p_items) ORDER BY value->>'variantId'
  LOOP
    SELECT coalesce(quantity, 0) INTO v_stock
      FROM public.existencias
     WHERE tenant_id = v_tenant
       AND variant_id = (v_item->>'variantId')::uuid
       AND location_id = p_origen_location_id;

    v_reserved := 0;
    IF v_has_reservations THEN
      EXECUTE 'SELECT coalesce(sum(quantity), 0)::integer FROM public.checkout_reservations WHERE variant_id = $1 AND location_id = $2'
         INTO v_reserved
        USING (v_item->>'variantId')::uuid, p_origen_location_id;
    END IF;

    IF coalesce(v_stock, 0) - coalesce(v_reserved, 0) < (v_item->>'quantity')::integer THEN
      RAISE EXCEPTION 'Existencia insuficiente en sucursal de origen';
    END IF;

    INSERT INTO public.detalle_transferencias (
      tenant_id, transferencia_id, variant_id, quantity
    )
    VALUES (
      v_tenant, v_transfer_id, (v_item->>'variantId')::uuid, (v_item->>'quantity')::integer
    );

    INSERT INTO public.movimientos_inventario (
      tenant_id, variant_id, location_id, type, quantity, reason, user_id
    )
    VALUES (
      v_tenant,
      (v_item->>'variantId')::uuid,
      p_origen_location_id,
      'SALIDA',
      (v_item->>'quantity')::integer,
      'Transferencia ' || v_folio || ' hacia destino',
      p_user_id
    );

    INSERT INTO public.movimientos_inventario (
      tenant_id, variant_id, location_id, type, quantity, reason, user_id
    )
    VALUES (
      v_tenant,
      (v_item->>'variantId')::uuid,
      p_destino_location_id,
      'ENTRADA',
      (v_item->>'quantity')::integer,
      'Transferencia ' || v_folio || ' desde origen',
      p_user_id
    );
  END LOOP;

  RETURN jsonb_build_object('transferId', v_transfer_id, 'folio', v_folio);
END;
$$;

REVOKE ALL ON FUNCTION public.create_atomic_transfer(uuid, uuid, uuid, jsonb, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_atomic_transfer(uuid, uuid, uuid, jsonb, text)
  TO authenticated;

-- 13.6 Cancelación atómica de venta con devolución de stock (Migración 038)
CREATE OR REPLACE FUNCTION public.cancel_sale_atomic(
  p_sale_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid;
  v_role text;
  v_sale record;
  v_detail record;
  v_location uuid;
  v_restored integer := 0;
BEGIN
  SELECT tenant_id, role
    INTO v_tenant, v_role
    FROM public.user_profiles
   WHERE id = auth.uid() AND is_active;

  IF auth.uid() IS NULL OR v_tenant IS NULL OR v_role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Solo un administrador activo puede cancelar ventas';
  END IF;

  SELECT id, tenant_id, ticket_number, location_id, total, status
    INTO v_sale
    FROM public.ventas
   WHERE id = p_sale_id
     AND tenant_id = v_tenant
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Venta no encontrada';
  END IF;

  IF v_sale.status IN ('cancelled', 'refunded') THEN
    RAISE EXCEPTION 'Esta venta ya fue cancelada previamente';
  END IF;

  v_location := v_sale.location_id;
  IF v_location IS NULL THEN
    SELECT id INTO v_location
      FROM public.ubicaciones
     WHERE tenant_id = v_tenant AND is_active
     ORDER BY created_at, id
     LIMIT 1;
  END IF;

  UPDATE public.ventas
     SET status = 'cancelled'
   WHERE id = p_sale_id
     AND tenant_id = v_tenant;

  IF v_location IS NOT NULL THEN
    FOR v_detail IN
      SELECT variant_id, quantity
        FROM public.detalle_ventas
       WHERE sale_id = p_sale_id
         AND tenant_id = v_tenant
       ORDER BY variant_id
    LOOP
      IF coalesce(v_detail.quantity, 0) > 0 THEN
        PERFORM pg_advisory_xact_lock(
          hashtextextended(v_detail.variant_id::text || ':' || v_location::text, 23)
        );

        INSERT INTO public.movimientos_inventario (
          tenant_id, variant_id, location_id, type, quantity, reason, reference_id, user_id
        )
        VALUES (
          v_tenant,
          v_detail.variant_id,
          v_location,
          'DEVOLUCION',
          v_detail.quantity,
          'Devolución por cancelación de venta ' || coalesce(v_sale.ticket_number, p_sale_id::text),
          p_sale_id,
          auth.uid()
        );

        v_restored := v_restored + v_detail.quantity;
      END IF;
    END LOOP;
  END IF;

  INSERT INTO public.auditoria (
    tenant_id, entity, action, record_id, details, new_data, user_id
  )
  VALUES (
    v_tenant,
    'VENTA',
    'CANCELAR',
    p_sale_id,
    'Cancelación de venta ' || coalesce(v_sale.ticket_number, p_sale_id::text)
      || ' con devolución de ' || v_restored || ' pza(s) al inventario',
    jsonb_build_object(
      'saleId', p_sale_id,
      'ticketNumber', v_sale.ticket_number,
      'restoredPieces', v_restored,
      'locationId', v_location
    ),
    auth.uid()
  );

  RETURN jsonb_build_object(
    'saleId', p_sale_id,
    'ticketNumber', v_sale.ticket_number,
    'restoredPieces', v_restored
  );
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_sale_atomic(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_sale_atomic(uuid) TO authenticated, service_role;

-- 13.7 Conversión atómica de cotización a venta (anti doble clic) (Migración 038)
CREATE OR REPLACE FUNCTION public.convert_quote_to_sale_atomic(
  p_quote_id uuid,
  p_location_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid;
  v_role text;
  v_quote record;
  v_items jsonb;
  v_payments jsonb;
  v_sale_res jsonb;
BEGIN
  SELECT tenant_id, role
    INTO v_tenant, v_role
    FROM public.user_profiles
   WHERE id = auth.uid() AND is_active;

  IF auth.uid() IS NULL OR v_tenant IS NULL OR v_role NOT IN ('admin', 'seller') THEN
    RAISE EXCEPTION 'Usuario no autorizado para convertir cotizaciones';
  END IF;

  SELECT id, tenant_id, quote_number, client_id, total_amount, status
    INTO v_quote
    FROM public.cotizaciones
   WHERE id = p_quote_id
     AND tenant_id = v_tenant
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cotización no encontrada';
  END IF;

  IF v_quote.status = 'converted' THEN
    RAISE EXCEPTION 'Esta cotización ya fue convertida a venta previamente';
  END IF;

  IF v_quote.status = 'cancelled' THEN
    RAISE EXCEPTION 'No se puede convertir una cotización cancelada';
  END IF;

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'variantId', d.variant_id,
        'quantity', d.quantity,
        'unitPrice', coalesce(d.final_unit_price, d.unit_price),
        'discountPercent', 0
      )
      ORDER BY d.variant_id
    ),
    '[]'::jsonb
  )
    INTO v_items
    FROM public.detalle_cotizaciones d
   WHERE d.quote_id = p_quote_id
     AND d.tenant_id = v_tenant;

  IF jsonb_array_length(v_items) = 0 THEN
    RAISE EXCEPTION 'La cotización no contiene artículos';
  END IF;

  v_payments := jsonb_build_array(
    jsonb_build_object(
      'method', 'cash',
      'amount', coalesce(v_quote.total_amount, 0)
    )
  );

  v_sale_res := public.complete_pos_sale(
    auth.uid(),
    v_items,
    v_payments,
    v_quote.client_id,
    0,
    'Venta registrada desde Cotización #' || v_quote.quote_number,
    p_location_id
  );

  UPDATE public.cotizaciones
     SET status = 'converted'
   WHERE id = p_quote_id
     AND tenant_id = v_tenant;

  RETURN jsonb_build_object(
    'quoteId', p_quote_id,
    'saleId', v_sale_res->>'saleId',
    'ticketNumber', v_sale_res->>'ticketNumber'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.convert_quote_to_sale_atomic(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.convert_quote_to_sale_atomic(uuid, uuid) TO authenticated, service_role;

-- 13.8 Avance/finalización atómica de orden de producción (anti doble clic) (Migración 038)
CREATE OR REPLACE FUNCTION public.advance_production_order_atomic(
  p_order_id uuid,
  p_next_stage_id uuid,
  p_completed_quantity integer DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid;
  v_role text;
  v_order record;
  v_stage record;
  v_final_qty integer;
  v_location uuid;
BEGIN
  SELECT tenant_id, role
    INTO v_tenant, v_role
    FROM public.user_profiles
   WHERE id = auth.uid() AND is_active;

  IF auth.uid() IS NULL OR v_tenant IS NULL OR v_role NOT IN ('admin', 'production') THEN
    RAISE EXCEPTION 'Usuario no autorizado para gestionar producción';
  END IF;

  SELECT id, tenant_id, order_number, variant_id, target_location_id, target_quantity, status
    INTO v_order
    FROM public.ordenes_produccion
   WHERE id = p_order_id
     AND tenant_id = v_tenant
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Orden de producción no encontrada';
  END IF;

  IF v_order.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Esta orden de producción ya fue finalizada o cancelada';
  END IF;

  SELECT id, is_final
    INTO v_stage
    FROM public.etapas_produccion
   WHERE id = p_next_stage_id
     AND tenant_id = v_tenant;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Etapa de producción no encontrada';
  END IF;

  IF v_stage.is_final THEN
    v_final_qty := coalesce(p_completed_quantity, v_order.target_quantity);
    IF v_final_qty IS NULL OR v_final_qty <= 0 THEN
      RAISE EXCEPTION 'La cantidad terminada debe ser mayor a cero';
    END IF;

    UPDATE public.ordenes_produccion
       SET current_stage_id = p_next_stage_id,
           status = 'completed',
           completed_quantity = v_final_qty,
           completed_at = now()
     WHERE id = p_order_id
       AND tenant_id = v_tenant;

    v_location := v_order.target_location_id;
    IF v_location IS NULL THEN
      SELECT id INTO v_location
        FROM public.ubicaciones
       WHERE tenant_id = v_tenant AND is_active
       ORDER BY created_at, id
       LIMIT 1;
    END IF;

    IF v_location IS NOT NULL THEN
      PERFORM pg_advisory_xact_lock(
        hashtextextended(v_order.variant_id::text || ':' || v_location::text, 23)
      );

      INSERT INTO public.movimientos_inventario (
        tenant_id, variant_id, location_id, type, quantity, reason, reference_id, user_id
      )
      VALUES (
        v_tenant,
        v_order.variant_id,
        v_location,
        'ENTRADA',
        v_final_qty,
        'Entrada por producción terminada ' || v_order.order_number,
        p_order_id,
        auth.uid()
      );

      INSERT INTO public.auditoria (
        tenant_id, entity, action, record_id, details, new_data, user_id
      )
      VALUES (
        v_tenant,
        'INVENTARIO',
        'CREAR',
        p_order_id,
        'Entrada de inventario por producción terminada (+' || v_final_qty || ' pzas · Orden ' || v_order.order_number || ')',
        jsonb_build_object(
          'orderId', p_order_id,
          'orderNumber', v_order.order_number,
          'quantity', v_final_qty,
          'variantId', v_order.variant_id,
          'locationId', v_location
        ),
        auth.uid()
      );
    END IF;

    RETURN jsonb_build_object(
      'orderId', p_order_id,
      'status', 'completed',
      'completedQuantity', v_final_qty,
      'locationId', v_location
    );
  END IF;

  UPDATE public.ordenes_produccion
     SET current_stage_id = p_next_stage_id
   WHERE id = p_order_id
     AND tenant_id = v_tenant;

  RETURN jsonb_build_object(
    'orderId', p_order_id,
    'status', v_order.status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.advance_production_order_atomic(uuid, uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.advance_production_order_atomic(uuid, uuid, integer) TO authenticated, service_role;

-- ==============================================================================
-- 14. STORAGE BUCKET: product-images (Lectura pública, escritura interna)
-- ==============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'product-images',
  'product-images',
  true,
  5242880, -- 5 MB máximo por imagen
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
ON CONFLICT (id) DO UPDATE SET public = true;

DROP POLICY IF EXISTS "Public Access product-images" ON storage.objects;
CREATE POLICY "Public Access product-images" ON storage.objects
  FOR SELECT USING (bucket_id = 'product-images');

DROP POLICY IF EXISTS "Allow Uploads product-images" ON storage.objects;
CREATE POLICY "Allow Uploads product-images" ON storage.objects
  FOR INSERT WITH CHECK (bucket_id = 'product-images' AND public.is_internal_user());

DROP POLICY IF EXISTS "Allow Updates product-images" ON storage.objects;
CREATE POLICY "Allow Updates product-images" ON storage.objects
  FOR UPDATE USING (bucket_id = 'product-images' AND public.is_internal_user());

DROP POLICY IF EXISTS "Allow Deletes product-images" ON storage.objects;
CREATE POLICY "Allow Deletes product-images" ON storage.objects
  FOR DELETE USING (bucket_id = 'product-images' AND public.is_internal_user());

-- ==============================================================================
-- 15. POLÍTICAS DE SEGURIDAD RLS (BLINDADAS — MIGRACIONES 015, 034, 037)
-- ==============================================================================

ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ubicaciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categorias ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.colores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tallas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tipos_manga ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.productos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imagenes_producto ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.variantes_producto ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.imagenes_variante ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.existencias ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.movimientos_inventario ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transferencias ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.detalle_transferencias ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clientes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ventas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.detalle_ventas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pagos_venta ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rangos_mayoreo ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cotizaciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.detalle_cotizaciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.proveedores ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.insumos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recetas_produccion ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.etapas_produccion ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ordenes_produccion ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.compras ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.detalle_compras ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auditoria ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

-- 15.1 Empresas, planes y configuración (sin políticas abiertas)
CREATE POLICY "tenant_select_own" ON public.tenants
  FOR SELECT USING (
    id = public.get_current_tenant_id() OR (auth.uid() IS NULL AND is_active = true)
  );

CREATE POLICY "tenant_update_own_admin" ON public.tenants
  FOR UPDATE USING (
    id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() = 'admin'
  )
  WITH CHECK (
    id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() = 'admin'
  );

CREATE POLICY "tenant_plans_select_own" ON public.tenant_plans
  FOR SELECT USING (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
  );

CREATE POLICY "tenant_settings_select_own" ON public.tenant_settings
  FOR SELECT USING (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
  );

CREATE POLICY "tenant_settings_update_admin" ON public.tenant_settings
  FOR ALL USING (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() = 'admin'
  )
  WITH CHECK (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() = 'admin'
  );

-- 15.2 Perfiles de usuario (sin auto-escalamiento de rol ni cambio de tenant)
CREATE POLICY "user_profiles_select_same_tenant" ON public.user_profiles
  FOR SELECT USING (tenant_id = public.get_current_tenant_id() OR id = auth.uid());

CREATE POLICY "user_profiles_insert_admin_same_tenant" ON public.user_profiles
  FOR INSERT WITH CHECK (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() = 'admin'
  );

CREATE POLICY "user_profiles_manage_admin" ON public.user_profiles
  FOR ALL USING (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() = 'admin'
  )
  WITH CHECK (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() = 'admin'
  );

CREATE POLICY "user_profiles_update_self" ON public.user_profiles
  FOR UPDATE USING (id = auth.uid())
  WITH CHECK (
    id = auth.uid()
    AND tenant_id = public.get_current_tenant_id()
    AND role = public.get_current_user_role()
  );

-- 15.3 Catálogo público (lectura pública; escritura solo personal interno del tenant)
CREATE POLICY "categorias_public" ON public.categorias FOR SELECT USING (true);
CREATE POLICY "categorias_internal_own" ON public.categorias
  FOR ALL USING (tenant_id = public.get_current_tenant_id() AND public.is_internal_user())
  WITH CHECK (tenant_id = public.get_current_tenant_id() AND public.is_internal_user());

CREATE POLICY "colores_public" ON public.colores FOR SELECT USING (true);
CREATE POLICY "colores_internal_own" ON public.colores
  FOR ALL USING (tenant_id = public.get_current_tenant_id() AND public.is_internal_user())
  WITH CHECK (tenant_id = public.get_current_tenant_id() AND public.is_internal_user());

CREATE POLICY "tallas_public" ON public.tallas FOR SELECT USING (true);
CREATE POLICY "tallas_internal_own" ON public.tallas
  FOR ALL USING (tenant_id = public.get_current_tenant_id() AND public.is_internal_user())
  WITH CHECK (tenant_id = public.get_current_tenant_id() AND public.is_internal_user());

CREATE POLICY "tipos_manga_public" ON public.tipos_manga FOR SELECT USING (true);
CREATE POLICY "tipos_manga_internal_own" ON public.tipos_manga
  FOR ALL USING (tenant_id = public.get_current_tenant_id() AND public.is_internal_user())
  WITH CHECK (tenant_id = public.get_current_tenant_id() AND public.is_internal_user());

CREATE POLICY "productos_public" ON public.productos FOR SELECT USING (true);
CREATE POLICY "productos_internal_own" ON public.productos
  FOR ALL USING (tenant_id = public.get_current_tenant_id() AND public.is_internal_user())
  WITH CHECK (tenant_id = public.get_current_tenant_id() AND public.is_internal_user());

CREATE POLICY "imagenes_producto_public" ON public.imagenes_producto FOR SELECT USING (true);
CREATE POLICY "imagenes_producto_internal_own" ON public.imagenes_producto
  FOR ALL USING (tenant_id = public.get_current_tenant_id() AND public.is_internal_user())
  WITH CHECK (tenant_id = public.get_current_tenant_id() AND public.is_internal_user());

CREATE POLICY "variantes_public" ON public.variantes_producto FOR SELECT USING (true);
CREATE POLICY "variantes_internal_own" ON public.variantes_producto
  FOR ALL USING (tenant_id = public.get_current_tenant_id() AND public.is_internal_user())
  WITH CHECK (tenant_id = public.get_current_tenant_id() AND public.is_internal_user());

CREATE POLICY "imagenes_variante_public" ON public.imagenes_variante FOR SELECT USING (true);
CREATE POLICY "imagenes_variante_internal_own" ON public.imagenes_variante
  FOR ALL USING (
    public.is_internal_user()
    AND EXISTS (
      SELECT 1 FROM public.variantes_producto v
      WHERE v.id = imagenes_variante.variant_id
        AND v.tenant_id = public.get_current_tenant_id()
    )
  )
  WITH CHECK (
    public.is_internal_user()
    AND EXISTS (
      SELECT 1 FROM public.variantes_producto v
      WHERE v.id = imagenes_variante.variant_id
        AND v.tenant_id = public.get_current_tenant_id()
    )
  );

CREATE POLICY "existencias_public" ON public.existencias FOR SELECT USING (true);
CREATE POLICY "existencias_internal_own" ON public.existencias
  FOR ALL USING (tenant_id = public.get_current_tenant_id() AND public.is_internal_user())
  WITH CHECK (tenant_id = public.get_current_tenant_id() AND public.is_internal_user());

CREATE POLICY "rangos_mayoreo_select" ON public.rangos_mayoreo FOR SELECT USING (true);
CREATE POLICY "rangos_mayoreo_internal_own" ON public.rangos_mayoreo
  FOR ALL USING (tenant_id = public.get_current_tenant_id() AND public.is_internal_user())
  WITH CHECK (tenant_id = public.get_current_tenant_id() AND public.is_internal_user());

-- 15.4 Tablas operativas internas (excluyen rol 'buyer' y usuarios inactivos)
CREATE POLICY "ubicaciones_internal_own" ON public.ubicaciones
  FOR ALL USING (tenant_id = public.get_current_tenant_id() AND public.is_internal_user())
  WITH CHECK (tenant_id = public.get_current_tenant_id() AND public.is_internal_user());

CREATE POLICY "movimientos_internal_own" ON public.movimientos_inventario
  FOR ALL USING (tenant_id = public.get_current_tenant_id() AND public.is_internal_user())
  WITH CHECK (tenant_id = public.get_current_tenant_id() AND public.is_internal_user());

CREATE POLICY "transferencias_internal_own" ON public.transferencias
  FOR ALL USING (tenant_id = public.get_current_tenant_id() AND public.is_internal_user())
  WITH CHECK (tenant_id = public.get_current_tenant_id() AND public.is_internal_user());

CREATE POLICY "detalle_transferencias_internal_own" ON public.detalle_transferencias
  FOR ALL USING (tenant_id = public.get_current_tenant_id() AND public.is_internal_user())
  WITH CHECK (tenant_id = public.get_current_tenant_id() AND public.is_internal_user());

CREATE POLICY "clientes_internal_own" ON public.clientes
  FOR ALL USING (tenant_id = public.get_current_tenant_id() AND public.is_internal_user())
  WITH CHECK (tenant_id = public.get_current_tenant_id() AND public.is_internal_user());

CREATE POLICY "ventas_internal_own" ON public.ventas
  FOR ALL USING (tenant_id = public.get_current_tenant_id() AND public.is_internal_user())
  WITH CHECK (tenant_id = public.get_current_tenant_id() AND public.is_internal_user());

CREATE POLICY "detalle_ventas_internal_own" ON public.detalle_ventas
  FOR ALL USING (tenant_id = public.get_current_tenant_id() AND public.is_internal_user())
  WITH CHECK (tenant_id = public.get_current_tenant_id() AND public.is_internal_user());

CREATE POLICY "pagos_venta_internal_own" ON public.pagos_venta
  FOR ALL USING (tenant_id = public.get_current_tenant_id() AND public.is_internal_user())
  WITH CHECK (tenant_id = public.get_current_tenant_id() AND public.is_internal_user());

-- Cotizaciones: cerradas para lectura masiva anónima (lectura puntual vía get_public_quote)
CREATE POLICY "cotizaciones_internal_own" ON public.cotizaciones
  FOR ALL USING (tenant_id = public.get_current_tenant_id() AND public.is_internal_user())
  WITH CHECK (tenant_id = public.get_current_tenant_id() AND public.is_internal_user());

CREATE POLICY "detalle_cotizaciones_internal_own" ON public.detalle_cotizaciones
  FOR ALL USING (tenant_id = public.get_current_tenant_id() AND public.is_internal_user())
  WITH CHECK (tenant_id = public.get_current_tenant_id() AND public.is_internal_user());

CREATE POLICY "auditoria_internal_own" ON public.auditoria
  FOR ALL USING (tenant_id = public.get_current_tenant_id() AND public.is_internal_user())
  WITH CHECK (tenant_id = public.get_current_tenant_id() AND public.is_internal_user());

CREATE POLICY "push_subscriptions_internal_own" ON public.push_subscriptions
  FOR ALL USING (tenant_id = public.get_current_tenant_id() AND public.is_internal_user())
  WITH CHECK (tenant_id = public.get_current_tenant_id() AND public.is_internal_user());

-- 15.5 RBAC de taller, insumos y compras (Migración 037)
CREATE POLICY "etapas_manage_prod" ON public.etapas_produccion
  FOR ALL USING (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() IN ('admin', 'production')
  )
  WITH CHECK (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() IN ('admin', 'production')
  );

CREATE POLICY "ordenes_manage_prod" ON public.ordenes_produccion
  FOR ALL USING (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() IN ('admin', 'production')
  )
  WITH CHECK (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() IN ('admin', 'production')
  );

CREATE POLICY "insumos_manage_prod" ON public.insumos
  FOR ALL USING (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() IN ('admin', 'production')
  )
  WITH CHECK (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() IN ('admin', 'production')
  );

CREATE POLICY "recetas_manage_prod" ON public.recetas_produccion
  FOR ALL USING (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() IN ('admin', 'production')
  )
  WITH CHECK (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() IN ('admin', 'production')
  );

CREATE POLICY "proveedores_manage_prod" ON public.proveedores
  FOR ALL USING (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() IN ('admin', 'production')
  )
  WITH CHECK (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() IN ('admin', 'production')
  );

CREATE POLICY "compras_manage_admin" ON public.compras
  FOR ALL USING (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() = 'admin'
  )
  WITH CHECK (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() = 'admin'
  );

CREATE POLICY "detalle_compras_manage_admin" ON public.detalle_compras
  FOR ALL USING (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() = 'admin'
  )
  WITH CHECK (
    tenant_id = public.get_current_tenant_id()
    AND public.is_internal_user()
    AND public.get_current_user_role() = 'admin'
  );

-- ==============================================================================
-- 16. ÍNDICES Y TRIGGERS DE ACTUALIZACIÓN
-- ==============================================================================

CREATE INDEX IF NOT EXISTS idx_tenants_slug ON public.tenants(slug);
CREATE INDEX IF NOT EXISTS idx_user_profiles_location ON public.user_profiles(location_id);
CREATE INDEX IF NOT EXISTS idx_productos_tenant ON public.productos(tenant_id);
CREATE INDEX IF NOT EXISTS idx_productos_category ON public.productos(category_id);
CREATE INDEX IF NOT EXISTS idx_variantes_tenant ON public.variantes_producto(tenant_id);
CREATE INDEX IF NOT EXISTS idx_variantes_product ON public.variantes_producto(product_id);
CREATE INDEX IF NOT EXISTS idx_variantes_sku ON public.variantes_producto(tenant_id, sku);
CREATE INDEX IF NOT EXISTS idx_existencias_tenant ON public.existencias(tenant_id);
CREATE INDEX IF NOT EXISTS idx_existencias_variant ON public.existencias(variant_id);
CREATE INDEX IF NOT EXISTS idx_existencias_location ON public.existencias(location_id);
CREATE INDEX IF NOT EXISTS idx_ventas_tenant ON public.ventas(tenant_id);
CREATE INDEX IF NOT EXISTS idx_ventas_created ON public.ventas(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_detalle_ventas_sale ON public.detalle_ventas(sale_id);
CREATE INDEX IF NOT EXISTS idx_cotizaciones_tenant ON public.cotizaciones(tenant_id);
CREATE INDEX IF NOT EXISTS idx_cotizaciones_status ON public.cotizaciones(status);
CREATE INDEX IF NOT EXISTS idx_movimientos_created ON public.movimientos_inventario(created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pagos_sale ON public.pagos_venta(sale_id);
CREATE INDEX IF NOT EXISTS idx_pagos_tenant ON public.pagos_venta(tenant_id);
CREATE INDEX IF NOT EXISTS idx_rangos_tenant ON public.rangos_mayoreo(tenant_id);
CREATE INDEX IF NOT EXISTS idx_detalle_cotizaciones_quote ON public.detalle_cotizaciones(quote_id);
CREATE INDEX IF NOT EXISTS idx_compras_tenant ON public.compras(tenant_id);
CREATE INDEX IF NOT EXISTS idx_ordenes_tenant ON public.ordenes_produccion(tenant_id);
CREATE INDEX IF NOT EXISTS idx_auditoria_tenant ON public.auditoria(tenant_id);

CREATE TRIGGER trigger_tenants_updated_at
  BEFORE UPDATE ON public.tenants
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER trigger_tenant_plans_updated_at
  BEFORE UPDATE ON public.tenant_plans
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER trigger_tenant_settings_updated_at
  BEFORE UPDATE ON public.tenant_settings
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER trigger_user_profiles_updated_at
  BEFORE UPDATE ON public.user_profiles
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER trigger_productos_updated_at
  BEFORE UPDATE ON public.productos
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER trigger_variantes_updated_at
  BEFORE UPDATE ON public.variantes_producto
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER trg_push_subscriptions_updated_at
  BEFORE UPDATE ON public.push_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.update_push_subscription_timestamp();

-- Permisos SQL explícitos; RLS sigue controlando el acceso a cada fila.
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';

-- ==============================================================================
-- FIN DEL SCHEMA MAESTRO
-- ==============================================================================

COMMIT;
