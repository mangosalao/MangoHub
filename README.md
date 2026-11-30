# 🥭 Mango Hub

**Plataforma oficial de la comunidad de Twitch de xMangoSalao**

Mango Hub es un sistema modular que integra múltiples servicios para la comunidad, incluyendo envío de audios (Mango Voice), donaciones, Discord, y gestión de gremio.

## 📋 Módulos

| Módulo | Descripción |
|--------|-------------|
| **Perfil** | Información y estadísticas personales del usuario |
| **Mango Voice** | Envío de audios al streamer (antes Voice Donations) |
| **Donaciones** | Sistema de donaciones vía PayPal |
| **Sorteos** | Inscripción para suscriptores, elección de ganador e historial |
| **Chatbot** | Comandos de Twitch para un canal, configurables desde el panel |
| **Alertas** | Overlay de OBS con prueba manual y anuncio de ganadores |
| **Discord** | Enlace al Discord oficial de la comunidad |
| **Gremio Mango Born** | Solicitud de ingreso al gremio oficial |
| **Panel Streamer** | Administración completa del sistema (solo STREAMER) |

## 🎭 Roles

| Rol | Permisos |
|-----|----------|
| **FOLLOWER** | 1 Mango Voice/día, donaciones, Discord, solicitar gremio |
| **SUBSCRIBER** | Mango Voice ilimitados, donaciones, Discord, contacto directo, solicitar gremio |
| **STREAMER** | Acceso completo, administración, estadísticas |

## 🚀 Inicio rápido

1. Instalar dependencias:
```bash
npm ci
```

2. Configurar variables de entorno en `.env`:
```
TWITCH_CLIENT_ID=tu_client_id
TWITCH_CLIENT_SECRET=tu_client_secret
SESSION_SECRET=secreto_aleatorio_de_al_menos_32_bytes
BASE_URL=http://localhost:3000
```

3. Iniciar el servidor:
```bash
npm start
```

4. Abrir en el navegador:
```
http://localhost:3000
```

Usa Node 20 (20.17 o posterior dentro de esa versión) y ejecuta `npm test` para validar cambios. Consulta [la auditoría de fase 1](docs/PHASE-1.md) para configurar HTTPS, OBS y persistencia.

## Canales de la comunidad

Después de iniciar sesión con Twitch, `/mi-canal` abre el dashboard de tu cuenta. Muestra espectadores, categoría e inicio del directo cuando Twitch indica que estás en línea. Guarda los ajustes para publicar la URL estable `/canal/<id-de-twitch>`. Solo el propietario autenticado puede leer o editar la configuración de su cuenta.

Puedes guardar el correo de PayPal de forma privada, una moneda preferida y, si tienes uno, un usuario de PayPal.Me para mostrar un botón de donación. PayPal procesa ese pago fuera de MangoHub y determina la moneda disponible. El botón público no expone el correo ni registra el pago como confirmado en MangoHub.

En tu página pública, los espectadores pueden iniciar sesión con Twitch y subir un archivo WebM de hasta 5 MiB por día UTC. El propietario escucha los últimos 30 audios desde su dashboard. En los respaldos incluye la base de datos y `channel-audio/`. Estos audios son privados y van a la bandeja del canal que recibe el archivo.

Esta entrega mantiene operativa la comunidad existente de xMangoSalao. El historial de audiencia, el overlay por canal y la separación de sorteos, chatbot, alertas y pagos confirmados siguen pendientes.

## Alertas y sorteos en OBS

Agrega `https://tu-dominio/overlay/alerts.html` como fuente de navegador en OBS. Desde **Panel Streamer → Alertas de OBS** puedes abrir el overlay en otra pestaña y enviar una prueba. El overlay debe estar abierto para recibirla.

Al elegir un ganador, MangoHub guardará el resultado y mostrará el nombre público y el premio en el overlay. Se permite abrir un sorteo nuevo cuando se haya cerrado el actual. Los sorteos activos preexistentes se atienden del más reciente al más antiguo.

## Chatbot de Twitch

En **Panel Streamer → Gestionar comandos del chatbot** puedes guardar, editar y eliminar respuestas como `!reglas`. Los comandos quedan en SQLite aunque el bot esté desconectado.

