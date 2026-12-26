BEGIN;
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
