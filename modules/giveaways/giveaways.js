const express = require("express");
const db = require("../../database");
const { ensureAuthenticated, requireRole, requireStreamer } = require("../auth/auth");
const { ROLES } = require("../../shared/roles");

const router = express.Router();
const activeId = "(SELECT id FROM giveaways WHERE status = 'active' ORDER BY created_at DESC, id DESC LIMIT 1)";

router.get("/active", ensureAuthenticated, (req, res, next) => {
    db.all(`
        SELECT g.id, g.title, g.description, g.status, g.winner_name, g.created_at,
            EXISTS (SELECT 1 FROM giveaway_entries WHERE giveaway_id = g.id AND user_id = ?) AS entered,
            (SELECT COUNT(*) FROM giveaway_entries WHERE giveaway_id = g.id) AS participant_count
        FROM giveaways g
        WHERE g.id = ${activeId} OR g.id IN (
            SELECT id FROM giveaways WHERE status = 'completed' ORDER BY created_at DESC, id DESC LIMIT 20
        )
        ORDER BY g.created_at DESC, g.id DESC
    `, [req.user.user_id], (err, rows) => {
        if (err) return next(err);
        const giveaway = rows.find(row => row.status === "active");
        const past_winners = rows.filter(row => row.status === "completed").map(row => ({
            id: row.id, title: row.title, winner_name: row.winner_name, created_at: row.created_at
        }));
        if (!giveaway) return res.json({ active: false, past_winners });
        const { entered, participant_count, ...details } = giveaway;
        res.json({ active: true, giveaway: details, has_entered: Boolean(entered),
            participant_count, past_winners });
    });
});

function requestedId(req, res, next) {
    const id = req.body?.giveaway_id;
    if (id !== undefined && (!Number.isSafeInteger(id) || id < 1)) {
        return res.status(400).json({ error: "ID de sorteo inválido" });
    }
    next();
}

router.post("/enter", requireRole(ROLES.SUBSCRIBER, ROLES.STREAMER), requestedId, (req, res, next) => {
    const id = req.body?.giveaway_id ?? null;
    db.get(`
        INSERT INTO giveaway_entries (giveaway_id, user_id)
        SELECT id, ? FROM giveaways WHERE id = ${activeId} AND (? IS NULL OR id = ?)
        ON CONFLICT (giveaway_id, user_id) DO UPDATE SET user_id = excluded.user_id
        RETURNING giveaway_id
    `, [req.user.user_id, id, id], (err, entry) => {
        if (err) return next(err);
        if (!entry) return res.status(404).json({ error: "El sorteo ya no está abierto" });
        res.json({ success: true, giveaway_id: entry.giveaway_id });
    });
});

router.post("/create", requireStreamer, (req, res, next) => {
    const { title, description = "" } = req.body || {};
    if (typeof title !== "string" || !title.trim() || title.trim().length > 100 ||
        typeof description !== "string" || description.trim().length > 1000) {
        return res.status(400).json({ error: "Ingresa un título de hasta 100 caracteres y reglas de hasta 1000" });
    }
    db.get(`
        INSERT INTO giveaways (title, description, status)
        SELECT ?, ?, 'active' WHERE ${activeId} IS NULL
        RETURNING id
    `, [title.trim(), description.trim()], (err, giveaway) => {
        if (err) return next(err);
        if (!giveaway) return res.status(409).json({ error: "Ya hay un sorteo activo" });
        res.json({ success: true, id: giveaway.id });
    });
});

router.post("/pick-winner", requireStreamer, requestedId, (req, res, next) => {
    const id = req.body?.giveaway_id ?? null;
    db.get(`
        WITH winner AS MATERIALIZED (
            SELECT e.giveaway_id, u.id, COALESCE(NULLIF(u.display_name, ''), u.login) AS name
            FROM giveaway_entries e JOIN users u ON u.id = e.user_id
            WHERE e.giveaway_id = ${activeId} AND (? IS NULL OR e.giveaway_id = ?)
            ORDER BY RANDOM() LIMIT 1
        )
        UPDATE giveaways
        SET status = 'completed', winner_id = (SELECT id FROM winner), winner_name = (SELECT name FROM winner)
        WHERE status = 'active' AND id = (SELECT giveaway_id FROM winner)
        RETURNING id, title, winner_name
    `, [id, id], (err, giveaway) => {
        if (err) return next(err);
        if (!giveaway) return res.status(404).json({ error: "El sorteo ya no está abierto o no tiene participantes" });
        req.app.locals.broadcastAlert("Ganador del sorteo", `${giveaway.winner_name} · ${giveaway.title}`);
        req.app.locals.announceInChat?.(`🎉 ¡${giveaway.winner_name} ganó el sorteo «${giveaway.title}»! ¡Felicidades!`);
        res.json({ success: true, winner_name: giveaway.winner_name, giveaway_id: giveaway.id });
    });
});

router.get("/count", ensureAuthenticated, (req, res, next) => {
    db.get(`SELECT COUNT(*) AS count FROM giveaway_entries WHERE giveaway_id = ${activeId}`, (err, row) => {
        if (err) return next(err);
        res.json(row);
    });
});

module.exports = router;
