# Cobros en línea para Guayaberas Betel

El checkout oficial usa la tienda `guayaberas-betel` y el vendedor mexicano que Betel autorice. La migración deja la opción **Aceptar compras reales en el catálogo** apagada. El catálogo de prueba, sus credenciales y sus pedidos continúan en su propio flujo.

Antes de publicar, pídele al titular de la cuenta real que abra **Mercado Pago Developers → Tus integraciones → Detalles de aplicación → Datos de integración** y confirme el **ID de usuario**. Acuerden también qué sucursal preparará los pedidos y la tarifa nacional por pedido.

## Publicar la preparación

1. En Supabase, confirma que estás en el proyecto donde existe la tienda oficial. Ejecuta [la migración 027](../migrations/027_checkout_betel_produccion.sql) después del instalador de Betel Pruebas. Si ya instalaste el piloto, conserva sus migraciones y datos.
2. En Vercel, configura las siguientes variables del servidor para Production y publica la versión nueva. Usa el origen oficial sin ruta, por ejemplo `https://guayaberas-betel.vercel.app`.

   | Variable | Valor |
   | --- | --- |
   | `BETEL_LIVE_CHECKOUT` | `enabled`, habilita la configuración. El cobro se enciende desde el panel. |
   | `BETEL_LIVE_ORIGIN` | Origen HTTPS del catálogo oficial |
   | `BETEL_MP_LIVE_SELLER_ID` | ID de usuario de la cuenta real que debe recibir el dinero |
   | `BETEL_LIVE_CREDENTIAL_KEY` | 32 bytes aleatorios en base64 para cifrar las credenciales |
   | `BETEL_LIVE_SECRET` | Secreto aleatorio de al menos 43 caracteres para enlaces privados |
   | `BETEL_LIVE_CRON_SECRET` | Otro secreto aleatorio de al menos 43 caracteres para la revisión automática |
   | `BETEL_LIVE_PILOT_KEY` | Clave temporal en base64url para limitar la primera compra a quien tenga el enlace privado |

   Genera cada secreto por separado. El comando `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"` genera un valor en el formato requerido. Conserva la clave de cifrado y el secreto de enlaces. Al cambiar el primero hay que volver a guardar la conexión. Al cambiar el segundo se invalidan los enlaces privados anteriores.

   Para `BETEL_LIVE_PILOT_KEY`, usa la variante `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`.

3. Configura una llamada programada cada cinco minutos a `GET /api/checkout/reconcile` en el dominio oficial. Envía `Authorization: Bearer <BETEL_LIVE_CRON_SECRET>` como encabezado desde el programador. Esto revisa pedidos si el aviso de Mercado Pago se retrasa y recupera intentos recientes con el mismo folio. Los intentos antiguos sin referencia deben revisarse con Mercado Pago antes de liberar stock.

## Conectar la cuenta de Betel

1. El dueño entra a **Mercado Pago Developers**, abre su aplicación de **Checkout Pro vía Orders API** y selecciona **Producción**. Completa los datos del negocio para activar sus credenciales.
2. En **Webhooks → Producción**, registra `https://guayaberas-betel.vercel.app/api/checkout/webhook`, activa **Order (Mercado Pago)** y guarda. Usa el origen oficial si cambió el dominio.
3. El dueño inicia sesión como administrador de **Guayaberas Betel**. En **Mercado Pago → Conectar cuenta de producción**, pega el Access Token y la firma secreta **directamente en el formulario**. El panel verifica que el vendedor sea el configurado en Vercel y guarda sus claves cifradas.
4. Elige la sucursal que surtirá los pedidos y la tarifa de envío por pedido para todo México. Si Betel ofrece envío gratis, captura 0. El código postal se solicita en la dirección del comprador y sirve para sugerir su localidad. Guarda con la opción de aceptar compras desactivada mientras terminas de comprobar la configuración.

Documentación de Mercado Pago. [Salir a producción](https://www.mercadopago.com.mx/developers/es/docs/checkout-pro-orders/go-to-production) y [Configurar notificaciones de pago](https://www.mercadopago.com.mx/developers/es/docs/checkout-pro-orders/notifications).

## Compra real controlada

1. Acuerda con Betel quién hará la compra y confirma la prenda, su precio, el envío y la sucursal que tiene el inventario. Actualiza las pestañas de caja de Betel a la versión publicada.
2. Con `BETEL_LIVE_PILOT_KEY` configurada, activa **Aceptar compras reales con el enlace piloto**. Comparte únicamente con el comprador acordado el enlace `https://guayaberas-betel.vercel.app/catalogo/guayaberas-betel#compra-piloto=CLAVE` con la clave temporal. Verifica en otra ventana privada que el catálogo normal sigue sin mostrar el botón de pago. La persona que recibió el enlace completa el cobro con una tarjeta real.
3. Confirma en Mercado Pago que el dinero se acreditó a la cuenta de Betel. En **Pedidos y envíos**, verifica el folio pagado. En **Ventas** debe existir una venta y en la sucursal seleccionada debe registrarse una sola salida. Abre el enlace privado y comprueba el detalle y la dirección de envío.
4. Pausa el cobro tras la compra controlada. Los pedidos ya creados siguen disponibles para consulta y confirmación. Si hay una diferencia, revisa el folio y la notificación de Mercado Pago antes de reenviar una orden o corregir existencias.
5. Cuando Betel confirme el lanzamiento, elimina `BETEL_LIVE_PILOT_KEY` de la configuración y publica de nuevo con el cobro pausado. Activa **Aceptar compras reales en el catálogo** cuando el panel muestre la tienda oficial sin el modo piloto. Pausa los nuevos pedidos en **Betel Pruebas** cuando se concluya el piloto. Conserva acceso al historial hasta que los intentos de prueba estén cerrados.
