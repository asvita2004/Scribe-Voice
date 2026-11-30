// express-session store backed by SQLite, so helper logins survive server restarts.
import session from 'express-session';

export class SqliteSessionStore extends session.Store {
  constructor(db, { defaultMaxAgeMs = 8 * 3600 * 1000 } = {}) {
    super();
    this.defaultMaxAgeMs = defaultMaxAgeMs;
    this.q = {
      get: db.prepare('SELECT sess, expires FROM http_sessions WHERE sid = ?'),
      set: db.prepare(
        `INSERT INTO http_sessions (sid, sess, expires) VALUES (?, ?, ?)
         ON CONFLICT(sid) DO UPDATE SET sess = excluded.sess, expires = excluded.expires`,
      ),
      touch: db.prepare('UPDATE http_sessions SET expires = ? WHERE sid = ?'),
      destroy: db.prepare('DELETE FROM http_sessions WHERE sid = ?'),
      prune: db.prepare('DELETE FROM http_sessions WHERE expires < ?'),
    };
    this.pruneTimer = setInterval(() => this.q.prune.run(Date.now()), 15 * 60 * 1000);
    this.pruneTimer.unref();
  }

  expiryOf(sess) {
    const e = sess?.cookie?.expires;
    return e ? new Date(e).getTime() : Date.now() + this.defaultMaxAgeMs;
  }

  get(sid, cb) {
    try {
      const row = this.q.get.get(sid);
      if (!row || row.expires < Date.now()) return cb(null, null);
      cb(null, JSON.parse(row.sess));
    } catch (err) {
      cb(err);
    }
  }

  set(sid, sess, cb = () => {}) {
    try {
      this.q.set.run(sid, JSON.stringify(sess), this.expiryOf(sess));
      cb(null);
    } catch (err) {
      cb(err);
    }
  }

  touch(sid, sess, cb = () => {}) {
    try {
      this.q.touch.run(this.expiryOf(sess), sid);
      cb(null);
    } catch (err) {
      cb(err);
    }
  }

  destroy(sid, cb = () => {}) {
    try {
      this.q.destroy.run(sid);
      cb(null);
    } catch (err) {
      cb(err);
    }
  }

  close() {
    clearInterval(this.pruneTimer);
  }
}