Para conectar al bot, configura `TWITCH_BOT_LOGIN` y `TWITCH_BOT_CHANNEL` con los nombres de usuario en minúsculas y `TWITCH_BOT_TOKEN` con un token de usuario de la cuenta del bot que incluya `chat:read` y `chat:edit`. Reinicia MangoHub. El bot se conecta por IRC con TLS al canal configurado y envía como máximo una respuesta cada 3 segundos. Si Twitch rechaza las credenciales, actualiza el token y reinicia. Consulta [IRC de Twitch](https://dev.twitch.tv/docs/chat/irc/) para los permisos y el transporte.

En el chat público, la misma cuenta del bot anuncia al ganador del sorteo y agradece las donaciones que el webhook autorizado registra como completadas. El agradecimiento publica el nombre del donante y omite el importe y el mensaje de la donación. La prueba manual aparece en OBS. Los anuncios de chat se envían en vivo cuando el bot está conectado y comparten el límite de envío con los comandos.

## 🏗️ Arquitectura

```
Mango Hub
├── server.js              # Punto de entrada principal
├── database.js            # Base de datos SQLite
├── modules/
│   ├── auth/              # Autenticación Twitch OAuth
│   ├── profile/           # Perfil de usuario
│   ├── mango-voice/       # Sistema de audios
│   ├── donations/         # Donaciones
│   ├── discord/           # Integración Discord
│   ├── guild/             # Gremio Mango Born
│   └── streamer-panel/    # Panel de administración
├── public/
│   ├── index.html         # Dashboard principal
│   ├── style.css          # Estilos globales
│   ├── modules/           # Páginas de cada módulo
│   └── recorder.js        # Grabador de audio
├── admin/                 # Panel del streamer
├── overlay/               # Overlay para OBS
└── uploads/               # Archivos de audio subidos
```

## 🔧 API Endpoints

### Autenticación
- `GET /auth/twitch` - Iniciar sesión con Twitch
- `GET /auth/twitch/callback` - Callback de Twitch OAuth
- `GET /auth/profile` - Obtener perfil del usuario autenticado
- `POST /auth/logout` - Cerrar sesión

### Mango Voice
- `POST /api/voice/upload` - Subir audio
- `GET /api/voice/queue` - Obtener cola de audios
- `GET /api/voice/next-audio` - Siguiente audio en cola
- `GET /api/voice/current-audio` - Audio reproduciéndose
- `POST /api/voice/mark-played/:id` - Marcar como reproducido
- `DELETE /api/voice/delete-audio/:id` - Eliminar audio
- `GET /api/voice/settings` - Obtener configuración
- `POST /api/voice/set-volume` - Actualizar volumen
- `GET /api/voice/stats` - Estadísticas

### Perfil
- `GET /api/profile/` - Perfil completo
- `GET /api/profile/stats` - Estadísticas personales

### Donaciones
- `POST /api/donations/` - Registrar donación
- `GET /api/donations/my` - Mis donaciones
- `GET /api/donations/recent` - Donaciones recientes

### Discord
- `GET /api/discord/invite` - Enlace de invitación
- `GET /api/discord/join` - Redirigir al Discord

### Gremio
- `POST /api/guild/request` - Solicitar ingreso
- `GET /api/guild/my-request` - Estado de solicitud
- `GET /api/guild/info` - Información del gremio

### Panel Streamer (solo STREAMER)
- `GET /api/streamer/stats` - Estadísticas completas
- `GET /api/streamer/users` - Lista de usuarios
- `POST /api/streamer/users/role` - Actualizar rol
- `GET /api/streamer/queue` - Cola completa
- `GET /api/streamer/donations` - Todas las donaciones
- `GET /api/streamer/guild-requests` - Solicitudes del gremio
- `POST /api/streamer/guild-requests/:id` - Aprobar/rechazar solicitud

## 📦 Tecnologías

- **Backend:** Node.js, Express, Passport.js
- **Autenticación:** Twitch OAuth (passport-twitch-new)
- **Base de datos:** SQLite3
- **Tiempo real:** Socket.IO
- **Frontend:** HTML, CSS, JavaScript vanilla