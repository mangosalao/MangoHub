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
    const server = spawn(process.execPath, [serverPath], {
        cwd,
        env: { ...process.env, SESSION_SECRET: secret, OBS_CONTROL_TOKEN: obsToken,
            DONATIONS_WEBHOOK_TOKEN: webhookToken, TWITCH_CLIENT_ID: "test", TWITCH_CLIENT_SECRET: "test",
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

    await t.test("cerrar sesión invalida la cookie anterior", async () => {
        assert.equal((await request("/auth/logout", { method: "POST", headers: { cookie } })).status, 303);
        assert.equal((await request("/api/me", { headers: { cookie } })).status, 401);
    });
});
