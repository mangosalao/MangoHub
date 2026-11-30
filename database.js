const sqlite3 = require("sqlite3").verbose();

const db = new sqlite3.Database(process.env.MANGOHUB_DB_PATH || "mangohub.db");

db.serialize(() => {

    // Tabla de usuarios
    db.run(`
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            twitch_id TEXT NOT NULL UNIQUE,
            login TEXT NOT NULL,
            display_name TEXT,
            email TEXT DEFAULT '',
            avatar TEXT DEFAULT '',
            role TEXT DEFAULT 'FOLLOWER',
            is_follower INTEGER DEFAULT 0,
            is_subscriber INTEGER DEFAULT 0,
            subscriber_tier TEXT,
            subscription_months INTEGER DEFAULT 0,
            last_sync DATETIME,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            last_login DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    db.run(`
        CREATE TABLE IF NOT EXISTS streamer_channels (
            twitch_id TEXT PRIMARY KEY NOT NULL REFERENCES users(twitch_id),
            paypal_email TEXT NOT NULL DEFAULT '',
            paypal_handle TEXT NOT NULL DEFAULT '',
            currency TEXT NOT NULL DEFAULT ''
        )
    `);

    db.run(`
        CREATE TABLE IF NOT EXISTS streamer_audio (
            id INTEGER PRIMARY KEY,
            channel_id TEXT NOT NULL REFERENCES streamer_channels(twitch_id),
            sender_id TEXT NOT NULL REFERENCES users(twitch_id),
            sender_name TEXT NOT NULL,
            filename TEXT NOT NULL UNIQUE,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            submitted_date TEXT NOT NULL DEFAULT (date('now')),
            UNIQUE(channel_id, sender_id, submitted_date)
        )
    `);

    // Tabla de configuración global
    db.run(`
        CREATE TABLE IF NOT EXISTS settings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            key TEXT NOT NULL UNIQUE,
            value TEXT NOT NULL,
            description TEXT DEFAULT '',
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    // Tabla de audios (Mango Voice)
    db.run(`
        CREATE TABLE IF NOT EXISTS audios (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL,
            filename TEXT NOT NULL,
            status TEXT DEFAULT 'pending',
            is_anonymous INTEGER DEFAULT 0,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    // Tabla de donaciones
    db.run(`
        CREATE TABLE IF NOT EXISTS donations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER,
            donor_name TEXT,
            amount REAL NOT NULL,
            message TEXT,
            status TEXT DEFAULT 'completed',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    // Tabla de solicitudes al gremio
    db.run(`
        CREATE TABLE IF NOT EXISTS guild_requests (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL,
            twitch_id TEXT NOT NULL,
            message TEXT,
            status TEXT DEFAULT 'pending',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    // Tabla de límites diarios de Mango Voice
    db.run(`
        CREATE TABLE IF NOT EXISTS daily_voice_limits (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            twitch_id TEXT NOT NULL,
            date TEXT NOT NULL,
            count INTEGER DEFAULT 0,
            UNIQUE(twitch_id, date)
        )
    `);

    db.run(`
        CREATE TABLE IF NOT EXISTS chat_commands (
            name TEXT PRIMARY KEY,
            reply TEXT NOT NULL
        )
    `);

    // Tabla de sorteos mensuales
    db.run(`
        CREATE TABLE IF NOT EXISTS giveaways (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            description TEXT,
            status TEXT DEFAULT 'active',
            winner_id INTEGER,
            winner_name TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    // Tabla de participaciones en sorteos
    db.run(`
        CREATE TABLE IF NOT EXISTS giveaway_entries (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            giveaway_id INTEGER NOT NULL,
            user_id INTEGER NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(giveaway_id, user_id)
        )
    `);

});

function run(sql) {
    return new Promise((resolve, reject) => {
        db.run(sql, (err) => err ? reject(err) : resolve());
    });
}

function tableColumns(table) {
    return new Promise((resolve, reject) => {
        db.all(`PRAGMA table_info(${table})`, (err, columns) => {
            if (err) return reject(err);
            resolve(new Set(columns.map(column => column.name)));
        });
    });
}

db.ready = Promise.all([tableColumns("settings"), tableColumns("audios"), tableColumns("donations")])
    .then(async ([settings, audios, donations]) => {
        if (!donations.has("user_id")) await run("ALTER TABLE donations ADD COLUMN user_id INTEGER");
        if (!donations.has("donor_name")) await run("ALTER TABLE donations ADD COLUMN donor_name TEXT");
        if (!donations.has("status")) await run("ALTER TABLE donations ADD COLUMN status TEXT DEFAULT 'completed'");
        db.legacyDonationUsername = donations.has("username");
        if (db.legacyDonationUsername) {
            await run("UPDATE donations SET donor_name = username WHERE donor_name IS NULL");
        }
        if (!settings.has("description")) {
            await run("ALTER TABLE settings ADD COLUMN description TEXT DEFAULT ''");
        }
        if (!settings.has("updated_at")) {
            await run("ALTER TABLE settings ADD COLUMN updated_at DATETIME");
            await run("UPDATE settings SET updated_at = CURRENT_TIMESTAMP WHERE updated_at IS NULL");
        }
        if (!audios.has("is_anonymous")) {
            await run("ALTER TABLE audios ADD COLUMN is_anonymous INTEGER DEFAULT 0");
        }
        if (!audios.has("owner_twitch_id")) {
            await run("ALTER TABLE audios ADD COLUMN owner_twitch_id TEXT");
        }
        await run(`
            CREATE TRIGGER IF NOT EXISTS count_voice_upload AFTER INSERT ON audios
            WHEN NEW.owner_twitch_id IS NOT NULL
            BEGIN
                INSERT INTO daily_voice_limits (twitch_id, date, count)
                VALUES (NEW.owner_twitch_id, date('now'), 1)
                ON CONFLICT(twitch_id, date) DO UPDATE SET count = count + 1;
            END
        `);
    });

module.exports = db;
