# Betel Pruebas en la base y el despliegue actuales

## Conexión desde el módulo Mercado Pago

Para habilitar la captura en el panel, aplica la migración
`026_conexion_mercado_pago_prueba.sql` y configura en el servidor
`BETEL_TEST_CREDENTIAL_KEY` con una clave aleatoria de 32 bytes en base64.
Conserva esa clave para poder leer la conexión guardada. El administrador
autorizado abre **Mercado Pago → Conectar cuenta de prueba** e introduce el
Access Token y la firma de Webhooks del entorno Prueba. El servidor verifica
al vendedor y guarda las claves cifradas. Las credenciales de entorno siguen
sirviendo mientras no exista una conexión guardada.

Tras guardar, verifica que llegue una notificación del evento **Order (Mercado
Pago)**. La consulta del vendedor valida el Access Token, y el primer aviso
firmado comprueba la firma de Webhooks. El interruptor de pedidos controla el
catálogo ficticio.

## Estado confirmado el 21 de noviembre de 2026

- Instalador 024 y tienda ficticia ejecutados por el usuario.
- Administrador ficticio vinculado: `3763982d-9c52-4941-b5d2-13c217e38b5b`.
- Variables BETEL_TEST_CHECKOUT, ORIGIN, ADMIN_IDS y los dos secretos internos
  configurados en Production de Vercel. Las claves de Supabase se conservaron.
- Publicada y promovida la version `dpl_9oRP1Fs2iitN5RC4Ni1DrHnKx8bC` desde
  una copia de fuentes limpia, sin enviar tmp, archivos .env ni documentos.
- Comprobacion publica: catalogo real HTTP 200 con 667 variantes; ficticio
  HTTP 200 con dos variantes; panel privado redirige al acceso sin sesion.
- Migracion 025 ejecutada por el usuario y reconocida por el servidor:
  disponibilidad publica `enabled: true`, `connected: false`, envio de 15000
  centavos y cobertura 97000. Falta conectar Mercado Pago para poder pagar.
- Pendientes credenciales y Webhook del vendedor de prueba de Mercado Pago,
  otra publicacion para cargarlas y las compras completas de aceptacion.
- Pruebas locales de PostgreSQL, nueve pruebas de validacion y TypeScript
  pasaron. Compilacion de Vercel correcta. ESLint del servicio de ventas
  conserva cuatro errores `any` y un aviso previos fuera del cambio POS.
- La herramienta de comprobacion privada creo un acceso de automatizacion;
  se revoco exclusivamente ese acceso y se confirmo su eliminacion. No se
  desactivo la proteccion del despliegue. Se verifico mediante el dominio publico.

No volver a ejecutar el instalador 024 ni la migracion 025. El siguiente paso
es configurar las credenciales y notificaciones de prueba de Mercado Pago.

El catalogo ficticio usa el slug `betel-pruebas` y el UUID
`11111111-1111-4111-8111-11111111be7e`. Su inventario, pedidos y ventas pertenecen
exclusivamente a esa empresa. La tienda real conserva el UUID
`98cb8d7c-202e-4cf0-857f-601abfe6b5ac`.

