# TMR Worship — versión independiente

The Mercy Room Church · Aplicación privada de músicos y cantantes.

Esta edición conserva el diseño, el logo provisional y las funciones del proyecto original, con una autenticación propia por teléfono y contraseña. No necesita una cuenta de ChatGPT para sus integrantes. La compilación incluye el servidor y la interfaz, listos para ejecutar con Node 24. La base de datos histórica del sitio publicado no está incluida: debe migrarse expresamente antes de sustituir el enlace actual.

## Cómo funciona

- El nuevo integrante abre el enlace del servidor con `/?registro=1`, completa su nombre, su número de WhatsApp, correo electrónico, instrumento y contraseña de 12 caracteres o más.
- Su cuenta queda pendiente. El propietario la revisa en **Integrantes → Solicitudes de ingreso**.
- El administrador general puede aprobar, rechazar, desactivar y asignar permisos. El administrador de alabanzas añade/edita canciones, prepara repertorios y asigna integrantes. Los integrantes consultan repertorios y confirman su participación.
- Los enlaces de WhatsApp y correo se preparan para enviar manualmente. La opción de compartir el registro utiliza el dominio real desde donde se abre la aplicación.
- El teléfono se usa como identificador. El administrador debe comprobar personalmente quién presentó la solicitud: esta edición no envía códigos SMS ni verifica automáticamente la titularidad del número.
- En **Integrantes → Cambiar contraseña** cada usuario puede cambiar su contraseña. Si alguien la olvida, el operador autorizado del servidor puede restablecerla mediante la orden que aparece abajo. No hay recuperación automática por SMS o email.

## Ejecutar y desplegar

Se requiere Node.js 24 o un alojamiento Docker que permita un disco persistente. La carpeta `dist` incluido en este paquete contiene una compilación funcional; ejecutar `node dist/server.mjs` no requiere instalar dependencias adicionales. Para recompilar el código: `npm install`, `npm run check`, `npm run build`, `npm test`.

En el alojamiento, configura un volumen persistente en `/app/data` si usas el Dockerfile. Configura las variables de entorno en el panel privado del proveedor:

- `TMR_DATA_DIR=/app/data` (o la ruta del volumen persistente)
- `TMR_OWNER_NAME`: nombre del propietario
- `TMR_OWNER_PHONE`: su teléfono con código internacional
- `TMR_OWNER_EMAIL`: su correo
- `TMR_OWNER_PASSWORD`: contraseña nueva, de 12 caracteres o más. Introducirla directamente en el panel de secretos; no pegarla en chats ni código.
- `TMR_PUBLIC_ORIGIN`: la URL HTTPS del sitio, sin barra final.
- `NODE_ENV=production`: activa la cookie segura HTTPS.
- `PORT`: lo asigna normalmente el proveedor (por defecto 8080).

En el primer arranque se crea una sola cuenta de administrador general. Después de confirmarla, elimina el secreto `TMR_OWNER_PASSWORD` del panel del proveedor. La cuenta ya existe en la base persistente. Si no existe propietario inicial, el servidor se niega a iniciar. Nunca se crea automáticamente un administrador mediante el registro público. El alojamiento tiene que terminar HTTPS y conservar el volumen en cada despliegue; se recomienda un único servidor con ese volumen SQLite.

El comando de arranque es `node dist/server.mjs`. La ruta de comprobación de salud es `/health`. En un servidor Docker, utiliza el Dockerfile incluido. Cuando se obtenga la URL real, compártela por WhatsApp con `/?registro=1`.

Para restablecer una contraseña, un operador con acceso de servidor debe establecer temporalmente `TMR_RESET_PHONE` y `TMR_RESET_PASSWORD` en un entorno privado y ejecutar `node dist/server.mjs reset-password`. La operación cierra las sesiones previas. Elimina esos valores después. El teléfono de acceso no se cambia desde el perfil para evitar que se altere la identidad de una cuenta.

## Datos y seguridad

El archivo SQLite y los audios se almacenan bajo `TMR_DATA_DIR`. El paquete no contiene contraseñas reales, usuarios reales ni datos exportados del sitio de ChatGPT. Antes de migrar, comprueba el inventario del sitio publicado, conserva una copia de seguridad, transfiere los registros y audios existentes y prueba la nueva cuenta de propietario. Las cuentas ya creadas en el antiguo sistema deberán establecer una contraseña propia mediante un flujo de incorporación autorizado. Mantén la aplicación publicada anterior hasta que se verifique la nueva.

La contraseña se almacena con scrypt y sal aleatoria. Las sesiones usan identificadores aleatorios, hash en base de datos y cookies HttpOnly. Se aplican límites de intentos de autenticación, validaciones de origen, controles de permisos en las rutas de servidor y expiración de sesiones. Realiza copias de seguridad del volumen y limita el acceso a la consola de alojamiento.

## Pruebas realizadas

`npm run check`, `npm run build` y `npm test` finalizaron correctamente. Las pruebas ejecutan solicitudes HTTP reales contra un servidor temporal y una base SQLite aislada, empleando cuentas ficticias. Verifican registro, inicio de sesión, aprobación, permisos, asignación de participantes, confirmación, cambio de contraseña, cierre de sesión, desactivación y almacenamiento de contraseñas con hash. Falta la prueba en el alojamiento público definitivo.
