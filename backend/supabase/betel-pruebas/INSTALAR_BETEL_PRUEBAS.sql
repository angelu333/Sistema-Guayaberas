-- Betel Pruebas · Instalador incremental para la base ACTUAL de Betel
-- Revisar betel_checkout_preflight.sql y disponer de respaldo antes de instalar.
-- Instalacion incremental. Crear una tienda ficticia en la base existente.
BEGIN;

CREATE TABLE public.checkout_test_installation (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  tenant_id uuid NOT NULL UNIQUE REFERENCES public.tenants(id)
    CHECK (tenant_id = '11111111-1111-4111-8111-11111111be7e'::uuid),
  location_id uuid NOT NULL REFERENCES public.ubicaciones(id),
  shipping_cents integer NOT NULL DEFAULT 15000 CHECK (shipping_cents >= 0),
  postal_codes text[] NOT NULL DEFAULT ARRAY['97000'],
  accepting_orders boolean NOT NULL DEFAULT true
);
CREATE TABLE public.checkout_orders (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  location_id uuid NOT NULL REFERENCES public.ubicaciones(id),
  request_hash text NOT NULL,
  buyer jsonb NOT NULL,
  items jsonb NOT NULL,
  subtotal_cents integer NOT NULL CHECK (subtotal_cents > 0),
  shipping_cents integer NOT NULL CHECK (shipping_cents >= 0),
  total_cents integer NOT NULL CHECK (total_cents = subtotal_cents + shipping_cents),
  provider_id text UNIQUE,
  checkout_url text,
  provider_updated_at timestamptz,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN
    ('pending','paid','rejected','cancelled','refunded','partially_refunded','review')),
  fulfillment text NOT NULL DEFAULT 'preparing' CHECK (fulfillment IN ('preparing','shipped','delivered')),
  tracking text NOT NULL DEFAULT '',
  sale_id uuid UNIQUE REFERENCES public.ventas(id),
  reserved boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  checked_at timestamptz NOT NULL DEFAULT now(),
  webhook_verified boolean NOT NULL DEFAULT false
);
CREATE INDEX checkout_orders_tenant_date ON public.checkout_orders(tenant_id, created_at DESC);
CREATE TABLE public.checkout_reservations (
  order_id uuid NOT NULL REFERENCES public.checkout_orders(id) ON DELETE CASCADE,
  variant_id uuid NOT NULL REFERENCES public.variantes_producto(id),
  location_id uuid NOT NULL REFERENCES public.ubicaciones(id),
  quantity integer NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (order_id, variant_id)
);
CREATE TABLE public.checkout_rate_limits (
  key text NOT NULL,
  window_start timestamptz NOT NULL,
  count integer NOT NULL DEFAULT 1,
  PRIMARY KEY (key, window_start)
);
ALTER TABLE public.ventas ADD COLUMN IF NOT EXISTS shipping_amount numeric(10,2) NOT NULL DEFAULT 0;

-- All PII and order mutations go through server routes with explicit authorization.
ALTER TABLE public.checkout_test_installation ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.checkout_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.checkout_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.checkout_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.checkout_test_installation, public.checkout_orders,
  public.checkout_reservations, public.checkout_rate_limits FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.checkout_test_installation, public.checkout_orders,
  public.checkout_reservations, public.checkout_rate_limits TO service_role;

CREATE FUNCTION public.checkout_rate_limit(p_key text, p_limit integer) RETURNS boolean
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_count integer;
BEGIN
  DELETE FROM public.checkout_rate_limits WHERE window_start < now() - interval '1 hour';
  INSERT INTO public.checkout_rate_limits(key, window_start)
  VALUES (p_key, date_trunc('minute', now()))
  ON CONFLICT (key, window_start) DO UPDATE SET count = public.checkout_rate_limits.count + 1
  RETURNING count INTO v_count;
  RETURN v_count <= p_limit;
END $$;

