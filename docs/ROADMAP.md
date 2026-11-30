# MangoHub — plan de recuperación y entrega

## Fuente de verdad
La rama `main` contiene la aplicación Express 5/CommonJS, SQLite, Passport Twitch y Socket.IO. La versión local posterior (Fastify/Next.js/Prisma) no está disponible: **no se presume recuperada**. Este plan se ejecuta desde GitHub y preserva `main` hasta revisión.

## Objetivo de la primera versión
Una plataforma funcional para la comunidad de xMangoSalao, con autenticación Twitch, panel de streamer, Mango Voice, chatbot de comandos, overlays y sorteos. La expansión a múltiples streamers se evaluará después de validar el MVP.

## Orden de implementación
1. **Auditoría y seguridad:** inventario de rutas, persistencia y permisos; corregir configuración de sesiones, manejo de errores y subida de archivos; agregar pruebas y CI.
2. **Entorno reproducible:** documentar Node 20, variables de entorno y persistencia; scripts de pruebas y validación; despliegue Linux.
3. **Twitch y chatbot:** conexión OAuth, tokens seguros, cliente IRC, comandos y cooldowns, reconexión y pruebas de integración.
4. **Tiempo real y OBS:** contratos de eventos, Socket.IO, controles de overlays y flujo completo de Mango Voice.
5. **Panel y comunidad:** navegación coherente, CRUD de comandos, perfiles, sorteos, Discord y solicitudes del gremio.
6. **Lanzamiento:** pruebas end-to-end, HTTPS, copias de seguridad, monitoreo y documentación.

## Criterios de aceptación por fase
- Código revisable en rama de desarrollo, sin sobrescribir `main`.
- Pruebas automatizadas o pasos de verificación reproducibles.
- Ningún secreto ni archivo `.env` comprometido.
- Sin pérdida de datos o cambios destructivos sin migración explícita.
- Registro de decisiones, pendientes y riesgos en cada entrega.

## Decisión técnica inicial
**Evolucionar primero la aplicación existente** en lugar de reescribirla de inmediato como monorepo. Una migración a Next.js/Fastify/PostgreSQL solo se realizará si sus beneficios justifican el costo y existe una estrategia de migración y pruebas.
