const express = require("express");
const path = require("path");
const multer = require("multer");
const fs = require("fs");
const { randomUUID } = require("node:crypto");
const matchesServiceToken = require("../../shared/serviceToken");
const db = require("../../database");
const { ensureAuthenticated, requireStreamer } = require("../auth/auth");
const SettingsService = require("../../services/settingsService");
const logger = require("../../services/logger");

const { getVoiceDailyLimitFromSettings } = require("../../shared/roles");
const router = express.Router();

// Usamos process.cwd() para apuntar directamente a la raíz del proyecto
const uploadDir = path.join(process.cwd(), 'uploads');

if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, uploadDir),
    filename: (req, file, cb) => cb(null, randomUUID() + ".webm")
});

const upload = multer({
    storage,
    limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 3, fieldSize: 1024 },
    fileFilter(req, file, callback) {
        if (file.mimetype === "audio/webm") return callback(null, true);
        callback(Object.assign(new Error("Formato de audio inválido"), { code: "UNSUPPORTED_AUDIO" }));
    }
});

function requirePlaybackControl(req, res, next) {
    if (matchesServiceToken(process.env.OBS_CONTROL_TOKEN, req.get("X-OBS-Token"))) return next();
    requireStreamer(req, res, next);
}

// Variable para el audio actual
let currentAudio = null;

// Configurar Socket.IO
let io;

function configureVoiceSocket(server) {
    io = server;
    io.on("connection", (socket) => {
        if (!matchesServiceToken(process.env.OBS_CONTROL_TOKEN, socket.handshake.auth.token)) return;

        socket.on("audio-started", (audio) => {
            if (!Number.isSafeInteger(audio?.id)) return;
            db.get("SELECT id, username, filename, is_anonymous FROM audios WHERE id = ? AND status = 'pending'",
                [audio.id], (err, row) => {
                    if (err || !row) return;
                    const name = row.is_anonymous ? "Anónimo" : row.username;
                    currentAudio = { ...row, username: name, display_name: name };
                    io.emit("current-audio", currentAudio);
                });
        });

        socket.on("audio-ended", () => {
            currentAudio = null;
            io.emit("current-audio", null);
        });
    });
}

// Emitir actualización de configuración
async function emitSettingsUpdate(io) {
    try {
        const volume = await SettingsService.get("volume");
        io.emit("settings-update", {
            volume: volume ? parseFloat(volume) : 1
        });
    } catch (err) {
        logger.error("VOICE", "Error en emitSettingsUpdate: " + err.message);
    }
}

// ─── Rutas ───

// Subir audio (Mango Voice)
router.post("/upload", ensureAuthenticated, upload.single("audio"), async (req, res) => {
    if (!req.file) return res.status(400).json({ error: "Falta el archivo de audio" });
    const username = req.user.display_name || req.user.login;
    const isAnonymous = req.body.isAnonymous === "true" || req.body.isAnonymous === true || req.body.is_anonymous === "1" || req.body.is_anonymous === 1;
    const filename = req.file.filename;

    try {
        const file = await fs.promises.open(req.file.path, "r");
        const header = Buffer.alloc(4);
        try {
            await file.read(header, 0, header.length, 0);
        } finally {
            await file.close();
        }
        if (!header.equals(Buffer.from("1a45dfa3", "hex"))) {
            await fs.promises.rm(req.file.path, { force: true });
            return res.status(415).json({ error: "Formato de audio inválido" });
        }

        const { twitch_id: twitchId, role } = req.user;
        const limit = await getVoiceDailyLimitFromSettings(role);
        const id = await new Promise((resolve, reject) => {
            db.run(`
                INSERT INTO audios (username, filename, is_anonymous, owner_twitch_id)
                SELECT ?, ?, ?, ?
                WHERE ? IS NULL OR COALESCE((
                    SELECT count FROM daily_voice_limits WHERE twitch_id = ? AND date = date('now')
                ), 0) < ?
            `, [isAnonymous ? "Anónimo" : username, filename, Number(isAnonymous), twitchId,
                Number.isFinite(limit) ? limit : null, twitchId, Number.isFinite(limit) ? limit : null], function (err) {
                if (err) return reject(err);
                resolve(this.changes ? this.lastID : null);
            });
        });
        if (id === null) {
            await fs.promises.rm(req.file.path, { force: true });
            return res.status(429).json({ error: `Límite diario alcanzado (${limit} por día)` });
        }
        io?.emit("queue-updated");
        res.json({ success: true, id, isAnonymous });
    } catch (err) {
        await fs.promises.rm(req.file.path, { force: true }).catch((cleanupError) => {
            logger.error("VOICE", cleanupError.message);
        });
        throw err;
    }
});

