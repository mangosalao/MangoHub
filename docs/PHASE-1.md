# Fase 1 de MangoHub

La auditoría parte de `5e86842` en `development/mangohub-rebuild`. El punto de entrada es `server.js`. `res/server.js` queda fuera del arranque de `npm start`.

## Rutas y persistencia

| Área | Acceso y datos |
| --- | --- |
| Twitch, perfil | OAuth con verificación de `state`. SQLite guarda usuarios y sesiones HTTP. Cada solicitud autenticada consulta el rol actual. |
| Mango Voice | Subida, límite e historial para usuarios autenticados. El servidor deriva la identidad, limita cada archivo WebM a 5 MiB y confirma la cuota y el alta en la misma operación SQLite. Los archivos están en `uploads/`. |
| OBS | La cola, el audio actual y la descarga de archivos conservan acceso de lectura público. El token de OBS autoriza el control de reproducción por Socket.IO y el marcado por HTTP. |
| Panel, configuración y sorteos | El panel y los cambios globales requieren `STREAMER`. Los usuarios autenticados pueden consultar y participar en sorteos. Usuarios, configuración y sorteos se guardan en SQLite. |
| Donaciones | La API permite enviar un registro pendiente con sesión. El webhook con token registra entradas completadas. Las vistas públicas muestran solo entradas completadas. |
| Discord y gremio | La invitación de Discord y los trámites de gremio usan sesión. Las solicitudes se guardan en SQLite y el streamer las revisa desde el panel. |

## Configuración al actualizar

- Genera secretos distintos para `SESSION_SECRET`, `OBS_CONTROL_TOKEN` y `DONATIONS_WEBHOOK_TOKEN`, con al menos 32 bytes cada uno. Configúralos en el entorno o en el archivo local `.env`. El servidor exige `SESSION_SECRET` y las integraciones por token quedan deshabilitadas hasta configurar su valor. La actualización requiere volver a iniciar sesión.
- Sirve producción por HTTPS con `NODE_ENV=production` y configura `BASE_URL` con el origen HTTPS registrado en Twitch. Si el servidor está detrás de un proxy, configura `TRUST_PROXY` con la dirección o red del proxy de confianza.
- En la fuente de navegador de OBS, usa `https://tu-dominio/overlay/overlay.html#token=VALOR`. El overlay usa el token en la conexión Socket.IO y en el encabezado `X-OBS-Token`. Guarda la URL como una credencial.
- El intermediario autorizado para las donaciones debe enviar `X-Donations-Token`. Los registros pendientes y los eventos del webhook todavía son entradas independientes.
- Conserva `mangohub.db` y `uploads/` de la instalación anterior, ejecutando desde el mismo directorio de trabajo. `MANGOHUB_DB_PATH` permite indicar una ruta alternativa para la base. Haz una copia antes de actualizar. Las migraciones añaden campos y tablas sin reescribir archivos de audio. Las grabaciones históricas sin un ID de Twitch verificable siguen disponibles en el panel, pero quedan fuera del historial personal. Las donaciones antiguas sin ID de usuario siguen en el registro general. El botón de rechazo retira el audio de la cola y conserva el archivo para retención.
- CI instala las dependencias y ejecuta `npm test` en Node 20 desde una base temporal. Las pruebas locales usan Twitch simulado para el inicio de OAuth y credenciales de servicio generadas al ejecutar la suite.

## Pendientes

- Validar el login completo con Twitch, HTTPS detrás del proxy y reproducción con una instancia real de OBS. Revisar la identidad del broadcaster por ID de Twitch y los permisos de seguimiento y suscripción.
- Validar el códec y la duración real del audio en el servidor. La validación actual verifica MIME, cabecera y tamaño. Definir retención, acceso de lectura al audio y limpieza de archivos rechazados o huérfanos.
- Verificar firma e idempotencia con el proveedor de pagos cuando se defina la integración. El token actual autentica al intermediario, no al proveedor.
- Revisar consistencia del sorteo y solicitudes concurrentes, ampliar cobertura de rutas y preparar la actualización del runtime en la fase de entorno reproducible.
