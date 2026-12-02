-- Primero crear una cuenta NUEVA en Authentication > Users > Add user.
-- Sustituir solamente el correo de ejemplo por el de esa cuenta de prueba.
BEGIN;
DO $$
DECLARE
  v_email text := 'CAMBIAR_CORREO_DE_PRUEBA@example.com';
  v_user uuid;
  v_tenant uuid := '11111111-1111-4111-8111-11111111be7e';
  v_location uuid;
BEGIN
  IF v_email='CAMBIAR_CORREO_DE_PRUEBA@example.com' THEN
    RAISE EXCEPTION 'Escribe el correo de la cuenta NUEVA de prueba';
  END IF;
  SELECT id INTO STRICT v_user FROM auth.users WHERE lower(email)=lower(v_email);
  IF EXISTS(SELECT 1 FROM public.user_profiles WHERE id=v_user) THEN
    RAISE EXCEPTION 'Esta cuenta ya tiene una empresa. Usa una cuenta NUEVA de prueba';
  END IF;
  SELECT location_id INTO STRICT v_location FROM public.checkout_test_installation WHERE tenant_id=v_tenant;
  INSERT INTO public.user_profiles(id,tenant_id,location_id,full_name,role)
    VALUES(v_user,v_tenant,v_location,'Administrador Betel Pruebas','admin');
END $$;
COMMIT;
SELECT id AS uuid_para_BETEL_TEST_ADMIN_IDS FROM public.user_profiles
WHERE tenant_id='11111111-1111-4111-8111-11111111be7e' AND role='admin';
