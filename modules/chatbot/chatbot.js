const express = require("express");
const tls = require("node:tls");
const db = require("../../database");
const { requireStreamer } = require("../auth/auth");
const logger = require("../../services/logger");

const router = express.Router();
router.use(requireStreamer);
const { namePattern, createChatResponder } = require("./responder");
const { createChatOutbound } = require("./outbound");

router.get("/commands", (req, res, next) => {
    db.all("SELECT name, reply FROM chat_commands ORDER BY name", (err, commands) => {
        if (err) return next(err);
        res.json({ commands, status: req.app.locals.chatbotStatus });
    });
});

router.put("/commands/:name", (req, res, next) => {
    const name = req.params.name.toLowerCase();
    const reply = typeof req.body?.reply === "string" ? req.body.reply.trim() : "";
    if (!namePattern.test(name) || !reply || Buffer.byteLength(reply) > 400 ||
        reply.startsWith("/") || /[\x00-\x1f\x7f]/.test(reply)) {
        return res.status(400).json({ error: "Usa un comando como !reglas y texto de hasta 400 bytes sin saltos de línea" });
    }
    db.run(`INSERT INTO chat_commands (name, reply) VALUES (?, ?)
        ON CONFLICT(name) DO UPDATE SET reply = excluded.reply`, [name, reply], (err) => {
        if (err) return next(err);
        res.json({ name, reply });
    });
});

router.delete("/commands/:name", (req, res, next) => {
    db.run("DELETE FROM chat_commands WHERE name = ?", [req.params.name.toLowerCase()], (err) => {
        if (err) return next(err);
        res.sendStatus(204);
    });
});

function startChatbot(app) {
    const { TWITCH_BOT_LOGIN: login, TWITCH_BOT_TOKEN: rawToken, TWITCH_BOT_CHANNEL: channel } = process.env;
    const token = rawToken?.replace(/^oauth:/, "");
    app.locals.chatbotStatus = "disabled";
    if (!login && !rawToken && !channel) return;
    if (!/^[a-z0-9_]{1,25}$/.test(login || "") || !/^[a-z0-9_]{1,25}$/.test(channel || "") ||
        !/^[a-zA-Z0-9]+$/.test(token || "")) {
        app.locals.chatbotStatus = "invalid_config";
        logger.warn("CHATBOT", "Revisa las variables TWITCH_BOT_LOGIN, TWITCH_BOT_TOKEN y TWITCH_BOT_CHANNEL");
        return;
    }

    const outbound = createChatOutbound(channel);
    app.locals.announceInChat = (message) => outbound.announce(message);
    const respond = createChatResponder(login, channel, name => new Promise((resolve, reject) => {
        db.get("SELECT reply FROM chat_commands WHERE name = ?", [name],
            (err, row) => err ? reject(err) : resolve(row?.reply));
    }), outbound);
    let retryDelay = 5000;

    function connect() {
        app.locals.chatbotStatus = "connecting";
        const host = "irc.chat.twitch.tv";
        const socket = tls.connect({ host, port: 6697, servername: host });
        let buffer = "";
        let authenticated = false;
        let joined = false;
        let rejected = false;
        const send = (line) => {
            if (socket.destroyed || !socket.writable) return false;
            socket.write(line + "\r\n");
            return true;
        };

        socket.setEncoding("utf8");
        socket.setTimeout(360000, () => socket.destroy());
        const joinTimeout = setTimeout(() => socket.destroy(), 20000);
        socket.once("secureConnect", () => {
            send(`PASS oauth:${token}`);
            send(`NICK ${login}`);
        });
        socket.on("data", (chunk) => {
            buffer += chunk;
            if (Buffer.byteLength(buffer) > 65536) return socket.destroy();
            const lines = buffer.split("\r\n");
            buffer = lines.pop();
            for (const line of lines) {
                if (line.startsWith("PING ")) send("PONG " + line.slice(5));
                else if (!authenticated && /^:\S+ 001 /.test(line)) {
                    authenticated = true;
                    send(`JOIN #${channel}`);
                } else if (!authenticated && /^:\S+ NOTICE \* :(Login authentication failed|Improperly formatted auth)/i.test(line)) {
                    rejected = true;
                    app.locals.chatbotStatus = "auth_error";
                    socket.destroy();
                } else if (line === ":tmi.twitch.tv RECONNECT") {
                    socket.destroy();
                } else if (authenticated && !joined && /^:\S+ 366 /.test(line)) {
                    clearTimeout(joinTimeout);
                    joined = true;
                    outbound.attach(send);
                    retryDelay = 5000;
                    app.locals.chatbotStatus = "connected";
                } else if (joined) {
                    respond(line).catch(() => logger.error("CHATBOT", "No se pudo consultar el comando"));
                }
            }
        });
        socket.on("error", () => logger.warn("CHATBOT", "Se interrumpió la conexión con Twitch"));
        socket.once("close", () => {
            outbound.detach();
            clearTimeout(joinTimeout);
            if (rejected) return;
            app.locals.chatbotStatus = "reconnecting";
            setTimeout(connect, retryDelay);
            retryDelay = Math.min(retryDelay * 2, 60000);
        });
    }
    connect();
}

module.exports = { router, startChatbot };