CREATE FUNCTION public.checkout_reserve(
  p_id uuid, p_request_hash text, p_items jsonb, p_buyer jsonb, p_expected_total_cents integer
) RETURNS public.checkout_orders LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_config public.checkout_test_installation;
  v_order public.checkout_orders;
  v_item record;
  v_variant record;
  v_stock integer;
  v_reserved integer;
  v_subtotal integer := 0;
  v_items jsonb := '[]'::jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_id::text, 12));
  SELECT * INTO v_order FROM public.checkout_orders WHERE id = p_id;
  IF FOUND THEN
    IF v_order.request_hash <> p_request_hash THEN RAISE EXCEPTION 'Pedido diferente'; END IF;
    RETURN v_order;
  END IF;
  SELECT * INTO STRICT v_config FROM public.checkout_test_installation WHERE id FOR SHARE;
  IF NOT v_config.accepting_orders OR
    NOT (p_buyer->>'postalCode' = ANY(v_config.postal_codes)) THEN
    RAISE EXCEPTION 'Envio no disponible';
  END IF;
  IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 30 THEN RAISE EXCEPTION 'Carrito invalido'; END IF;
  FOR v_item IN SELECT (x->>'variantId')::uuid AS variant_id,
      sum((x->>'quantity')::integer)::integer AS qty
      FROM jsonb_array_elements(p_items) x GROUP BY 1 ORDER BY 1
  LOOP
    IF v_item.qty NOT BETWEEN 1 AND 20 THEN RAISE EXCEPTION 'Cantidad invalida'; END IF;
    SELECT v.sale_price, p.name, v.sku INTO STRICT v_variant
      FROM public.variantes_producto v JOIN public.productos p ON p.id = v.product_id
      WHERE v.id = v_item.variant_id AND v.tenant_id = v_config.tenant_id
        AND p.tenant_id = v_config.tenant_id AND v.is_active AND p.is_active FOR SHARE OF v,p;
    IF v_variant.sale_price <= 0 THEN RAISE EXCEPTION 'Precio invalido'; END IF;
    -- Same lock as inventory movements, including POS and transfers.
    PERFORM pg_advisory_xact_lock(hashtextextended(v_item.variant_id::text || '/' || v_config.location_id::text, 0));
    SELECT quantity INTO v_stock FROM public.existencias
      WHERE variant_id = v_item.variant_id AND location_id = v_config.location_id FOR UPDATE;
    SELECT coalesce(sum(quantity),0)::integer INTO v_reserved FROM public.checkout_reservations
      WHERE variant_id = v_item.variant_id AND location_id = v_config.location_id;
    IF coalesce(v_stock,0) - v_reserved < v_item.qty THEN RAISE EXCEPTION 'Existencia insuficiente'; END IF;
    v_subtotal := v_subtotal + round(v_variant.sale_price * 100)::integer * v_item.qty;
    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'variantId',v_item.variant_id,'title',v_variant.name || ' · ' || v_variant.sku,
      'unitCents',round(v_variant.sale_price*100)::integer,'quantity',v_item.qty));
  END LOOP;
  IF v_subtotal > 10000000 THEN RAISE EXCEPTION 'Total demasiado alto'; END IF;
  IF v_subtotal+v_config.shipping_cents IS DISTINCT FROM p_expected_total_cents THEN
    RAISE EXCEPTION 'El precio o el envio cambiaron. Revisar el total antes de continuar';
  END IF;
  INSERT INTO public.checkout_orders(id,tenant_id,location_id,request_hash,buyer,items,
    subtotal_cents,shipping_cents,total_cents)
    VALUES(p_id,v_config.tenant_id,v_config.location_id,p_request_hash,p_buyer,v_items,
      v_subtotal,v_config.shipping_cents,v_subtotal+v_config.shipping_cents)
    RETURNING * INTO v_order;
  INSERT INTO public.checkout_reservations(order_id,variant_id,location_id,quantity)
    SELECT p_id,(x->>'variantId')::uuid,v_config.location_id,(x->>'quantity')::integer
    FROM jsonb_array_elements(v_items) x;
  RETURN v_order;
END $$;

