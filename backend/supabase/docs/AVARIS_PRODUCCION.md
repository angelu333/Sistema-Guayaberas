# Cobros en línea para Avaris Moda Atemporal

Avaris usa el catálogo [Avaris Moda Atemporal](https://guayaberas-betel.vercel.app/catalogo/avaris-moda-atemporal) y sus propios pedidos, ventas e inventario. La [migración 028](../migrations/028_checkout_avaris_produccion.sql) instala su configuración con el cobro apagado. La conexión de Guayaberas Betel sigue en sus rutas originales.

## Preparación del servidor

La tienda usa el proyecto Vercel `guayaberas-betel`. La configuración de Producción de Avaris lleva `AVARIS_LIVE_CHECKOUT`, `AVARIS_LIVE_ORIGIN`, `AVARIS_MP_LIVE_SELLER_ID`, `AVARIS_LIVE_CREDENTIAL_KEY`, `AVARIS_LIVE_SECRET`, `AVARIS_LIVE_CRON_SECRET` y `AVARIS_LIVE_PILOT_KEY`. Sus claves se generan por separado. `AVARIS_LIVE_CHECKOUT=enabled` permite configurar el módulo mientras el interruptor de compras permanece apagado.

El endpoint de revisión automática es `GET /api/checkout-avaris/reconcile`. El programador debe usar el encabezado `Authorization: Bearer <AVARIS_LIVE_CRON_SECRET>`. El enlace privado de prueba usa `#compra-piloto=CLAVE` en el catálogo de Avaris.

En el proyecto compartido, la tarea `avaris-revisar-pedidos` quedó activa en Supabase Cron cada cinco minutos. Usa el secreto `avaris_checkout_cron_secret` de Vault. Se comprobó su solicitud con una respuesta HTTP 200.

## Pasos de Ronaldo

1. En su aplicación de **Checkout Pro vía Orders API**, usa el ambiente **Producción**. Si la aplicación corresponde a otra tienda con cobros activos, crea una aplicación de Checkout Pro para Avaris bajo la cuenta vendedora autorizada.
2. En **Webhooks → Producción**, activa **Order (Mercado Pago)** y guarda `https://guayaberas-betel.vercel.app/api/checkout-avaris/webhook`.
3. Entra al sistema con el administrador de **Avaris**. Abre [Mercado Pago](https://guayaberas-betel.vercel.app/pagos/avaris), elige **Conectar cuenta de producción** y pega en el formulario el **Access Token** y la **firma secreta** de la aplicación. El vendedor debe verificarse con el ID configurado para Avaris.
4. En el mismo módulo selecciona **Sucursal Matriz** y guarda la tarifa nacional por pedido. El formulario del comprador pide su código postal como parte de la dirección de entrega.
5. Habilita **Aceptar compras reales con el enlace piloto** durante la compra controlada. Comprueba que se acreditó el dinero, que [Pedidos y envíos](https://guayaberas-betel.vercel.app/pedidos/avaris) muestra un pedido pagado, que hay una venta y que se hizo una sola salida de inventario. Conserva el enlace privado del pedido para revisar el seguimiento.
6. Después de la prueba, pausa el cobro. Para abrirlo al público, elimina únicamente `AVARIS_LIVE_PILOT_KEY`, vuelve a publicar y activa **Aceptar compras reales en el catálogo** de Avaris.

[Documentación oficial de Webhooks](https://www.mercadopago.com.mx/developers/es/docs/checkout-pro-orders/notifications).

## Correos de compra y envío

La migración [029](../migrations/029_avaris_order_emails.sql) agrega la paquetería al pedido y deja los avisos apagados. El correo de compra se prepara al confirmar el pago y registrar la venta. En **Pedidos y envíos**, Avaris selecciona la paquetería y captura la guía al marcar un pedido como enviado. Si el transportista está en la lista, el correo y el pedido enlazan a su sitio oficial de rastreo. Para otra paquetería se muestra su nombre, la guía y el enlace privado del pedido.

Para usar Gmail personal, el titular activa la verificación en dos pasos y crea una [contraseña de aplicación](https://myaccount.google.com/apppasswords). En [Mercado Pago de Avaris](https://guayaberas-betel.vercel.app/pagos/avaris#correos), abre **Correos de pedidos → Conectar Gmail**. Escribe su dirección de Gmail y esa contraseña de aplicación. Al pulsar **Verificar y activar correos**, el sistema comprueba el acceso y habilita los correos de los nuevos pedidos. El sistema guarda el acceso cifrado y las respuestas llegan al mismo Gmail.

### Preparación técnica

Aplica las migraciones 029 y 030, en ese orden, antes de publicar el código en Vercel. Comprueba que ya se aplicó la migración 026 a Betel Pruebas, que prepara la conexión desde el panel. Gmail se puede conectar desde el panel con la clave de cifrado que Avaris ya usa. La tarea programada `avaris-revisar-pedidos` recoge los avisos cada cinco minutos. Cuando Gmail no confirma si aceptó un mensaje, el aviso queda para revisión en lugar de repetir un envío posiblemente aceptado.

### Alternativa con Resend

1. Publica el código después de aplicar las migraciones.
2. Verifica en Resend un dominio o subdominio autorizado para Avaris. Usa una dirección de respuesta atendida por la tienda y desactiva el seguimiento de clics del dominio para conservar los enlaces privados tal como se generan.
3. Agrega a **Production** de Vercel las variables `AVARIS_EMAIL_API_KEY` (clave de Resend con acceso de envío), `AVARIS_EMAIL_FROM` (dirección del dominio verificado) y `AVARIS_EMAIL_REPLY_TO` (buzón que atiende respuestas). Vuelve a desplegar.
4. Activa los avisos de Avaris en Supabase cuando el remitente esté listo. La opción afecta a los eventos nuevos de pago o envío.

   ```sql
   UPDATE public.checkout_live_installation
   SET email_notifications_enabled = true
   WHERE tenant_id = '37e0744c-f7fe-4e4d-8d99-aeaf4ba7aa06';
   ```

5. Haz una compra controlada con un correo autorizado para la prueba y registra su envío con una guía válida. Revisa ambos mensajes y sus enlaces.

La tarea programada `avaris-revisar-pedidos` procesa los avisos cada cinco minutos. En Supabase, `checkout_email_jobs` registra el estado de cada aviso y el ID de Resend si lo aceptó. Los errores temporales se reintentan con la misma clave, dentro del plazo de idempotencia del proveedor. Para pausar los avisos, cambia `email_notifications_enabled` a `false`.

[Verificación de dominios en Resend](https://resend.com/docs/dashboard/domains/introduction) · [Idempotencia en Resend](https://resend.com/docs/dashboard/emails/idempotency-keys)

## Mercado Pago en más de una tienda

El mismo titular puede usar su cuenta real como vendedor de Avaris y mantener otra aplicación para Betel. Cada tienda guarda las credenciales de su aplicación y usa su propia dirección de Webhooks. Una cuenta de vendedor de prueba usa credenciales diferentes de las de producción.

El botón **Desvincular Mercado Pago** solo actúa sobre la tienda actual. Pausa sus cobros y conserva sus pedidos. Si todavía hay pagos pendientes, reservas, pedidos en revisión o envíos reales abiertos, resuélvelos en **Pedidos y envíos** antes de desvincular.
