const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { createHmac, randomBytes } = require("node:crypto");
const fs = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { test } = require("node:test");
const sqlite = require("sqlite3");
const { io } = require("socket.io-client");

const secret = randomBytes(32).toString("hex");
const obsToken = randomBytes(32).toString("hex");
const webhookToken = randomBytes(32).toString("hex");
const serverPath = path.resolve(__dirname, "../server.js");

function run(db, sql, values = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, values, (err) => err ? reject(err) : resolve());
    });
}

function signedSession(sid) {
    const signature = createHmac("sha256", secret).update(sid).digest("base64").replace(/=+$/, "");
    return "connect.sid=" + encodeURIComponent(`s:${sid}.${signature}`);
}

async function startServer(cwd) {
    const server = spawn(process.execPath, ["--require", path.join(cwd, "fake-twitch.cjs"), serverPath], {
        cwd,
        env: { ...process.env, SESSION_SECRET: secret, OBS_CONTROL_TOKEN: obsToken,
            DONATIONS_WEBHOOK_TOKEN: webhookToken, TWITCH_CLIENT_ID: "test", TWITCH_CLIENT_SECRET: "test",
            TWITCH_BOT_LOGIN: "mangobot", TWITCH_BOT_TOKEN: "fakeToken", TWITCH_BOT_CHANNEL: "canal",
            BASE_URL: "http://localhost:3000", NODE_ENV: "test", PORT: "0", MANGOHUB_DB_PATH: "test.db" }
    });
    const exited = once(server, "exit");
    const ready = new Promise((resolve, reject) => {
        let log = "";
        const capture = (chunk) => {
            log += chunk;
            const address = log.match(/Mango Hub iniciado en http:\/\/localhost:(\d+)/);
            if (address) resolve(`http://127.0.0.1:${address[1]}`);
        };
        server.stdout.on("data", capture);
        server.stderr.on("data", capture);
        exited.then(() => reject(new Error(log || "El servidor se cerró durante el arranque")), reject);
    });
    return {
        address: await ready,
        async stop() {
            server.kill();
            await exited;
        }
    };
}

