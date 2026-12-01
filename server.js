import express from 'express';
import compression from 'compression';
import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const PROD = !!process.env.RAILWAY_ENVIRONMENT || process.env.NODE_ENV === 'production';
const dir = process.env.DATA_DIR || process.env.RAILWAY_VOLUME_MOUNT_PATH || path.join(root, 'data');
fs.mkdirSync(dir, { recursive: true });

const db = new Database(path.join(dir, 'hush.db'));
db.pragma('journal_mode=WAL'); db.pragma('synchronous=NORMAL'); db.pragma('foreign_keys=ON');
db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, handle TEXT UNIQUE COLLATE NOCASE NOT NULL, name TEXT NOT NULL, bio TEXT NOT NULL DEFAULT '', pw TEXT NOT NULL, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, exp INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS posts(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, body TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER);
CREATE INDEX IF NOT EXISTS posts_user ON posts(user_id, id DESC);
CREATE INDEX IF NOT EXISTS posts_exp ON posts(expires) WHERE expires IS NOT NULL;
CREATE TABLE IF NOT EXISTS likes(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE, PRIMARY KEY(user_id, post_id));
CREATE INDEX IF NOT EXISTS likes_post ON likes(post_id);
CREATE TABLE IF NOT EXISTS follows(follower INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, followee INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, PRIMARY KEY(follower, followee));
CREATE INDEX IF NOT EXISTS follows_ee ON follows(followee);`);

const P = (s, pluck) => { const st = db.prepare(s); return pluck ? st.pluck() : st; };
const q = {
  byHandle: P('SELECT * FROM users WHERE handle=?'),
  addUser: P('INSERT INTO users(handle,name,pw,created) VALUES(?,?,?,?)'),
  addSess: P('INSERT INTO sessions VALUES(?,?,?)'),
  sess: P('SELECT u.id,u.handle,u.name,u.bio FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.exp>?'),
  delSess: P('DELETE FROM sessions WHERE token=?'),
  addPost: P('INSERT INTO posts(user_id,body,created,expires) VALUES(?,?,?,?)'),
  delPost: P('DELETE FROM posts WHERE id=? AND user_id=?'),
  live: P('SELECT 1 FROM posts WHERE id=? AND (expires IS NULL OR expires>?)', 1),
  like: P('INSERT OR IGNORE INTO likes VALUES(?,?)'),
  unlike: P('DELETE FROM likes WHERE user_id=? AND post_id=?'),
  nLikes: P('SELECT COUNT(*) FROM likes WHERE post_id=?', 1),
  follow: P('INSERT OR IGNORE INTO follows VALUES(?,?)'),
  unfollow: P('DELETE FROM follows WHERE follower=? AND followee=?'),
  isF: P('SELECT 1 FROM follows WHERE follower=? AND followee=?', 1),
  nFers: P('SELECT COUNT(*) FROM follows WHERE followee=?', 1),
  nFing: P('SELECT COUNT(*) FROM follows WHERE follower=?', 1),
  who: P('SELECT handle,name FROM users WHERE id!=? AND id NOT IN (SELECT followee FROM follows WHERE follower=?) ORDER BY id DESC LIMIT 5'),
  setMe: P('UPDATE users SET name=?,bio=? WHERE id=?'),
  delUser: P('DELETE FROM users WHERE id=?'),
  xPosts: P('SELECT body,created,expires FROM posts WHERE user_id=? ORDER BY id'),
  xLikes: P('SELECT post_id FROM likes WHERE user_id=?', 1),
  xFollows: P('SELECT u.handle FROM follows f JOIN users u ON u.id=f.followee WHERE f.follower=?', 1),
};

const base = `SELECT p.id,p.body,p.created,p.expires,u.handle,u.name,
 (SELECT COUNT(*) FROM likes WHERE post_id=p.id) likes,
 EXISTS(SELECT 1 FROM likes WHERE post_id=p.id AND user_id=@me) liked
 FROM posts p JOIN users u ON u.id=p.user_id
 WHERE p.id<@before AND (p.expires IS NULL OR p.expires>@now)`;
const feeds = {
  home: P(base + ' AND (p.user_id=@me OR p.user_id IN (SELECT followee FROM follows WHERE follower=@me)) ORDER BY p.id DESC LIMIT 30'),
  explore: P(base + ' ORDER BY p.id DESC LIMIT 30'),
  user: P(base + ' AND p.user_id=@uid ORDER BY p.id DESC LIMIT 30'),
};

// --- crypto (built-in scrypt: no native password dependency)
const scrypt = (pw, salt) => new Promise((res, rej) => crypto.scrypt(pw, salt, 64, (e, k) => (e ? rej(e) : res(k))));
const hash = async (pw) => { const s = crypto.randomBytes(16); return s.toString('hex') + ':' + (await scrypt(pw, s)).toString('hex'); };
const verify = async (pw, stored) => {
  const [s, k] = stored.split(':');
  return crypto.timingSafeEqual(await scrypt(pw, Buffer.from(s, 'hex')), Buffer.from(k, 'hex'));
};
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');

const SESS = 30 * 864e5;
const cookieOf = (req) => /(?:^|; )s=([\w-]+)/.exec(req.headers.cookie || '')?.[1];
const setCookie = (res, v, age) => res.setHeader('Set-Cookie', `s=${v}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${PROD ? '; Secure' : ''}`);
const start = (res, uid) => {
  const t = crypto.randomBytes(32).toString('base64url');
  q.addSess.run(sha(t), uid, Date.now() + SESS);
  setCookie(res, t, SESS / 1000);
};
const fail = (res, m, c = 400) => res.status(c).json({ error: m });
const pub = (u) => ({ handle: u.handle, name: u.name, bio: u.bio });

// In-memory rate limiter: IPs are never written to disk or logs.
const hits = new Map();
const limit = (k, max) => (req, res, next) => {
  const key = k + req.ip, n = Date.now(), h = (hits.get(key) || []).filter((t) => n - t < 6e4);
  h.push(n); hits.set(key, h);
  h.length > max ? fail(res, 'Too many attempts. Wait a minute and try again.', 429) : next();
};
setInterval(() => hits.clear(), 6e5).unref();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(compression());
app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), interest-cohort=()',
    ...(PROD && { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' }),
  });
  if (req.method !== 'GET' && req.headers['sec-fetch-site'] === 'cross-site') return fail(res, 'Blocked', 403);
  next();
});
app.get('/healthz', (_, res) => res.send('ok'));
app.use(express.static(path.join(root, 'public'), { maxAge: '1h' }));
app.use('/api', express.json({ limit: '4kb' }), (req, res, next) => {
  const t = cookieOf(req);
  req.tok = t; req.user = t ? q.sess.get(sha(t), Date.now()) : null;
  res.set('Cache-Control', 'no-store');
  next();
});
const auth = (req, res, next) => (req.user ? next() : fail(res, 'Log in first.', 401));

app.post('/api/register', limit('a', 10), async (req, res) => {
  const { handle, name, password } = req.body || {};
  if (!/^\w{3,20}$/.test(handle || '')) return fail(res, 'Handle must be 3–20 letters, numbers or underscores.');
  if (typeof password !== 'string' || password.length < 10 || password.length > 200) return fail(res, 'Password must be 10–200 characters.');
  try {
    const id = q.addUser.run(handle, String(name || handle).slice(0, 40), await hash(password), Date.now()).lastInsertRowid;
    start(res, id);
    res.json({ handle, name: String(name || handle).slice(0, 40), bio: '' });
  } catch { fail(res, 'That handle is taken.', 409); }
});

app.post('/api/login', limit('a', 10), async (req, res) => {
  const { handle, password } = req.body || {};
  const u = typeof handle === 'string' ? q.byHandle.get(handle) : null;
  const ok = typeof password === 'string' && (u ? await verify(password, u.pw) : (await hash(password), false));
  if (!ok) return fail(res, 'Wrong handle or password.', 401);
  start(res, u.id);
  res.json(pub(u));
});

app.post('/api/logout', (req, res) => { if (req.tok) q.delSess.run(sha(req.tok)); setCookie(res, '', 0); res.json({}); });
app.get('/api/me', auth, (req, res) => res.json(pub(req.user)));
app.patch('/api/me', auth, (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 40) || req.user.handle;
  const bio = String(req.body?.bio || '').trim().slice(0, 160);
  q.setMe.run(name, bio, req.user.id);
  res.json({ handle: req.user.handle, name, bio });
});
app.delete('/api/me', auth, limit('a', 10), async (req, res) => {
  const u = q.byHandle.get(req.user.handle);
  if (typeof req.body?.password !== 'string' || !(await verify(req.body.password, u.pw))) return fail(res, 'Wrong password.', 401);
  q.delUser.run(u.id); setCookie(res, '', 0); res.json({});
});

app.get('/api/export', auth, (req, res) => {
  const u = q.byHandle.get(req.user.handle);
  res.attachment('hush-export.json').json({
    account: { handle: u.handle, name: u.name, bio: u.bio, created: u.created },
    posts: q.xPosts.all(u.id), liked_post_ids: q.xLikes.all(u.id), following: q.xFollows.all(u.id),
  });
});

app.get('/api/feed', auth, (req, res) => {
  const p = { me: req.user.id, before: Number(req.query.before) || Number.MAX_SAFE_INTEGER, now: Date.now() };
  const tab = String(req.query.tab);
  let rows;
  if (tab[0] === '@') {
    const u = q.byHandle.get(tab.slice(1));
    rows = u ? feeds.user.all({ ...p, uid: u.id }) : [];
  } else rows = (feeds[tab] || feeds.home).all(p);
  res.json({ posts: rows.map((r) => ({ ...r, liked: !!r.liked })) });
});

app.post('/api/posts', auth, limit('p', 30), (req, res) => {
  const body = String(req.body?.body || '').trim();
  if (!body || body.length > 300) return fail(res, 'Posts must be 1–300 characters.');
  const ttl = Number(req.body?.ttl);
  const expires = [36e5, 864e5, 6048e5].includes(ttl) ? Date.now() + ttl : null;
  res.json({ id: q.addPost.run(req.user.id, body, Date.now(), expires).lastInsertRowid });
});
app.delete('/api/posts/:id', auth, (req, res) => res.json({ ok: q.delPost.run(+req.params.id, req.user.id).changes > 0 }));
app.post('/api/posts/:id/like', auth, limit('p', 60), (req, res) => {
  const id = +req.params.id;
  if (!q.live.get(id, Date.now())) return fail(res, 'Post not found.', 404);
  const liked = !q.unlike.run(req.user.id, id).changes && !!q.like.run(req.user.id, id).changes;
  res.json({ liked, likes: q.nLikes.get(id) });
});

app.get('/api/who', auth, (req, res) => res.json({ users: q.who.all(req.user.id, req.user.id) }));
app.get('/api/u/:h', auth, (req, res) => {
  const u = q.byHandle.get(req.params.h);
  if (!u) return fail(res, 'No such user.', 404);
  res.json({ ...pub(u), created: u.created, you: u.id === req.user.id, follows: !!q.isF.get(req.user.id, u.id), followers: q.nFers.get(u.id), following: q.nFing.get(u.id) });
});
app.post('/api/u/:h/follow', auth, limit('p', 60), (req, res) => {
  const u = q.byHandle.get(req.params.h);
  if (!u || u.id === req.user.id) return fail(res, 'Cannot follow that account.');
  const follows = !q.unfollow.run(req.user.id, u.id).changes && !!q.follow.run(req.user.id, u.id).changes;
  res.json({ follows });
});

app.use('/api', (req, res) => fail(res, 'Not found.', 404));
app.use((e, req, res, next) => { console.error(e.message); fail(res, 'Server error.', 500); });

// Hourly cleanup: expired posts and sessions actually get deleted.
setInterval(() => {
  db.prepare('DELETE FROM posts WHERE expires IS NOT NULL AND expires<?').run(Date.now());
  db.prepare('DELETE FROM sessions WHERE exp<?').run(Date.now());
}, 36e5).unref();

const server = app.listen(process.env.PORT || 3000, '0.0.0.0', () => console.log('hush up'));
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => server.close(() => { db.close(); process.exit(0); }));
