require("dotenv").config();

const express = require("express");
const path = require("path");
const http = require("http");
const { Server } = require("socket.io");
const session = require("express-session");
const passport = require("passport");
const production = process.env.NODE_ENV === "production";
const secret = process.env.SESSION_SECRET;
if (!secret || Buffer.byteLength(secret) < 32) {
    throw new Error("SESSION_SECRET debe tener al menos 32 bytes");
}

const db = require("./database");
const SQLiteSessionStore = require("./services/sessionStore");
const UserService = require("./services/userService");


// Módulos
const channelsModule = require("./modules/channels/channels");
const authModule = require("./modules/auth/auth");
const mangoVoice = require("./modules/mango-voice/mango-voice");
const profileModule = require("./modules/profile/profile");
const donationsModule = require("./modules/donations/donations");
const discordModule = require("./modules/discord/discord");
const guildModule = require("./modules/guild/guild");
const streamerPanel = require("./modules/streamer-panel/streamer-panel");
const settingsModule = require("./modules/settings/settings");
const chatbotModule = require("./modules/chatbot/chatbot");
const alertsModule = require("./modules/alerts/alerts");
const giveawaysModule = require("./modules/giveaways/giveaways");

const logger = require("./services/logger");

const app = express();
app.disable("x-powered-by");
if (process.env.TRUST_PROXY) app.set("trust proxy", process.env.TRUST_PROXY);
app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    next();
});
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;

// ─── Configuración de sesión y passport ───
const store = new SQLiteSessionStore(db);
app.use(
    session({
        secret,
        store,
        cookie: { httpOnly: true, sameSite: "lax", secure: production, maxAge: 86400000 },
        resave: false,
        saveUninitialized: false
    })
);

// Configurar autenticación Twitch ANTES de inicializar passport
authModule.configureAuth();
logger.info("SERVER", "Estrategias de autenticación configuradas");

app.use(passport.initialize());
logger.info("SERVER", "passport.initialize() ejecutado");
app.use(passport.session());
logger.info("SERVER", "passport.session() ejecutado");

// ─── Archivos estáticos ───
app.use(express.static("public"));
app.use("/admin", authModule.requireStreamer, express.static("admin"));
app.use("/overlay", express.static("overlay"));
app.use("/uploads", express.static("uploads"));

// ─── Parseo de JSON ───
app.use(express.json());

// ─── Rutas de autenticación ───
app.use("/auth", authModule.router);
app.use("/api/channels", channelsModule);

app.get("/mi-canal", (req, res) => {
    if (!req.isAuthenticated()) return res.redirect("/auth/twitch");
    res.set("Cache-Control", "no-store");
    res.sendFile(path.join(__dirname, "views", "my-channel.html"));
});

app.get("/canal/:id", (req, res, next) => {
    if (!/^\d{1,24}$/.test(req.params.id)) return next();
    res.sendFile(path.join(__dirname, "views", "public-channel.html"));
});

// ─── GET /api/me - Perfil del usuario autenticado ───
app.get("/api/me", authModule.ensureAuthenticated, async (req, res) => {
    try {
        const user = await UserService.getProfile(req.user.twitch_id);
        if (!user) {
            return res.status(404).json({ error: "Usuario no encontrado" });
        }
        res.json(user);
    } catch (err) {
        logger.error("SERVER", "Error en /api/me: " + err.message);
        res.status(500).json({ error: "Error al obtener perfil" });
    }
});

// ─── Rutas de perfil ───
app.use("/api/profile", profileModule);

// ─── Rutas de Mango Voice ───
app.use("/api/voice", mangoVoice.router);

// ─── Rutas de donaciones ───
app.use("/api/donations", donationsModule);

// ─── Rutas de Discord ───
app.use("/api/discord", discordModule);

// ─── Rutas del gremio ───
app.use("/api/guild", guildModule);

// ─── Rutas del panel de streamer ───
app.use("/api/streamer", streamerPanel);

// ─── Rutas de configuración ───
app.use("/api/settings", settingsModule);

// ─── Rutas de sorteos ───
app.use("/api/giveaways", giveawaysModule);
app.use("/api/alerts", alertsModule.router);
app.use("/api/chatbot", chatbotModule.router);
alertsModule.configureAlerts(app, io);

// ─── SPA: servir index.html para todas las rutas del frontend ───
app.use((req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    if (req.path.startsWith("/api/") || req.path.startsWith("/auth/") || req.path.startsWith("/admin/") || req.path.startsWith("/overlay/") || req.path.startsWith("/uploads/") || req.path.startsWith("/socket.io/") || req.path === "/favicon.ico") {
        return next();
    }
    res.sendFile(path.join(__dirname, "public", "index.html"));
});

// ─── Configurar Socket.IO para Mango Voice ───
mangoVoice.configureVoiceSocket(io);

app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const status = err.code === "LIMIT_FILE_SIZE" ? 413 :
        err.code === "UNSUPPORTED_AUDIO" ? 415 :
        err.name === "MulterError" ? 400 :
        err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) logger.error("SERVER", err.message);
    res.status(status).json({ error: status === 500 ? "Error interno" : "Solicitud inválida" });
});

Promise.all([db.ready, store.ready]).then(() => {
    server.listen(PORT, () => {
        chatbotModule.startChatbot(app);
        logger.info("SERVER", `Mango Hub iniciado en http://localhost:${server.address().port}`);
    });
}).catch((err) => {
    logger.error("SERVER", "Error al preparar SQLite: " + err.message);
    process.exitCode = 1;
});

server.on("error", (err) => {
    logger.error("SERVER", "Error al iniciar servidor: " + err.message);
    process.exitCode = 1;
});
