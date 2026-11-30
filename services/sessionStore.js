const { Store } = require("express-session");

class SQLiteSessionStore extends Store {
    constructor(db) {
        super();
        this.db = db;
        this.ready = new Promise((resolve, reject) => {
            db.exec(`
                CREATE TABLE IF NOT EXISTS http_sessions (
                    sid TEXT PRIMARY KEY, data TEXT NOT NULL, expires INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS http_sessions_expiry ON http_sessions (expires);
            `, (err) => err ? reject(err) : resolve());
        });
    }

    async get(sid, callback) {
        let session;
        try {
            await this.ready;
            const row = await new Promise((resolve, reject) => {
                this.db.get("SELECT data FROM http_sessions WHERE sid = ? AND expires > ?",
                    [sid, Date.now()], (err, row) => err ? reject(err) : resolve(row));
            });
            session = row ? JSON.parse(row.data) : null;
        } catch (err) {
            return callback(err);
        }
        callback(null, session);
    }

    set(sid, session, callback) {
        this.write(`INSERT INTO http_sessions (sid, data, expires) VALUES (?, ?, ?)
            ON CONFLICT(sid) DO UPDATE SET data = excluded.data, expires = excluded.expires`,
        [sid, JSON.stringify(session), new Date(session.cookie.expires).getTime()], callback);
    }

    touch(sid, session, callback) {
        this.write("UPDATE http_sessions SET expires = ? WHERE sid = ? AND expires > ?",
            [new Date(session.cookie.expires).getTime(), sid, Date.now()], callback);
    }

    destroy(sid, callback) {
        this.write("DELETE FROM http_sessions WHERE sid = ?", [sid], callback);
    }

    write(sql, params, callback = () => {}) {
        this.ready.then(() => {
            this.db.run(sql, params, callback);
            this.db.run("DELETE FROM http_sessions WHERE expires <= ?", [Date.now()], () => {});
        }, callback);
    }
}

module.exports = SQLiteSessionStore;