-- Block every stock writer from consuming reserved pieces. Available stock
-- remains visible separately in the checkout; physical stock is untouched.
CREATE FUNCTION public.checkout_guard_stock() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_reserved integer;
BEGIN
  IF TG_OP='UPDATE' AND (NEW.variant_id,NEW.location_id,NEW.tenant_id)
      IS DISTINCT FROM (OLD.variant_id,OLD.location_id,OLD.tenant_id) THEN
    RAISE EXCEPTION 'Una existencia no puede cambiar de producto, sucursal o empresa';
  END IF;
  IF TG_OP='DELETE' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(OLD.variant_id::text || '/' || OLD.location_id::text, 0));
    IF EXISTS(SELECT 1 FROM public.checkout_reservations
      WHERE variant_id=OLD.variant_id AND location_id=OLD.location_id) THEN
      RAISE EXCEPTION 'No se puede eliminar existencia reservada';
    END IF;
    RETURN OLD;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.variant_id::text || '/' || NEW.location_id::text, 0));
  SELECT coalesce(sum(quantity),0)::integer INTO v_reserved FROM public.checkout_reservations
    WHERE variant_id = NEW.variant_id AND location_id = NEW.location_id;
  IF NEW.quantity < v_reserved THEN RAISE EXCEPTION 'Hay piezas reservadas para un pedido en linea'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER checkout_stock_reservations BEFORE INSERT OR UPDATE OR DELETE ON public.existencias
FOR EACH ROW EXECUTE FUNCTION public.checkout_guard_stock();

-- Serialize movements before reading physical stock, also on legacy databases.
CREATE OR REPLACE FUNCTION public.update_stock_on_movement() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_current integer; v_next integer;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.variantes_producto WHERE id=NEW.variant_id AND tenant_id=NEW.tenant_id)
    OR NOT EXISTS(SELECT 1 FROM public.ubicaciones WHERE id=NEW.location_id AND tenant_id=NEW.tenant_id) THEN
    RAISE EXCEPTION 'El producto y la sucursal deben pertenecer a la empresa';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.variant_id::text || '/' || NEW.location_id::text,0));
  SELECT quantity INTO v_current FROM public.existencias
    WHERE variant_id=NEW.variant_id AND location_id=NEW.location_id;
  v_current := coalesce(v_current,0);
  IF NEW.type IN ('ENTRADA','DEVOLUCION') THEN
    v_next := v_current + NEW.quantity;
  ELSIF NEW.type IN ('SALIDA','VENTA') THEN
    v_next := v_current - NEW.quantity;
    IF v_next < 0 AND NEW.tenant_id='11111111-1111-4111-8111-11111111be7e'::uuid THEN
      RAISE EXCEPTION 'Existencia insuficiente';
    END IF;
    v_next := greatest(0,v_next);
  ELSIF NEW.type='AJUSTE' THEN
    v_next := NEW.quantity;
  ELSE
    v_next := v_current + NEW.quantity;
  END IF;
  NEW.quantity_before := v_current;
  NEW.quantity_after := v_next;
  INSERT INTO public.existencias(tenant_id,variant_id,location_id,quantity,updated_at)
    VALUES(NEW.tenant_id,NEW.variant_id,NEW.location_id,v_next,now())
    ON CONFLICT(variant_id,location_id) DO UPDATE SET quantity=excluded.quantity,updated_at=now();
  RETURN NEW;
END $$;

