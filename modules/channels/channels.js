const express = require("express");
const path = require("node:path");
const fs = require("node:fs/promises");
const { createAudioUpload, isWebm } = require("../../services/audioUpload");
const logger = require("../../services/logger");
const db = require("../../database");
const { ensureAuthenticated } = require("../auth/auth");
const TwitchService = require("../../services/twitchService");

const router = express.Router();
const audioDirectory = path.resolve("channel-audio");
const upload = createAudioUpload(audioDirectory);
const currencies = new Set(Intl.supportedValuesOf("currency"));

function channelSettings(user, settings = {}) {
    return {
        display_name: user.display_name || user.login,
        login: user.login,
        public_path: `/canal/${user.twitch_id}`,
        published: Boolean(settings.twitch_id),
        paypal_email: settings.paypal_email || "",
        paypal_handle: settings.paypal_handle || "",
        currency: settings.currency || ""
    };
}

router.get("/mine", ensureAuthenticated, (req, res, next) => {
    res.set("Cache-Control", "no-store");
    db.get("SELECT twitch_id, paypal_email, paypal_handle, currency FROM streamer_channels WHERE twitch_id = ?",
        [req.user.twitch_id], (err, row) => {
            if (err) return next(err);
            res.json(channelSettings(req.user, row));
        });
});

router.put("/mine", ensureAuthenticated, (req, res, next) => {
    res.set("Cache-Control", "no-store");
    const { paypal_email = "", paypal_handle = "", currency = "" } = req.body || {};
    if ([paypal_email, paypal_handle, currency].some(field => typeof field !== "string")) {
        return res.status(400).json({ error: "Configuración de donaciones inválida" });
    }
    const email = paypal_email.trim();
    const handle = paypal_handle.trim();
    const code = currency.trim().toUpperCase();
    if ((email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) ||
        (handle && !/^[a-z0-9]{1,20}$/i.test(handle)) || (code && !currencies.has(code))) {
        return res.status(400).json({ error: "Revisa el correo, el usuario de PayPal.Me y el código de moneda" });
    }

    db.get(`
        INSERT INTO streamer_channels (twitch_id, paypal_email, paypal_handle, currency)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(twitch_id) DO UPDATE SET paypal_email = excluded.paypal_email,
            paypal_handle = excluded.paypal_handle, currency = excluded.currency
        RETURNING twitch_id, paypal_email, paypal_handle, currency
    `, [req.user.twitch_id, email, handle, code], (err, row) => {
        if (err) return next(err);
        res.json(channelSettings(req.user, row));
    });
});

router.get("/mine/live", ensureAuthenticated, async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
        res.json(await TwitchService.getChannelLive(req.user.twitch_id));
    } catch {
        res.status(502).json({ error: "No pudimos consultar el directo en Twitch" });
    }
});

router.get("/public/:id", (req, res, next) => {
    if (!/^\d{1,24}$/.test(req.params.id)) return res.sendStatus(404);
    db.get(`
        SELECT u.login, u.display_name, c.paypal_handle, c.currency
        FROM streamer_channels c JOIN users u ON u.twitch_id = c.twitch_id
        WHERE c.twitch_id = ?
    `, [req.params.id], (err, row) => {
        if (err) return next(err);
        if (!row) return res.status(404).json({ error: "Canal no publicado" });
        res.json({
            login: row.login,
            display_name: row.display_name || row.login,
            paypal_url: row.paypal_handle ? `https://www.paypal.me/${row.paypal_handle}` : null,
            currency: row.paypal_handle ? row.currency : ""
        });
    });
});

router.get("/mine/audio", ensureAuthenticated, (req, res, next) => {
    res.set("Cache-Control", "no-store");
    db.all(`SELECT id, sender_name, created_at FROM streamer_audio WHERE channel_id = ?
        ORDER BY id DESC LIMIT 30`, [req.user.twitch_id], (err, rows) => {
        if (err) return next(err);
        res.json(rows);
    });
});

router.get("/mine/audio/:id", ensureAuthenticated, (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    db.get("SELECT filename FROM streamer_audio WHERE id = ? AND channel_id = ?",
        [req.params.id, req.user.twitch_id], (err, row) => {
            if (err) return next(err);
            if (!row) return res.sendStatus(404);
            res.type("audio/webm").sendFile(row.filename, { root: audioDirectory, cacheControl: false });
        });
});

function requirePublishedChannel(req, res, next) {
    db.get("SELECT twitch_id FROM streamer_channels WHERE twitch_id = ?", [req.params.id], (err, row) => {
        if (err) return next(err);
        if (!row) return res.status(404).json({ error: "Canal no publicado" });
        next();
    });
}

router.post("/public/:id/audio", ensureAuthenticated, requirePublishedChannel, upload.single("audio"),
    async (req, res) => {
        if (!req.file) return res.status(400).json({ error: "Selecciona un archivo de audio" });
        let keepFile = false;
        try {
            if (!(await isWebm(req.file.path))) {
                return res.status(415).json({ error: "Formato de audio inválido" });
            }
            const row = await new Promise((resolve, reject) => {
                db.get(`INSERT INTO streamer_audio (channel_id, sender_id, sender_name, filename)
                    VALUES (?, ?, ?, ?)
                    ON CONFLICT (channel_id, sender_id, submitted_date) DO NOTHING RETURNING id`,
                [req.params.id, req.user.twitch_id, req.user.display_name || req.user.login, req.file.filename],
                (err, audio) => err ? reject(err) : resolve(audio));
            });
            if (!row) return res.status(429).json({ error: "Ya enviaste un audio a este canal hoy" });
            keepFile = true;
            res.status(201).json({ id: row.id });
        } finally {
            if (!keepFile) {
                await fs.rm(req.file.path, { force: true }).catch(error => logger.error("CHANNELS", error.message));
            }
        }
    }
);

module.exports = router;