El sitio actual es `https://guayaberas-betel.vercel.app`. La tienda ficticia
se abrira en [el catalogo de prueba](https://guayaberas-betel.vercel.app/catalogo/betel-pruebas)
despues de instalarla y actualizar ese despliegue.

Esta version reemplaza la preparacion inicial basada en una cuenta integradora
y OAuth. Betel crea una aplicacion propia de Checkout Pro y proporciona los
valores del entorno Prueba directamente en los secretos del servidor. Para
incorporar otras empresas con un boton de autorizacion se necesitara retomar
la integracion central.

## Preparacion del sistema

1. Confirmar en Vercel el proyecto y dominio que ya usa Betel. Comprobar que
   sus variables de Supabase corresponden a su base actual. El nuevo proyecto
   llamado “Pruebas sistema” queda fuera de esta instalacion.
2. Ejecutar `../betel-pruebas/betel_checkout_preflight.sql` en el SQL Editor de la base actual
   de Betel. Revisar las columnas y el trigger de inventario. Disponer de
   respaldo antes de cambiar las funciones compartidas.
   La consulta devuelve seis filas en un solo resultado. Usar **Export** para
   compartir el resultado completo y poder revisar tambien los detalles.
3. Ejecutar `../betel-pruebas/INSTALAR_BETEL_PRUEBAS.sql` completo. Este instalador incremental
   incluye la migracion 024 y los productos ficticios en una transaccion.
   Comprueba el UUID y slug de Betel antes de crear la tienda. Si encuentra una
   instalacion previa o un esquema incompatible, la transaccion se revierte.
   **Nunca ejecutar `../schema_completo.sql` en esta base existente.**
4. En Authentication → Users de Supabase, crear una cuenta nueva de prueba,
   confirmar su correo y elegir una contraseña exclusiva. Usar un correo
   distinto al del administrador real de Betel.
5. En `../betel-pruebas/vincular_admin_betel_pruebas.sql`, sustituir el correo de ejemplo por
   el de la cuenta nueva y ejecutar. El script rechaza cuentas que ya tienen
   empresa. Copiar el UUID que devuelve para `BETEL_TEST_ADMIN_IDS`.
6. Agregar al proyecto actual de Vercel las variables de
   `frontend/betel-test.env.example`. Conservar las variables existentes de
   Supabase. Generar dos secretos aleatorios distintos para
   `BETEL_TEST_SECRET` y `BETEL_TEST_CRON_SECRET`. El origen debe coincidir con
   el dominio HTTPS que abrira Betel. Mantener el secreto de seguimiento
   mientras existan pedidos para que sus enlaces sigan funcionando.
   Ejecutar tambien `../migrations/025_pos_atomico_betel_pruebas.sql` completo
   en la misma base. Evita ventas incompletas si el POS intenta consumir una
   pieza reservada por internet. Los pagos de prueba permanecen desactivados
   hasta instalar esta proteccion.
7. Publicar estos cambios en el despliegue actual. Abrir
   `/catalogo/betel-pruebas` y entrar como administrador ficticio para abrir
   Configuracion. Los pagos aparecen pendientes hasta configurar Mercado Pago.

La migracion tambien protege los campos de autorizacion de perfiles frente
a cambios desde el navegador y serializa los movimientos de inventario.
Restringe la edicion de empresas y configuraciones a su administrador, protege
los cobros online frente a ediciones manuales y conserva el registro de nuevas
empresas. Los recibos de las compras online desglosan el costo de envio.
Las cuentas de empleados se siguen administrando desde la API de
administracion. Las reservas solo se crean en la tienda ficticia.

## Pasos para Betel

1. Entrar a su propia cuenta en
   [Mercado Pago Developers](https://www.mercadopago.com.mx/developers/panel/app).
2. Crear una aplicacion llamada **Betel Pruebas**, para pagos online,
   **Checkout Pro**, con integracion de tienda propia. Elegir la modalidad
   mediante **Orders API** cuando el panel lo solicite.
3. Seleccionar el entorno **Prueba** y obtener su Access Token de prueba.
   Identificar el ID del vendedor ficticio creado por Mercado Pago. Si el
   panel requiere crear un vendedor de prueba, crearlo para Mexico. Aunque
   la clave empiece por `APP_USR`, puede pertenecer al entorno de prueba.
   El sistema comprobara en la API que el vendedor tiene la etiqueta
   `test_user` y corresponde al pais Mexico.
4. Configurar las notificaciones Webhooks de **Prueba** con
   `https://guayaberas-betel.vercel.app/api/test-checkout/webhook`. Habilitar el evento
   de orders de Checkout Pro/Orders que indique el panel de la aplicacion.
   Guardar la firma secreta.
5. En una sesion guiada, introducir Access Token, ID del vendedor de prueba y
   firma secreta directamente en los secretos de Vercel, en las variables
   `BETEL_MP_TEST_ACCESS_TOKEN`, `BETEL_MP_TEST_SELLER_ID` y
   `BETEL_MP_TEST_WEBHOOK_SECRET`. Actualizar el despliegue para cargar esos
   valores. Cada persona maneja su contraseña y sus codigos de verificacion.
6. Entrar al sistema con la cuenta ficticia. Configuracion debe indicar
   **Vendedor de prueba verificado** y mostrar el ID esperado.
7. Abrir el catalogo de prueba, elegir una prenda, llenar una direccion ficticia
   con CP **97000** y continuar a Mercado Pago. El envio inicial cuesta
   **150 MXN ficticios** y se puede ajustar desde Configuracion.
8. Usar solamente los datos de tarjeta de la
   [guia oficial de pruebas](https://www.mercadopago.com.mx/developers/es/docs/checkout-pro-orders/integration-test-introduction).
   Hacer las compras desde una ventana de incognito para separar la sesion
   compradora de la sesion del vendedor.

## Comprobaciones con Mercado Pago

| Caso | Resultado esperado |
| --- | --- |
| Pago aprobado | Un pedido, una venta y una sola salida de inventario |
| Pago rechazado | Sin venta y reserva liberada al confirmarse el rechazo |
| Doble clic o reintento de una solicitud incierta | Se utiliza el mismo folio e identificador de pago |
| Cerrar la pagina despues de pagar | El aviso firmado actualiza el pedido aunque el comprador no vuelva |
| Ultima pieza en dos navegadores | Solo un pedido consigue reservarla |
| Venta por POS de una pieza reservada | La base rechaza la salida |
| Codigo postal sin cobertura | El servidor rechaza el checkout |
| Cambio de precio o envio mientras el comprador llena el formulario | Se pide revisar el total antes de abrir el cobro |
| Otra empresa o usuario sin permiso | Sin acceso al panel ni a los datos de envio |
| Reembolso desde Mercado Pago | El panel refleja el estado confirmado sin reponer automaticamente mercancia enviada |
| Cancelacion de un intento pendiente | Primero se confirma en Mercado Pago y despues se libera la reserva |
| Envio de prueba | Solo permite marcar enviado cuando hay una venta registrada y una consulta nueva a Mercado Pago confirma el pago completo |

El enlace privado del pedido contiene un codigo despues de `#`. Guardarlo
completo. La pagina consulta el estado cada 15 segundos mientras este abierta.
En el mismo navegador, el catalogo ofrece **Consultar mi ultimo pedido de
prueba** para recuperar el enlace despues de cerrar la pestaña de pago.
El panel ficticio permite verificar el cobro y cancelar intentos pendientes.
Si la creacion del cobro quedo incierta, verificar desde el panel recupera el
mismo intento antes de consultar o cancelar. Una aprobacion que llegue despues
de liberar una reserva pasa a revision para evitar una salida sin existencias.

Las notificaciones son la actualizacion principal. Como recuperacion, un
programador externo puede llamar a
`GET /api/test-checkout/reconcile` con
`Authorization: Bearer <BETEL_TEST_CRON_SECRET>`. Esta entrega prepara el
endpoint. La programacion externa debe configurarse en el alojamiento para
ejecutarse automaticamente. Sin programador, usar el boton Verificar con
Mercado Pago y los avisos Webhooks. Nunca poner ese secreto en la URL.

## Verificacion local

En `frontend` ejecutar estos comandos.

```powershell
node --test scripts/test-betel-checkout.mjs
node scripts/test-betel-checkout-db.mjs <carpeta-temporal-con-pglite>
node node_modules/typescript/bin/tsc --noEmit --incremental false
npm run build
```

En esta maquina Windows se verifico la compilacion con
`npm run build -- --webpack`, porque Turbopack fallo al iniciar un proceso de
compilacion CSS. La compilacion con Webpack termino correctamente.
Para comprobar el formulario en Chrome con un servidor local, ejecutar
`node scripts/test-betel-checkout-browser.mjs <carpeta-temporal-con-playwright> http://127.0.0.1:3008`.
El navegador usa respuestas ficticias y bloquea los servicios externos.

Las pruebas de base usan Postgres local mediante PGlite, con una representacion
minima de Auth y Storage. Validan la migracion real, reservas, venta atomica,
reembolsos, permisos y preservacion del registro de Betel. No conectan con
Supabase ni con Mercado Pago. La prueba final con Betel sigue siendo necesaria.

Para reconstruir el instalador despues de editar SQL, ejecutar
`node scripts/build-betel-test-installer.mjs`.

Al terminar las pruebas, pausar nuevos pedidos desde Configuracion. La
eliminacion de la tienda ficticia debe prepararse aparte cuando todos los
intentos esten conciliados. Conservar los registros necesarios para resolver
cualquier pago pendiente.