CREATE FUNCTION public.checkout_apply_payment(
  p_id uuid, p_provider_id text, p_status text, p_updated_at timestamptz, p_webhook boolean
) RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_order public.checkout_orders; v_item jsonb; v_sale uuid;
BEGIN
  SELECT * INTO STRICT v_order FROM public.checkout_orders WHERE id = p_id FOR UPDATE;
  IF v_order.provider_id IS DISTINCT FROM p_provider_id THEN RAISE EXCEPTION 'Cobro diferente'; END IF;
  IF v_order.provider_updated_at IS NOT NULL AND p_updated_at < v_order.provider_updated_at THEN RETURN; END IF;
  IF v_order.status='refunded' AND p_status<>'refunded' THEN RETURN; END IF;
  IF v_order.status='partially_refunded' AND p_status IN ('paid','pending','rejected','cancelled') THEN RETURN; END IF;
  IF p_status NOT IN ('pending','paid','rejected','cancelled','refunded','partially_refunded','review') THEN
    RAISE EXCEPTION 'Estado desconocido';
  END IF;
  IF v_order.sale_id IS NOT NULL AND p_status IN ('pending','rejected','cancelled') THEN RETURN; END IF;
  -- Stock locks are acquired in the same variant order used during reservation.
  FOR v_item IN SELECT value FROM jsonb_array_elements(v_order.items) ORDER BY value->>'variantId' LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended((v_item->>'variantId') || '/' || v_order.location_id::text, 0));
  END LOOP;
  IF p_status='partially_refunded' AND v_order.sale_id IS NULL THEN
    UPDATE public.checkout_orders SET status='review',checked_at=now() WHERE id=p_id;
    RETURN;
  END IF;
  IF p_status = 'paid' AND v_order.sale_id IS NULL THEN
    IF NOT v_order.reserved THEN
      UPDATE public.checkout_orders SET status='review',checked_at=now() WHERE id=p_id;
      RETURN;
    END IF;
    DELETE FROM public.checkout_reservations WHERE order_id=p_id;
    INSERT INTO public.ventas(tenant_id,ticket_number,location_id,subtotal,shipping_amount,total,status,notes)
      VALUES(v_order.tenant_id,'WEB-' || p_id::text,v_order.location_id,
        v_order.subtotal_cents/100.0,v_order.shipping_cents/100.0,
        v_order.total_cents/100.0,'completed','Catalogo · Mercado Pago · PRUEBA')
      RETURNING id INTO v_sale;
    FOR v_item IN SELECT value FROM jsonb_array_elements(v_order.items) LOOP
      INSERT INTO public.detalle_ventas(tenant_id,sale_id,variant_id,quantity,unit_price,subtotal)
        VALUES(v_order.tenant_id,v_sale,(v_item->>'variantId')::uuid,(v_item->>'quantity')::integer,
          (v_item->>'unitCents')::integer/100.0,
          (v_item->>'unitCents')::integer*(v_item->>'quantity')::integer/100.0);
      INSERT INTO public.movimientos_inventario(tenant_id,variant_id,location_id,type,quantity,reason)
        VALUES(v_order.tenant_id,(v_item->>'variantId')::uuid,v_order.location_id,'VENTA',
          (v_item->>'quantity')::integer,'Pedido WEB-' || p_id::text);
    END LOOP;
    INSERT INTO public.pagos_venta(tenant_id,sale_id,method,amount)
      VALUES(v_order.tenant_id,v_sale,'card',v_order.total_cents/100.0);
    UPDATE public.checkout_orders SET sale_id=v_sale,reserved=false WHERE id=p_id;
  ELSIF p_status IN ('rejected','cancelled','refunded') THEN
    DELETE FROM public.checkout_reservations WHERE order_id=p_id;
    UPDATE public.checkout_orders SET reserved=false WHERE id=p_id;
    IF p_status='refunded' AND v_order.sale_id IS NOT NULL THEN
      UPDATE public.ventas SET status='refunded' WHERE id=v_order.sale_id;
    END IF;
  END IF;
  UPDATE public.checkout_orders SET status=p_status,provider_updated_at=p_updated_at,
    checked_at=now(),webhook_verified=webhook_verified OR (p_webhook AND p_status='paid') WHERE id=p_id;
END $$;

