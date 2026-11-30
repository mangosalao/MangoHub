const express = require("express");
const db = require("../../database");
const { ensureAuthenticated } = require("../auth/auth");
const SettingsService = require("../../services/settingsService");
const logger = require("../../services/logger");
const matchesServiceToken = require("../../shared/serviceToken");

const router = express.Router();

function recordDonation(req, res, next, { userId = null, name, amount, message, status }) {
    const columns = db.legacyDonationUsername ? ", username" : "";
    const values = [userId, name, amount, message || null, status];
    if (db.legacyDonationUsername) values.push(name);
    db.run(`INSERT INTO donations (user_id, donor_name, amount, message, status${columns})
        VALUES (?, ?, ?, ?, ?${db.legacyDonationUsername ? ", ?" : ""})`, values, function (err) {
        if (err) return next(err);
        if (status === "completed") {
            req.app.locals.broadcastAlert("Nueva donación", `¡Gracias por el apoyo, ${name}!`);
            req.app.locals.announceInChat?.(`💛 ¡Gracias por la donación, ${name}!`);
        }
        res.json({ success: true, id: this.lastID });
    });
}

function validAmount(amount) {
    return (typeof amount === "number" || typeof amount === "string") &&
        Number.isFinite(Number(amount)) && Number(amount) > 0;
}

router.post("/", ensureAuthenticated, (req, res, next) => {
    const { amount, message } = req.body || {};
    if (!validAmount(amount) || (message != null && typeof message !== "string")) {
        return res.status(400).json({ error: "Donación inválida" });
    }
    recordDonation(req, res, next, { userId: req.user.user_id, name: req.user.display_name || req.user.login,
        amount: Number(amount), message, status: "pending" });
});

router.get("/my", ensureAuthenticated, (req, res, next) => {
    db.all("SELECT * FROM donations WHERE user_id = ? ORDER BY created_at DESC", [req.user.user_id], (err, rows) => {
        if (err) return next(err);
        res.json(rows);
    });
});

router.get("/recent", (req, res, next) => {
    db.all(`SELECT id, donor_name AS username, donor_name, amount, message, created_at
        FROM donations WHERE status='completed' ORDER BY created_at DESC LIMIT 10`, (err, rows) => {
        if (err) return next(err);
        res.json(rows);
    });
});

router.get("/goal", async (req, res) => {
    try {
        const title = await SettingsService.get("COMMUNITY_GOAL_TITLE") || "Meta de la Comunidad";
        const target = parseFloat(await SettingsService.get("COMMUNITY_GOAL_TARGET") || "100");
        const current = parseFloat(await SettingsService.get("COMMUNITY_GOAL_CURRENT") || "0");
        const percentage = target > 0 ? Math.min(100, Math.round((current / target) * 100)) : 0;
        res.json({ title, target, current, percentage });
    } catch (err) {
        logger.error("DONATIONS", "Error en goal: " + err.message);
        res.json({ title: "Meta de la Comunidad", target: 100, current: 0, percentage: 0 });
    }
});

router.post("/webhook", (req, res, next) => {
    if (!matchesServiceToken(process.env.DONATIONS_WEBHOOK_TOKEN, req.get("X-Donations-Token"))) {
        return res.status(401).json({ error: "No autorizado" });
    }
    const { donor_name, amount, message } = req.body || {};
    if (!validAmount(amount) ||
        (donor_name != null && typeof donor_name !== "string") ||
        (message != null && typeof message !== "string")) {
        return res.status(400).json({ error: "Donación inválida" });
    }
    recordDonation(req, res, next, { name: donor_name || "Anónimo", amount: Number(amount),
        message, status: "completed" });
});

module.exports = router;