// Obtener cola de audios pendientes
router.get("/queue", (req, res) => {
    db.all(`
        SELECT id, username, filename, status, is_anonymous, created_at FROM audios
        WHERE status='pending'
        ORDER BY id ASC
    `, [], (err, rows) => {
        if (err) return res.status(500).json([]);
        const sanitized = rows.map(r => ({
            ...r,
            username: r.is_anonymous ? "Anónimo" : r.username,
            display_name: r.is_anonymous ? "Anónimo" : r.username
        }));
        res.json(sanitized);
    });
});

// Obtener siguiente audio
router.get("/next-audio", (req, res) => {
    db.get(`
        SELECT id, username, filename, status, is_anonymous, created_at FROM audios
        WHERE status='pending'
        ORDER BY id ASC
        LIMIT 1
    `, [], (err, row) => {
        if (err) return res.status(500).json({ success: false });
        if (!row) return res.json(null);
        const sanitized = {
            ...row,
            username: row.is_anonymous ? "Anónimo" : row.username,
            display_name: row.is_anonymous ? "Anónimo" : row.username
        };
        res.json(sanitized);
    });
});

// Obtener audio actual
router.get("/current-audio", (req, res) => {
    if (!currentAudio) return res.json(null);
    const isAnonymous = !!currentAudio.is_anonymous;
    const sanitized = {
        ...currentAudio,
        username: isAnonymous ? "Anónimo" : currentAudio.username,
        display_name: isAnonymous ? "Anónimo" : currentAudio.display_name
    };
    res.json(sanitized);
});

// Marcar audio como reproducido
router.post("/mark-played/:id", requirePlaybackControl, (req, res) => {
    db.run(`
        UPDATE audios SET status='played'
        WHERE id=? AND status='pending'
    `, [req.params.id], function (err) {
        if (err) return res.status(500).json({ success: false });
        if (!this.changes) return res.status(404).json({ success: false });
        io?.emit("voice:status-changed", { id: req.params.id, status: "played" });
        io?.emit("queue-updated");
        res.json({ success: true });
    });
});

// Eliminar audio (marcar como rechazado)
router.delete("/delete-audio/:id", requireStreamer, (req, res, next) => {
    db.run("UPDATE audios SET status='rejected' WHERE id=? AND status!='rejected'",
        [req.params.id], function (err) {
            if (err) return next(err);
            if (!this.changes) return res.status(404).json({ success: false });
            io?.emit("voice:status-changed", { id: req.params.id, status: "rejected" });
            io?.emit("queue-updated");
            res.json({ success: true });
        });
});

// Obtener configuración
router.get("/settings", async (req, res) => {
    res.json({ volume: Number(await SettingsService.get("volume") ?? 1) });
});

// Actualizar volumen
router.post("/set-volume", requireStreamer, async (req, res) => {
    const rawVolume = req.body?.volume;
    const volume = Number(rawVolume);
    if ((typeof rawVolume !== "number" && (typeof rawVolume !== "string" || !rawVolume.trim())) ||
        !Number.isFinite(volume) || volume < 0 || volume > 1) {
        return res.status(400).json({ error: "El volumen debe estar entre 0 y 1" });
    }
    await SettingsService.set("volume", String(volume));
    await emitSettingsUpdate(io);
    res.json({ success: true });
});

// Estadísticas de Mango Voice
router.get("/stats", (req, res) => {
    db.get(`
        SELECT 
            COUNT(*) as total,
            SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) as pending,
            SUM(CASE WHEN status='played' THEN 1 ELSE 0 END) as played
        FROM audios
    `, [], (err, row) => {
        if (err) return res.status(500).json({ total: 0, pending: 0, played: 0 });
        res.json(row);
    });
});

// Obtener límite diario del usuario autenticado
router.get("/my-limit", ensureAuthenticated, async (req, res, next) => {
    const twitchId = req.user.twitch_id;
    const today = new Date().toISOString().split("T")[0];

    const limit = await getVoiceDailyLimitFromSettings(req.user.role);
    if (limit === Infinity) {
        return res.json({ limit: "ilimitado", used: 0, remaining: "ilimitado" });
    }
    db.get("SELECT count FROM daily_voice_limits WHERE twitch_id = ? AND date = ?", [twitchId, today],
        (err, row) => {
            if (err) return next(err);
            const used = row?.count || 0;
            res.json({ limit, used, remaining: Math.max(0, limit - used) });
        });
});

// Obtener historial de audios del usuario autenticado
router.get("/my-audios", ensureAuthenticated, (req, res) => {
    db.all(`
        SELECT id, username, filename, status, is_anonymous, created_at
        FROM audios
        WHERE owner_twitch_id = ?
        ORDER BY id DESC
    `, [req.user.twitch_id], (err, rows) => {
        if (err) {
            logger.error("VOICE", "Error en my-audios: " + err.message);
            return res.status(500).json({ error: "Error al obtener historial" });
        }
        res.json(rows || []);
    });
});

module.exports = { router, configureVoiceSocket };