REVOKE ALL ON FUNCTION public.checkout_rate_limit(text,integer),
  public.checkout_reserve(uuid,text,jsonb,jsonb,integer),
  public.checkout_guard_stock(),
  public.checkout_apply_payment(uuid,text,text,timestamptz,boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.checkout_rate_limit(text,integer),
  public.checkout_reserve(uuid,text,jsonb,jsonb,integer),
  public.checkout_apply_payment(uuid,text,text,timestamptz,boolean) TO service_role;

-- Existing permissive policies must not allow browser clients to promote a
-- profile or move it into a different company. User-management API uses service_role.
CREATE FUNCTION public.checkout_guard_profile() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF coalesce(auth.role(),'') IN ('anon','authenticated') THEN
    IF TG_OP='INSERT' THEN
      IF NEW.id IS DISTINCT FROM auth.uid()
        OR NEW.tenant_id='11111111-1111-4111-8111-11111111be7e'::uuid
        OR EXISTS(SELECT 1 FROM public.user_profiles WHERE tenant_id=NEW.tenant_id) THEN
        RAISE EXCEPTION 'Las cuentas de una empresa existente se crean en el servidor';
      END IF;
    ELSIF TG_OP='UPDATE' THEN
      IF (NEW.id,NEW.tenant_id,NEW.role,NEW.is_active,NEW.location_id)
        IS DISTINCT FROM (OLD.id,OLD.tenant_id,OLD.role,OLD.is_active,OLD.location_id) THEN
        RAISE EXCEPTION 'Los permisos se administran desde el servidor';
      END IF;
    ELSIF TG_OP='DELETE' THEN
      RAISE EXCEPTION 'Las cuentas se eliminan desde el servidor';
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER checkout_profile_permissions BEFORE INSERT OR UPDATE OR DELETE ON public.user_profiles
FOR EACH ROW EXECUTE FUNCTION public.checkout_guard_profile();
REVOKE ALL ON FUNCTION public.checkout_guard_profile() FROM PUBLIC, anon, authenticated;

-- Some legacy installations used USING(true) for company mutations. Remove
-- those permissive policies while retaining public catalog reads and signup.
DO $$ DECLARE pol record;
BEGIN
  FOR pol IN SELECT tablename,policyname FROM pg_policies
    WHERE schemaname='public' AND tablename IN ('tenants','tenant_settings')
  LOOP
    EXECUTE format('DROP POLICY %I ON public.%I',pol.policyname,pol.tablename);
  END LOOP;
END $$;
ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY checkout_tenant_read ON public.tenants FOR SELECT
  USING(is_active OR id=public.get_current_tenant_id());
CREATE POLICY checkout_tenant_create ON public.tenants FOR INSERT
  WITH CHECK(id<>'11111111-1111-4111-8111-11111111be7e'::uuid AND slug<>'betel-pruebas');
CREATE POLICY checkout_tenant_edit ON public.tenants FOR UPDATE TO authenticated
  USING(id=public.get_current_tenant_id() AND public.get_current_user_role()='admin')
  WITH CHECK(id=public.get_current_tenant_id() AND public.get_current_user_role()='admin');
CREATE FUNCTION public.checkout_unclaimed_tenant(p_tenant uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER STABLE SET search_path = '' AS $$
  SELECT EXISTS(SELECT 1 FROM public.tenants WHERE id=p_tenant)
    AND NOT EXISTS(SELECT 1 FROM public.user_profiles WHERE tenant_id=p_tenant)
    AND p_tenant<>'11111111-1111-4111-8111-11111111be7e'::uuid;
$$;
REVOKE ALL ON FUNCTION public.checkout_unclaimed_tenant(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.checkout_unclaimed_tenant(uuid) TO anon,authenticated,service_role;
CREATE POLICY checkout_settings_read ON public.tenant_settings FOR SELECT USING(true);
CREATE POLICY checkout_settings_create ON public.tenant_settings FOR INSERT
  WITH CHECK(public.checkout_unclaimed_tenant(tenant_id)
    OR (tenant_id=public.get_current_tenant_id() AND public.get_current_user_role()='admin'));
CREATE POLICY checkout_settings_edit ON public.tenant_settings FOR UPDATE TO authenticated
  USING(tenant_id=public.get_current_tenant_id() AND public.get_current_user_role()='admin')
  WITH CHECK(tenant_id=public.get_current_tenant_id() AND public.get_current_user_role()='admin');

CREATE FUNCTION public.checkout_guard_web_sale() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_old uuid; v_new uuid;
BEGIN
  IF coalesce(auth.role(),'') IN ('anon','authenticated') THEN
    IF TG_TABLE_NAME='ventas' THEN
      v_old:=OLD.id;
      IF TG_OP<>'DELETE' THEN v_new:=NEW.id; END IF;
    ELSE
      IF TG_OP<>'INSERT' THEN v_old:=OLD.sale_id; END IF;
      IF TG_OP<>'DELETE' THEN v_new:=NEW.sale_id; END IF;
    END IF;
    IF EXISTS(SELECT 1 FROM public.checkout_orders WHERE sale_id IN (v_old,v_new)) THEN
      RAISE EXCEPTION 'El cobro en linea se administra desde Pedidos y Mercado Pago';
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER checkout_protect_sale BEFORE UPDATE OR DELETE ON public.ventas
FOR EACH ROW EXECUTE FUNCTION public.checkout_guard_web_sale();
CREATE TRIGGER checkout_protect_sale_items BEFORE INSERT OR UPDATE OR DELETE ON public.detalle_ventas
FOR EACH ROW EXECUTE FUNCTION public.checkout_guard_web_sale();
CREATE TRIGGER checkout_protect_sale_payments BEFORE INSERT OR UPDATE OR DELETE ON public.pagos_venta
FOR EACH ROW EXECUTE FUNCTION public.checkout_guard_web_sale();
REVOKE ALL ON FUNCTION public.checkout_guard_web_sale() FROM PUBLIC, anon, authenticated;

NOTIFY pgrst,'reload schema';
DO $$
DECLARE v_tenant uuid; v_location uuid; v_product uuid; v_variant uuid;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.tenants WHERE id='98cb8d7c-202e-4cf0-857f-601abfe6b5ac'
      AND slug='guayaberas-betel') THEN
    RAISE EXCEPTION 'No se encontro la tienda Betel esperada. Revisar la base antes de instalar';
  END IF;
  IF EXISTS(SELECT 1 FROM public.tenants WHERE slug='betel-pruebas'
      OR id='11111111-1111-4111-8111-11111111be7e') THEN
    RAISE EXCEPTION 'La tienda ficticia ya existe. No se modificaron sus datos';
  END IF;
  INSERT INTO public.tenants(id,name,slug) VALUES(
    '11111111-1111-4111-8111-11111111be7e','Betel · Pruebas','betel-pruebas') RETURNING id INTO v_tenant;
  INSERT INTO public.tenant_settings(tenant_id,ticket_header) VALUES(v_tenant,'TIENDA DE PRUEBA · Compras ficticias');
  SELECT id INTO v_location FROM public.ubicaciones WHERE tenant_id=v_tenant ORDER BY created_at LIMIT 1;
  INSERT INTO public.productos(tenant_id,name,description)
    VALUES(v_tenant,'Guayabera de prueba','Producto ficticio para comprobar pagos y envios') RETURNING id INTO v_product;
  INSERT INTO public.variantes_producto(tenant_id,product_id,sku,sale_price,color_id,size_id,sleeve_type_id)
    VALUES(v_tenant,v_product,'PRUEBA-M',100,
      (SELECT id FROM public.colores WHERE tenant_id=v_tenant LIMIT 1),
      (SELECT id FROM public.tallas WHERE tenant_id=v_tenant LIMIT 1),
      (SELECT id FROM public.tipos_manga WHERE tenant_id=v_tenant LIMIT 1)) RETURNING id INTO v_variant;
  INSERT INTO public.movimientos_inventario(tenant_id,variant_id,location_id,type,quantity,reason)
    VALUES(v_tenant,v_variant,v_location,'ENTRADA',10,'Inventario ficticio');
  INSERT INTO public.variantes_producto(tenant_id,product_id,sku,sale_price,color_id,size_id,sleeve_type_id)
    VALUES(v_tenant,v_product,'ULTIMA-PIEZA',150,
      (SELECT id FROM public.colores WHERE tenant_id=v_tenant LIMIT 1),
      (SELECT id FROM public.tallas WHERE tenant_id=v_tenant ORDER BY sort_order DESC LIMIT 1),
      (SELECT id FROM public.tipos_manga WHERE tenant_id=v_tenant LIMIT 1)) RETURNING id INTO v_variant;
  INSERT INTO public.movimientos_inventario(tenant_id,variant_id,location_id,type,quantity,reason)
    VALUES(v_tenant,v_variant,v_location,'ENTRADA',1,'Ultima pieza ficticia');
  INSERT INTO public.checkout_test_installation(tenant_id,location_id) VALUES(v_tenant,v_location);
END $$;
COMMIT;
SELECT tenant_id,location_id,shipping_cents,postal_codes FROM public.checkout_test_installation;