test("fase 1: HTTP, Socket.IO, SQLite y migración", { timeout: 15000 }, async (t) => {
    const dir = await fs.mkdtemp(path.join(tmpdir(), "mangohub-"));
    await fs.writeFile(path.join(dir, "fake-twitch.cjs"), `
        const tls = require("node:tls");
        const { EventEmitter } = require("node:events");
        const fs = require("node:fs");
        tls.connect = () => {
            const socket = new EventEmitter();
            socket.writable = true;
            socket.setEncoding = () => {};
            socket.setTimeout = () => {};
            socket.write = (line) => {
                if (line.startsWith("NICK ")) socket.emit("data", ":tmi.twitch.tv 001 mangobot :Welcome\\r\\n");
                if (line.startsWith("JOIN ")) socket.emit("data", ":tmi.twitch.tv 366 mangobot #canal :End\\r\\n");
                if (line.startsWith("PRIVMSG ")) fs.appendFileSync("twitch-chat.log", line);
            };
            setImmediate(() => socket.emit("secureConnect"));
            return socket;
        };
    `);
    const db = new sqlite.Database(path.join(dir, "test.db"));
    let server;
    t.after(async () => {
        await server?.stop();
        await new Promise((resolve, reject) => db.close((err) => err ? reject(err) : resolve()));
        await fs.rm(dir, { recursive: true, force: true });
    });
    await run(db, "CREATE TABLE settings (key TEXT UNIQUE, value TEXT NOT NULL)");
    await run(db, "INSERT INTO settings VALUES ('volume', '0.25')");
    server = await startServer(dir);
    const request = (route, options) => fetch(server.address + route, { redirect: "manual", ...options });

    await t.test("OAuth usa state y una cookie de sesión HttpOnly y SameSite", async () => {
        const response = await request("/auth/twitch");
        assert.equal(response.status, 302);
        assert.ok(new URL(response.headers.get("location")).searchParams.get("state"));
        const cookie = response.headers.get("set-cookie");
        assert.match(cookie, /HttpOnly/i);
        assert.match(cookie, /SameSite=Lax/i);
    });

    await t.test("las escrituras HTTP requieren permiso o el token de su servicio", async () => {
        for (const [route, method] of [
            ["/api/voice/mark-played/1", "POST"], ["/api/voice/delete-audio/1", "DELETE"],
            ["/api/voice/set-volume", "POST"], ["/api/voice/upload", "POST"],
            ["/api/donations/webhook", "POST"], ["/admin/admin.html", "GET"]
        ]) assert.equal((await request(route, { method })).status, 401, route);
        assert.equal((await request("/api/voice/mark-played/999", {
            method: "POST", headers: { "X-OBS-Token": obsToken }
        })).status, 404);
        assert.equal((await request("/api/voice/set-volume", {
            method: "POST", headers: { "X-OBS-Token": obsToken }
        })).status, 401);
        assert.equal((await request("/api/donations/webhook", {
            method: "POST", headers: { "X-Donations-Token": webhookToken, "Content-Type": "application/json" },
            body: JSON.stringify({ amount: 5, donor_name: "Prueba" })
        })).status, 200);
        assert.match(await fs.readFile(path.join(dir, "twitch-chat.log"), "utf8"), /PRIVMSG #canal :.*Gracias por la donación, Prueba/);
    });

    await run(db, "INSERT INTO users (twitch_id, login, role) VALUES ('123', 'tester', 'STREAMER')");
    const expires = Date.now() + 3600000;
    const sid = "test-session";
    await run(db, "INSERT INTO http_sessions VALUES (?, ?, ?)", [sid, JSON.stringify({
        cookie: { expires: new Date(expires), originalMaxAge: 3600000 },
        passport: { user: "123" }
    }), expires]);
    const cookie = signedSession(sid);

    await t.test("se conservan la configuración antigua y la sesión al reiniciar, y los permisos se recargan", async () => {
        await server.stop();
        server = await startServer(dir);
        assert.deepEqual(await (await request("/api/voice/settings")).json(), { volume: 0.25 });
        const setVolume = () => request("/api/voice/set-volume", {
            method: "POST", headers: { cookie, "Content-Type": "application/json" },
            body: JSON.stringify({ volume: 0 })
        });
        assert.equal((await setVolume()).status, 200);
        assert.deepEqual(await (await request("/api/voice/settings")).json(), { volume: 0 });
        await run(db, "UPDATE users SET role = 'FOLLOWER' WHERE twitch_id = '123'");
        assert.equal((await setVolume()).status, 403);
    });

    let audioId;
    await t.test("subidas inválidas y simultáneas, autor persistente y cuota diaria", async () => {
        const upload = (bytes) => {
            const body = new FormData();
            body.append("username", "impersonado");
            body.append("audio", new Blob([Uint8Array.from(bytes)], { type: "audio/webm" }), "voice.webm");
            return request("/api/voice/upload", { method: "POST", headers: { cookie }, body });
        };
        const missing = new FormData();
        missing.append("username", "impersonado");
        assert.equal((await request("/api/voice/upload", { method: "POST", headers: { cookie }, body: missing })).status, 400);
        assert.equal((await upload([1, 2, 3, 4])).status, 415);
        const responses = await Promise.all([upload([26, 69, 223, 163]), upload([26, 69, 223, 163])]);
        assert.deepEqual(responses.map(response => response.status).sort(), [200, 429]);
        audioId = (await responses.find(response => response.ok).json()).id;
        const history = await (await request("/api/voice/my-audios", { headers: { cookie } })).json();
        assert.equal(history.length, 1);
        assert.equal(history[0].username, "tester");
        assert.equal((await fs.readdir(path.join(dir, "uploads"))).length, 1);
    });

    await t.test("Socket.IO ignora órdenes sin token y emite la identidad de SQLite", async () => {
        const viewer = io(server.address, { reconnection: false });
        const obs = io(server.address, { auth: { token: obsToken }, reconnection: false });
        try {
            await Promise.all([once(viewer, "connect"), once(obs, "connect")]);
            viewer.emit("audio-started", { id: audioId, username: "impersonado" });
            await new Promise(resolve => setTimeout(resolve, 100));
            assert.equal(await (await request("/api/voice/current-audio")).json(), null);
            const broadcast = once(viewer, "current-audio", { signal: AbortSignal.timeout(2000) });
            obs.emit("audio-started", { id: audioId, username: "impersonado" });
            const [audio] = await broadcast;
            assert.equal(audio.username, "tester");
            const response = await request(`/api/voice/mark-played/${audioId}`, {
                method: "POST", headers: { "X-OBS-Token": obsToken }
            });
            assert.equal(response.status, 200);
        } finally {
            viewer.close();
            obs.close();
        }
    });

    await t.test("sorteos simultáneos, participación única, ganador y alertas de OBS", async () => {
        const post = (route, body, authorized = true) => request(route, {
            method: "POST",
            headers: { ...(authorized ? { cookie } : {}), "Content-Type": "application/json" },
            body: JSON.stringify(body)
        });
        assert.equal((await post("/api/alerts/test", {}, false)).status, 401);
        assert.equal((await post("/api/alerts/test", {})).status, 403);

        await run(db, "UPDATE users SET role = 'STREAMER' WHERE twitch_id = '123'");
        const overlay = io(server.address, { auth: { overlay: "alerts" }, reconnection: false });
        try {
            await once(overlay, "connect", { signal: AbortSignal.timeout(2000) });
            let alert = once(overlay, "stream-alert", { signal: AbortSignal.timeout(2000) });
            assert.equal((await post("/api/alerts/test", {})).status, 200);
            assert.equal((await alert)[0].title, "Alerta de prueba");

            const create = () => post("/api/giveaways/create", { title: "Premio de prueba" });
            const creations = await Promise.all([create(), create()]);
            assert.deepEqual(creations.map(response => response.status).sort(), [200, 409]);
            const id = (await creations.find(response => response.ok).json()).id;
            const entry = () => post("/api/giveaways/enter", { giveaway_id: id });
            assert.equal((await post("/api/giveaways/enter", { giveaway_id: id + 1 })).status, 404);
            await run(db, "UPDATE users SET role = 'FOLLOWER' WHERE twitch_id = '123'");
            assert.equal((await entry()).status, 403);
            await run(db, "UPDATE users SET role = 'SUBSCRIBER' WHERE twitch_id = '123'");
            assert.deepEqual((await Promise.all([entry(), entry()])).map(response => response.status), [200, 200]);

            const readActive = async () => (await request("/api/giveaways/active", { headers: { cookie } })).json();
            const active = await readActive();
            assert.equal(active.participant_count, 1);
            assert.equal(active.has_entered, true);

            await run(db, "UPDATE users SET role = 'STREAMER' WHERE twitch_id = '123'");
            alert = once(overlay, "stream-alert", { signal: AbortSignal.timeout(2000) });
            const pick = () => post("/api/giveaways/pick-winner", { giveaway_id: id });
            const draws = await Promise.all([pick(), pick()]);
            assert.deepEqual(draws.map(response => response.status).sort(), [200, 404]);
            const published = (await alert)[0];
            assert.equal(published.title, "Ganador del sorteo");
            assert.match(published.message, /tester/);
            const chat = await fs.readFile(path.join(dir, "twitch-chat.log"), "utf8");
            assert.equal(chat.split("\r\n").filter(line => /PRIVMSG #canal :.*tester ganó el sorteo/.test(line)).length, 1);
            assert.doesNotMatch(chat, /Alerta de prueba/);
            const history = await readActive();
            assert.equal(history.active, false);
            assert.equal(history.past_winners[0].winner_name, "tester");
            assert.equal((await entry()).status, 404);
        } finally {
            overlay.close();
        }
    });

    await t.test("comandos del chatbot autorizados y persistentes", async () => {
        const route = "/api/chatbot/commands";
        const command = (reply) => request(route + "/!Reglas", {
            method: "PUT", headers: { cookie, "Content-Type": "application/json" },
            body: JSON.stringify({ reply })
        });
        assert.equal((await request(route)).status, 401);
        assert.equal((await command("Una línea\ny otra")).status, 400);
        assert.equal((await command("Respeta a la comunidad")).status, 200);
        await server.stop();
        server = await startServer(dir);
        const afterRestart = await (await request(route, { headers: { cookie } })).json();
        assert.deepEqual(afterRestart, {
            status: "connected", commands: [{ name: "!reglas", reply: "Respeta a la comunidad" }]
        });
        assert.equal((await request(route + "/!reglas", { method: "DELETE", headers: { cookie } })).status, 204);
        assert.deepEqual((await (await request(route, { headers: { cookie } })).json()).commands, []);
    });

    await t.test("cerrar sesión invalida la cookie anterior", async () => {
        assert.equal((await request("/auth/logout", { method: "POST", headers: { cookie } })).status, 303);
        assert.equal((await request("/api/me", { headers: { cookie } })).status, 401);
    });
});
