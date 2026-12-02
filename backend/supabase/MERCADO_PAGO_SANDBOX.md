# Preparacion inicial de OAuth (historica)

> Este flujo fue reemplazado para el piloto de Betel. Seguir
> [BETEL_PRUEBAS.md](BETEL_PRUEBAS.md), que instala una tienda ficticia en
> la misma base y usa la aplicacion propia de Betel.

Esta etapa valida OAuth y Checkout Pro con Orders API en México. El panel de
Configuración muestra la cuenta vinculada y permite crear una orden de prueba
de $100 MXN. Las órdenes se crean en Mercado Pago con credenciales de prueba.
La prueba usa un producto ficticio y no genera ventas ni movimientos de
inventario en Guayabera Manager.

1. Prepara un despliegue HTTPS con un proyecto Supabase de pruebas sin datos ni
   usuarios de clientes. Crea dos empresas de prueba, con un administrador para
   cada una. Aplica `migrations/023_mercado_pago_sandbox.sql` después de instalar
   el esquema base.
2. En [Tus integraciones](https://www.mercadopago.com.mx/developers/panel/app),
   configura una aplicación de Checkout Pro según la
   [guía para vendedores conectados](https://www.mercadopago.com.mx/developers/es/docs/split-payments/split-1-1/integration-configuration/create-configuration).
   Registra `https://<dominio-de-pruebas>/api/admin/mercado-pago/callback` como
   URL de redireccionamiento. Habilita PKCE y los permisos de lectura, escritura
   y acceso sin conexión. Prepara dos cuentas vendedoras mexicanas de prueba.
3. Guarda estas variables en el servidor del despliegue de prueba.

   | Variable | Valor |
   | --- | --- |
   | `MERCADO_PAGO_SANDBOX_ORIGIN` | Origen HTTPS del despliegue con el mismo dominio del callback |
   | `MERCADO_PAGO_SANDBOX_CLIENT_ID` | Client ID de la aplicación |
   | `MERCADO_PAGO_SANDBOX_CLIENT_SECRET` | Client Secret de la aplicación |
   | `MERCADO_PAGO_SANDBOX_ENCRYPTION_KEY` | Clave de 32 bytes aleatorios codificada en Base64 |
   | `MERCADO_PAGO_SANDBOX_ADMINS` | Objeto JSON que asigna UUID de usuario Auth a UUID de empresa, por ejemplo `{"<uuid-administrador>":"<uuid-empresa>"}` |

   Para generar la clave, ejecuta este comando y guarda el valor directamente
   como secreto del despliegue.

   ```powershell
   node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64'))"
   ```

4. Entra como el administrador A y abre **Configuración → Identidad de Marca y
   Empresa → Mercado Pago · Entorno de prueba**. Conecta el vendedor A y crea
   una orden. Comprueba que el panel muestra el ID del vendedor esperado y que
   Mercado Pago abre una orden de prueba por $100 MXN. Realiza la prueba con una
   [tarjeta de pruebas](https://www.mercadopago.com.mx/developers/es/docs/checkout-pro-orders/integration-test-introduction).
   Repite con el administrador B y el vendedor B. Compara el vendedor
   asociado y el resultado de cada orden.
5. Intenta reconectar A autorizando el vendedor B, entrar como un usuario no
   incluido en la lista y reutilizar el retorno de OAuth de una autorización.
   Debe mantenerse la cuenta vinculada originalmente y rechazarse el acceso o
   retorno inválido. Si el proveedor rechaza la operación con la cuenta de
   prueba, conserva solo el código de error y los IDs de prueba para diagnosticar.

La ruta de creación exige un token `TEST-` y valida en la respuesta que la
orden sea de pruebas, de la cuenta vinculada y en MXN. Si Orders API no admite
la combinación de OAuth y sandbox para esta aplicación, valida el flujo
documentado de Preferences con la misma separación de cuentas.

Para comprobar las rutas con datos simulados, ejecuta en `frontend`
`node --test scripts/test-mercado-pago-sandbox.mjs`.

Antes de habilitar pagos para clientes hay que blindar el registro de empresas
y los permisos de `user_profiles` del proyecto. Los permisos existentes de
perfiles permiten modificar campos de autorización con políticas demasiado
amplias en algunos esquemas. El entorno de prueba restringe el acceso a los
usuarios y empresas configurados en el servidor. La separación del entorno es
necesaria mientras se corrigen las políticas de producción.
