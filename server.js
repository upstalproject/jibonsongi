'use strict';
/*
  JibonSongi (জীবনসঙ্গী)
  Telegram Mini App marriage matchmaking for Bangladeshi and probashi users.
  Zero external dependencies: Node.js built-ins only (http, crypto, fetch).
  Database: Turso (libSQL) over HTTP in production, local SQLite file in dev.
  See db.js. Requires Node >= 22.5. Tested on Node 24.
*/
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createDb } = require('./db');
const { createAutomation } = require('./automation');
const { createGroupEngine, DEFAULT_GROUP_INVITE_URL } = require('./group');
const { createPrivateFaq } = require('./private-faq');

// ---------- Config (all from environment, nothing hardcoded) ----------
// Hosting providers set PORT (Render, Hugging Face Spaces). Default 7860
// matches the Hugging Face Spaces Docker convention.
const PORT = Number(process.env.PORT || 7860);
const BOT_TOKEN = process.env.BOT_TOKEN || '';          // Telegram bot token from BotFather
const APP_URL = process.env.APP_URL || '';              // Public HTTPS URL of this app
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';// Admin panel password
const STARS_ENABLED = process.env.STARS_ENABLED === '1';// Turn on only after testing Stars
// Bangladesh audience pricing: local matrimony premium is roughly
// BDT 500-1000/month, so keep Stars prices low. Buyer cost is roughly
// USD 0.02 per Star (Telegram sets the exact price), owner earns
// roughly USD 0.013 per Star.
const PREMIUM_PRICE_STARS = Number(process.env.PREMIUM_PRICE_STARS || 250);
const PREMIUM_WEEKLY_PRICE_STARS = Number(process.env.PREMIUM_WEEKLY_PRICE_STARS || 75);
const BOOST_PRICE_STARS = Number(process.env.BOOST_PRICE_STARS || 50);
const VERIFIED_PRICE_STARS = Number(process.env.VERIFIED_PRICE_STARS || 100);
const PREMIUM_DAYS = Number(process.env.PREMIUM_DAYS || 30);
const PREMIUM_WEEKLY_DAYS = Number(process.env.PREMIUM_WEEKLY_DAYS || 7);
const BOOST_DAYS = Number(process.env.BOOST_DAYS || 7);
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || '';
// Secret for cron endpoints (/api/cron/daily, /api/cron/hourly). Vercel Cron
// sends it as "Authorization: Bearer <CRON_SECRET>"; external free cron
// services (cron-job.org) can send the same header or x-cron-secret.
// Falls back to WEBHOOK_SECRET so one secret can cover both.
const CRON_SECRET = process.env.CRON_SECRET || WEBHOOK_SECRET;
// Serverless hosts (Vercel, Netlify Functions) have no long-running
// process, so setInterval automation never fires there. Detect them to
// switch automation to opportunistic (on-request) + cron-endpoint mode.
// The Netlify adapter also sets SERVERLESS=1 before requiring this file.
const IS_SERVERLESS = !!(process.env.VERCEL || process.env.NETLIFY
  || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.SERVERLESS === '1');
// Telegram group: main organic marketing channel. GROUP_CHAT_ID can stay
// empty at first; the bot detects and stores it from the first group
// message and the admin panel shows it for copying into env.
const GROUP_CHAT_ID = process.env.GROUP_CHAT_ID || '';
const GROUP_INVITE_URL = process.env.GROUP_INVITE_URL || DEFAULT_GROUP_INVITE_URL;
const BOT_USERNAME = (process.env.BOT_USERNAME || 'JibonSongiBot').replace(/^@/, '');
// Overridable only so tests can point at a mock Telegram API. Production
// leaves this unset and talks to the real api.telegram.org.
const TELEGRAM_API_BASE = (process.env.TELEGRAM_API_BASE || 'https://api.telegram.org').replace(/\/$/, '');
const PRODUCTS = {
  premium: { price_stars: PREMIUM_PRICE_STARS, days: PREMIUM_DAYS, kind: 'premium',
    title: 'JibonSongi Premium মাসিক',
    description: `${PREMIUM_DAYS} দিন সীমাহীন profile, কে পছন্দ করেছে দেখা, chat সুবিধা।`,
    label: `Premium ${PREMIUM_DAYS} দিন` },
  premium_weekly: { price_stars: PREMIUM_WEEKLY_PRICE_STARS, days: PREMIUM_WEEKLY_DAYS, kind: 'premium',
    title: 'JibonSongi Premium সাপ্তাহিক',
    description: `${PREMIUM_WEEKLY_DAYS} দিন সীমাহীন profile, কে পছন্দ করেছে দেখা, chat সুবিধা। প্রথমবার চেষ্টা করার জন্য।`,
    label: `Premium ${PREMIUM_WEEKLY_DAYS} দিন` },
  boost: { price_stars: BOOST_PRICE_STARS, days: BOOST_DAYS, kind: 'boost',
    title: 'JibonSongi Profile Boost',
    description: `${BOOST_DAYS} দিন আপনার profile সবার আগে দেখানো হবে।`,
    label: `Profile Boost ${BOOST_DAYS} দিন` },
  // Paid verification: payment triggers the automated profile checks in
  // automation.js (completeness, photo, scam/duplicate). Clear pass grants
  // the badge at once, clear fail refunds, borderline waits for fixes.
  // The badge means profile checks passed, NOT government ID verification.
  verified: { price_stars: VERIFIED_PRICE_STARS, days: 0, kind: 'verified',
    title: 'JibonSongi যাচাই করা প্রোফাইল badge',
    description: 'Profile সম্পূর্ণতা, ছবি আর প্রতারণা/duplicate যাচাই automation নিজে করবে। Pass করলে badge সাথে সাথে, না হলে Stars ফেরত। এটি সরকারি পরিচয়পত্র যাচাই নয়।',
    label: 'যাচাই করা প্রোফাইল badge' },
};
const PRODUCT_LABELS_BN = {
  premium: 'Premium মাসিক', premium_weekly: 'Premium সাপ্তাহিক',
  boost: 'Profile Boost', verified: 'Verified যাচাই',
};
const NODE_ENV = process.env.NODE_ENV || 'development';
const FREE_VIEWS_PER_DAY = 5;

// Production must never run without an admin password.
if (NODE_ENV === 'production' && !ADMIN_PASSWORD) {
  console.error('ADMIN_PASSWORD set করা নেই। Production এ admin password বাধ্যতামূলক। Hosting এর environment variables এ ADMIN_PASSWORD যোগ করে আবার deploy করুন।');
  // A long-running server refuses to start; a serverless function must not
  // process.exit on import (it would kill every invocation). Admin
  // endpoints already return 501 while ADMIN_PASSWORD is unset.
  if (require.main === module) process.exit(1);
}

// ---------- Database ----------
// Turso in production (data survives free-host restarts), local SQLite in dev.
const db = createDb();
const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE,
  pass_hash TEXT,
  telegram_id TEXT UNIQUE,
  is_premium INTEGER NOT NULL DEFAULT 0,
  banned INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS profiles (
  user_id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  gender TEXT NOT NULL CHECK (gender IN ('male','female')),
  dob TEXT NOT NULL,
  district TEXT NOT NULL,
  country TEXT NOT NULL DEFAULT 'Bangladesh',
  city TEXT DEFAULT '',
  probashi INTEGER NOT NULL DEFAULT 0,
  profession TEXT DEFAULT '',
  education TEXT DEFAULT '',
  marital_status TEXT DEFAULT 'never_married',
  religious_practice TEXT DEFAULT '',
  height_cm INTEGER,
  about TEXT DEFAULT '',
  pref_age_min INTEGER,
  pref_age_max INTEGER,
  pref_district TEXT DEFAULT '',
  pref_country TEXT DEFAULT '',
  photo TEXT DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS interests (
  from_id INTEGER NOT NULL,
  to_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('like','pass')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (from_id, to_id)
);
CREATE TABLE IF NOT EXISTS profile_views (
  user_id INTEGER NOT NULL,
  viewed_id INTEGER NOT NULL,
  day TEXT NOT NULL,
  PRIMARY KEY (user_id, viewed_id, day)
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_id INTEGER NOT NULL,
  to_id INTEGER NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter_id INTEGER NOT NULL,
  reported_id INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS blocks (
  blocker_id INTEGER NOT NULL,
  blocked_id INTEGER NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id)
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  anon_id TEXT DEFAULT '',
  name TEXT NOT NULL,
  meta TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  product TEXT NOT NULL,
  stars INTEGER NOT NULL,
  payload TEXT UNIQUE,
  nonce TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  telegram_user_id TEXT,
  telegram_payment_charge_id TEXT UNIQUE,
  provider_payment_charge_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT,
  refunded_at TEXT
);
CREATE TABLE IF NOT EXISTS verification_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  payment_id INTEGER UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending',
  note TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT
);
`;
// Lightweight migrations for columns added after first release.
async function addColumn(table, column, type) {
  const cols = (await db.all(`PRAGMA table_info(${table})`)).map((c) => c.name);
  if (!cols.includes(column)) await db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}
let initPromise = null;
function initDb() {
  if (!initPromise) {
    initPromise = (async () => {
      await db.exec(SCHEMA);
      await addColumn('users', 'referral_code', 'TEXT');
      await addColumn('users', 'referred_by', 'INTEGER');
      await addColumn('users', 'premium_until', 'TEXT');
      await addColumn('users', 'boosted_until', 'TEXT');
      await addColumn('users', 'referral_rewarded', 'INTEGER NOT NULL DEFAULT 0');
      await addColumn('users', 'is_verified', 'INTEGER NOT NULL DEFAULT 0');
      await addColumn('users', 'source', "TEXT NOT NULL DEFAULT 'direct'");
      await addColumn('profiles', 'group_highlight_opt_in', 'INTEGER NOT NULL DEFAULT 0');
      await addColumn('profiles', 'source', "TEXT NOT NULL DEFAULT 'direct'");
      await automation.init();
    })();
  }
  return initPromise;
}

function isPremiumUser(u) {
  if (!u) return false;
  if (u.is_premium) return true;
  return !!(u.premium_until && new Date(u.premium_until) > new Date());
}
async function trackEvent(userId, name, meta = '', anonId = '') {
  try { await db.run('INSERT INTO events (user_id, anon_id, name, meta) VALUES (?, ?, ?, ?)', [userId || null, anonId, name, String(meta).slice(0, 200)]); } catch {}
}
function makeReferralCode(userId) {
  return 'JS' + userId.toString(36).toUpperCase() + crypto.randomBytes(2).toString('hex').toUpperCase();
}
async function grantPremiumDays(userId, days) {
  const u = await db.get('SELECT premium_until FROM users WHERE id = ?', [userId]);
  const base = u && u.premium_until && new Date(u.premium_until) > new Date() ? new Date(u.premium_until) : new Date();
  base.setDate(base.getDate() + days);
  await db.run('UPDATE users SET premium_until = ? WHERE id = ?', [base.toISOString(), userId]);
  return base.toISOString();
}
async function grantBoostDays(userId, days) {
  const u = await db.get('SELECT boosted_until FROM users WHERE id = ?', [userId]);
  const base = u && u.boosted_until && new Date(u.boosted_until) > new Date() ? new Date(u.boosted_until) : new Date();
  base.setDate(base.getDate() + days);
  await db.run('UPDATE users SET boosted_until = ? WHERE id = ?', [base.toISOString(), userId]);
  return base.toISOString();
}
// Refund: take back the days this purchase granted. If nothing is left in
// the future, the entitlement ends now.
async function revokeProductDays(userId, product, days) {
  if (product === 'verified') {
    // Refund of a verification payment removes the badge it granted.
    await db.run('UPDATE users SET is_verified = 0 WHERE id = ?', [userId]);
    await db.run("UPDATE verification_requests SET status = 'refunded', resolved_at = datetime('now') WHERE user_id = ? AND status IN ('pending','approved','rejected')", [userId]);
    return null;
  }
  const col = product === 'boost' ? 'boosted_until' : 'premium_until';
  const u = await db.get(`SELECT ${col} AS until FROM users WHERE id = ?`, [userId]);
  if (!u || !u.until) return null;
  const until = new Date(u.until);
  until.setDate(until.getDate() - days);
  const value = until > new Date() ? until.toISOString() : null;
  await db.run(`UPDATE users SET ${col} = ? WHERE id = ?`, [value, userId]);
  return value;
}

// Shared refund path: admin refund button and verification rejection both
// come through here. Returns { ok, status, error } and never throws.
async function refundPayment(payment) {
  if (!payment) return { ok: false, status: 404, error: 'Payment পাওয়া যায়নি।' };
  if (payment.status === 'refunded') return { ok: false, status: 409, error: 'এই payment আগেই refund করা হয়েছে।' };
  if (!payment.telegram_payment_charge_id || !payment.telegram_user_id) {
    return { ok: false, status: 400, error: 'এই payment এর charge তথ্য নেই, refund করা যাবে না।' };
  }
  if (!BOT_TOKEN) return { ok: false, status: 501, error: 'BOT_TOKEN set করা নেই।' };
  const data = await telegramApi('refundStarPayment', {
    user_id: Number(payment.telegram_user_id),
    telegram_payment_charge_id: payment.telegram_payment_charge_id,
  });
  if (!data.ok) return { ok: false, status: 502, error: 'Telegram refund নেয়নি: ' + (data.description || 'অজানা কারণ') };
  await db.run("UPDATE payments SET status = 'refunded', refunded_at = datetime('now') WHERE id = ?", [payment.id]);
  let revokedUntil = null;
  if (payment.user_id && payment.status === 'completed') {
    revokedUntil = await revokeProductDays(payment.user_id, payment.product, (PRODUCTS[payment.product] || {}).days || 0);
  }
  if (payment.telegram_user_id) {
    await sendTelegram(payment.telegram_user_id,
      payment.product === 'verified'
        ? `জীবনসঙ্গী: আপনার ${payment.stars} Stars refund করা হয়েছে।`
        : `জীবনসঙ্গী: আপনার ${payment.stars} Stars refund করা হয়েছে। ${PRODUCT_LABELS_BN[payment.product] || 'Premium'} সুবিধা বন্ধ করা হয়েছে।`);
  }
  return { ok: true, status: 200, payment_id: payment.id, revoked_until: revokedUntil };
}

// One place for every Telegram Bot API call. Token only from env.
async function telegramApi(method, payload) {
  if (!BOT_TOKEN) return { ok: false, description: 'BOT_TOKEN set করা নেই' };
  try {
    const resp = await fetch(`${TELEGRAM_API_BASE}/bot${BOT_TOKEN}/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload || {}),
    });
    return await resp.json().catch(() => ({ ok: false, description: 'bad telegram response' }));
  } catch (e) {
    return { ok: false, description: 'Telegram এর সাথে যোগাযোগ করা যায়নি: ' + e.message };
  }
}

// Send a Telegram message through the user's own bot. Returns false when
// BOT_TOKEN is not set, so callers fall back to in-app notifications.
async function sendTelegram(chatId, text, opts = {}) {
  if (!BOT_TOKEN || !chatId) return false;
  const buttonUrl = opts.appUrl || APP_URL;
  const data = await telegramApi('sendMessage', { chat_id: chatId, text,
    reply_markup: buttonUrl ? { inline_keyboard: [[{ text: opts.buttonText || 'জীবনসঙ্গী খুলুন', web_app: { url: buttonUrl } }]] } : undefined });
  return !!data.ok;
}
const group = createGroupEngine({ db, telegramApi, appUrl: APP_URL, inviteUrl: GROUP_INVITE_URL,
  groupChatId: GROUP_CHAT_ID, botUsername: BOT_USERNAME });
// Private-chat message automation: any private message gets a Bangla
// reply into the app plus FAQ buttons (join, search, profile, bio).
// Group chats stay with group.js above; see private-faq.js.
const privateFaq = createPrivateFaq({ telegramApi, appUrl: APP_URL,
  appUrlWithSource: (source) => group.appUrlWithSource(source) });

// First-touch source attribution: group, referral, or direct. An explicit
// group onboarding link or a tracked group join wins for the group funnel;
// referral credit itself is still stored separately in referred_by.
function normalizeSource(value) {
  const source = String(value || '').trim().toLowerCase();
  if (source === 'group' || source === 'group_onboard' || source === 'telegram_group') return 'group';
  if (source === 'referral' || source.startsWith('ref_')) return 'referral';
  return 'direct';
}
async function resolveSource({ src, referredBy, telegramId } = {}) {
  if (normalizeSource(src) === 'group') return 'group';
  if (telegramId && await group.hasGroupJoin(telegramId)) return 'group';
  if (referredBy || normalizeSource(src) === 'referral') return 'referral';
  return 'direct';
}
async function updatePendingSource(user, source) {
  if (!user || !source || source === 'direct') return user;
  const profile = await db.get('SELECT user_id FROM profiles WHERE user_id = ?', [user.id]);
  if (profile) return user;
  if ((user.source || 'direct') !== source) {
    await db.run('UPDATE users SET source = ? WHERE id = ?', [source, user.id]);
    user.source = source;
  }
  return user;
}
const automation = createAutomation({ db, sendTelegram, ageFromDob: (dob) => ageFromDob(dob), refundPayment, group });

// ---------- Helpers ----------
function send(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > 4 * 1024 * 1024) { reject(new Error('body too large')); req.destroy(); }
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch { reject(new Error('invalid json')); }
    });
    req.on('error', reject);
  });
}
function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pw, salt, 64).toString('hex');
  return salt + ':' + hash;
}
function checkPassword(pw, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const test = crypto.scryptSync(pw, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(test));
}
async function newSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  await db.run('INSERT INTO sessions (token, user_id) VALUES (?, ?)', [token, userId]);
  return token;
}
async function authUser(req) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return null;
  const row = await db.get(
    'SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?'
  , [token]);
  return row || null;
}
function ageFromDob(dob) {
  const d = new Date(dob + 'T00:00:00Z');
  if (isNaN(d)) return null;
  const now = new Date();
  let age = now.getUTCFullYear() - d.getUTCFullYear();
  const m = now.getUTCMonth() - d.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < d.getUTCDate())) age--;
  return age;
}
function publicProfile(row) {
  if (!row) return null;
  return {
    user_id: row.user_id,
    name: row.name,
    gender: row.gender,
    age: ageFromDob(row.dob),
    district: row.district,
    country: row.country,
    city: row.city,
    probashi: !!row.probashi,
    profession: row.profession,
    education: row.education,
    marital_status: row.marital_status,
    religious_practice: row.religious_practice,
    height_cm: row.height_cm,
    about: row.about,
    photo: row.photo || '',
    is_premium: !!row.is_premium,
    is_verified: !!row.is_verified,
  };
}
// Block phone numbers and outside contact details in chat.
function containsContactInfo(text) {
  const t = String(text);
  const patterns = [
    /(\+?880|0)1[3-9][\s-]?\d{4}[\s-]?\d{4}/,          // Bangladeshi mobile
    /\+\d[\d\s-]{7,}\d/,                                // international number
    /\b\d[\d\s-]{6,}\d\b/,                              // long digit run
    /(wa\.me|whatsapp|imo|viber|facebook\.com|fb\.com|instagram|t\.me\/|telegram)/i,
    /@[\w.]{4,}/,                                       // handle
    /[\w.+-]+@[\w-]+\.[\w.]+/,                          // email
  ];
  return patterns.some((p) => p.test(t));
}
async function mutualLike(a, b) {
  const row = await db.get(
    "SELECT COUNT(*) AS c FROM interests WHERE kind='like' AND ((from_id=? AND to_id=?) OR (from_id=? AND to_id=?))"
  , [a, b, b, a]);
  return row.c === 2;
}
async function isBlockedEitherWay(a, b) {
  const row = await db.get(
    'SELECT COUNT(*) AS c FROM blocks WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?)'
  , [a, b, b, a]);
  return row.c > 0;
}

// Validate Telegram Mini App initData (HMAC) when BOT_TOKEN is set.
// Docs: https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
function validateInitData(initData) {
  if (!BOT_TOKEN || !initData) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');
  const pairs = [...params.entries()].sort(([a], [b]) => a.localeCompare(b));
  const dataCheckString = pairs.map(([k, v]) => `${k}=${v}`).join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
  const computed = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  if (computed !== hash) return null;
  const authDate = Number(params.get('auth_date') || 0);
  if (Date.now() / 1000 - authDate > 86400) return null; // older than 1 day
  try {
    const u = JSON.parse(params.get('user') || 'null');
    if (u) u.__start_param = params.get('start_param') || '';
    return u;
  } catch { return null; }
}

// Latest verification request state for /api/me and /api/premium,
// including the fix checklist while auto-verification is pending.
async function verificationInfo(user) {
  const vreq = await db.get(
    'SELECT status, decision, score, checklist FROM verification_requests WHERE user_id = ? ORDER BY id DESC LIMIT 1',
    [user.id]).catch(() => null);
  let checklist = null;
  if (vreq && vreq.checklist) { try { checklist = JSON.parse(vreq.checklist); } catch {} }
  return {
    verification_status: user.is_verified ? 'approved' : (vreq ? vreq.status : null),
    verification_decision: vreq ? (vreq.decision || null) : null,
    verification_score: vreq ? (vreq.score ?? null) : null,
    verification_checklist: !user.is_verified && vreq && vreq.status === 'pending' ? checklist : null,
  };
}

// ---------- API ----------
async function handleApi(req, res, url) {
  const route = url.pathname;
  const method = req.method;
  let body = {};
  if (method === 'POST' || method === 'PUT') {
    try { body = await readBody(req); }
    catch (e) { return send(res, 400, { error: e.message }); }
  }

  // --- Public config (group invite for the home banner) ---
  if (route === '/api/config' && method === 'GET') {
    return send(res, 200, { group_invite_url: GROUP_INVITE_URL, app_url: APP_URL || null, bot_username: BOT_USERNAME });
  }

  // --- Auth: browser demo login (username + password) ---
  if (route === '/api/auth/register' && method === 'POST') {
    const username = String(body.username || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!/^[a-z0-9_.]{3,30}$/.test(username)) return send(res, 400, { error: 'Username 3-30 অক্ষর, শুধু ইংরেজি অক্ষর, সংখ্যা, ডট, আন্ডারস্কোর।' });
    if (password.length < 6) return send(res, 400, { error: 'Password কমপক্ষে 6 অক্ষর হতে হবে।' });
    const exists = await db.get('SELECT id FROM users WHERE username = ?', [username]);
    if (exists) return send(res, 409, { error: 'এই username আগেই নেওয়া হয়েছে।' });
    let referredBy = null;
    if (body.ref) {
      const inviter = await db.get('SELECT id FROM users WHERE referral_code = ?', [String(body.ref).toUpperCase()]);
      if (inviter) referredBy = inviter.id;
    }
    const source = await resolveSource({ src: body.src, referredBy });
    const info = await db.run('INSERT INTO users (username, pass_hash, referred_by, source) VALUES (?, ?, ?, ?)',
      [username, hashPassword(password), referredBy, source]);
    const newId = Number(info.lastInsertRowid);
    await db.run('UPDATE users SET referral_code = ? WHERE id = ?', [makeReferralCode(newId), newId]);
    await trackEvent(newId, 'signup_completed', source);
    return send(res, 201, { token: await newSession(newId), user_id: newId, source });
  }
  if (route === '/api/auth/login' && method === 'POST') {
    const username = String(body.username || '').trim().toLowerCase();
    const user = await db.get('SELECT * FROM users WHERE username = ?', [username]);
    if (!user || !checkPassword(String(body.password || ''), user.pass_hash)) {
      return send(res, 401, { error: 'Username বা password ভুল।' });
    }
    if (user.banned) return send(res, 403, { error: 'আপনার account বন্ধ করা হয়েছে।' });
    return send(res, 200, { token: await newSession(user.id), user_id: user.id });
  }
  // --- Auth: Telegram Mini App initData ---
  if (route === '/api/auth/telegram' && method === 'POST') {
    if (!BOT_TOKEN) return send(res, 501, { error: 'BOT_TOKEN set করা নেই, Telegram login এখনো চালু হয়নি।' });
    const tgUser = validateInitData(String(body.initData || ''));
    if (!tgUser || !tgUser.id) return send(res, 401, { error: 'Telegram যাচাই ব্যর্থ।' });
    let user = await db.get('SELECT * FROM users WHERE telegram_id = ?', [String(tgUser.id)]);
    const startParam = tgUser.__start_param || '';
    let referredBy = null;
    if (startParam.startsWith('ref_')) {
      const inviter = await db.get('SELECT id FROM users WHERE referral_code = ?', [startParam.slice(4).toUpperCase()]);
      if (inviter) referredBy = inviter.id;
    }
    const source = await resolveSource({
      src: body.src || startParam,
      referredBy,
      telegramId: tgUser.id,
    });
    if (!user) {
      const info = await db.run('INSERT INTO users (telegram_id, referred_by, source) VALUES (?, ?, ?)',
        [String(tgUser.id), referredBy, source]);
      const newId = Number(info.lastInsertRowid);
      await db.run('UPDATE users SET referral_code = ? WHERE id = ?', [makeReferralCode(newId), newId]);
      await trackEvent(newId, 'signup_completed', source);
      user = await db.get('SELECT * FROM users WHERE id = ?', [newId]);
    } else {
      user = await updatePendingSource(user, source);
    }
    if (user.banned) return send(res, 403, { error: 'আপনার account বন্ধ করা হয়েছে।' });
    return send(res, 200, { token: await newSession(user.id), user_id: user.id, source: user.source || source });
  }

  // --- Funnel events (anonymous allowed for signup_started) ---
  if (route === '/api/events' && method === 'POST') {
    const allowed = ['signup_started', 'onboarding_step', 'premium_page_viewed', 'share_clicked'];
    const name = String(body.name || '');
    if (!allowed.includes(name)) return send(res, 400, { error: 'unknown event' });
    const u = await authUser(req);
    await trackEvent(u ? u.id : null, name, body.meta || '', String(body.anon_id || '').slice(0, 64));
    return send(res, 201, { ok: true });
  }

  // --- Admin (password from environment) ---
  if (route.startsWith('/api/admin/')) {
    if (!ADMIN_PASSWORD) return send(res, 501, { error: 'ADMIN_PASSWORD set করা নেই।' });
    if (req.headers['x-admin-password'] !== ADMIN_PASSWORD) return send(res, 401, { error: 'Admin password ভুল।' });
    if (route === '/api/admin/setup-bot' && method === 'POST') {
      // One-click bot wiring after BOT_TOKEN is added to the host env:
      // webhook (with secret), Mini App menu button, then verify both.
      // The token and webhook secret never appear in the response.
      if (!BOT_TOKEN) return send(res, 400, { error: 'BOT_TOKEN set করা নেই। আগে hosting এর environment variable এ BOT_TOKEN বসিয়ে আবার deploy করুন, তারপর আবার চেষ্টা করুন।' });
      const appUrl = APP_URL.replace(/\/+$/, '');
      if (!appUrl) return send(res, 400, { error: 'APP_URL set করা নেই। আগে hosting এর environment variable এ APP_URL বসিয়ে আবার deploy করুন।' });
      const webhookUrl = appUrl + '/webhook';
      const allowedUpdates = ['message', 'callback_query', 'pre_checkout_query', 'chat_member', 'my_chat_member'];
      const setWebhook = await telegramApi('setWebhook', {
        url: webhookUrl,
        ...(WEBHOOK_SECRET ? { secret_token: WEBHOOK_SECRET } : {}),
        allowed_updates: allowedUpdates,
      });
      const menuButton = await telegramApi('setChatMenuButton', {
        menu_button: { type: 'web_app', text: 'জীবনসঙ্গী খুলুন', web_app: { url: appUrl } },
      });
      // Private-chat FAQ commands. Best effort: a failure here must not
      // fail the whole bot setup, the commands still work when typed.
      const myCommands = await telegramApi('setMyCommands', {
        commands: [
          { command: 'start', description: 'জীবনসঙ্গী app খুলুন' },
          { command: 'help', description: 'সাহায্য ও সাধারণ প্রশ্ন' },
          { command: 'faq', description: 'সাধারণ প্রশ্নের উত্তর' },
        ],
      });
      const meBot = await telegramApi('getMe', {});
      const webhookInfo = await telegramApi('getWebhookInfo', {});
      const info = (webhookInfo && webhookInfo.result) || {};
      const ok = !!(setWebhook.ok && menuButton.ok && meBot.ok && webhookInfo.ok);
      return send(res, ok ? 200 : 502, {
        ok,
        bot_username: (meBot.result && meBot.result.username) || null,
        bot: meBot.result ? { id: meBot.result.id, username: meBot.result.username || null, first_name: meBot.result.first_name || null } : null,
        webhook_url: info.url || webhookUrl,
        pending_update_count: typeof info.pending_update_count === 'number' ? info.pending_update_count : null,
        allowed_updates: info.allowed_updates || allowedUpdates,
        set_webhook: setWebhook.ok ? true : { ok: false, description: setWebhook.description || 'setWebhook ব্যর্থ হয়েছে' },
        menu_button: menuButton.ok ? menuButton.result : { ok: false, description: menuButton.description || 'setChatMenuButton ব্যর্থ হয়েছে' },
        my_commands: myCommands.ok ? true : { ok: false, description: myCommands.description || 'setMyCommands ব্যর্থ হয়েছে' },
        menu_button_result: menuButton.ok ? menuButton.result : null,
        ...(ok ? {} : { error: 'Bot setup পুরোপুরি হয়নি। উপরের বিবরণ দেখুন।' }),
      });
    }
    if (route === '/api/admin/setup-bot-photo' && method === 'POST') {
      // Set the bot profile photo (logo) from the deployed app assets.
      // Telegram setMyProfilePhoto needs multipart form data: a JSON
      // "photo" field pointing at the attached file part named "logo".
      // The token never appears in the response or in error text.
      if (!BOT_TOKEN) return send(res, 400, { ok: false, error: 'BOT_TOKEN set করা নেই। আগে hosting এর environment variable এ BOT_TOKEN বসিয়ে আবার deploy করুন, তারপর আবার চেষ্টা করুন।' });
      const appUrl = APP_URL.replace(/\/+$/, '');
      if (!appUrl) return send(res, 400, { ok: false, error: 'APP_URL set করা নেই। আগে hosting এর environment variable এ APP_URL বসিয়ে আবার deploy করুন।' });
      const logoUrl = appUrl + '/assets/logo.jpg';
      const clean = (value) => String(value == null ? '' : value).split(BOT_TOKEN).join('[redacted]');
      let logoBuffer;
      try {
        const logoResp = await fetch(logoUrl, {
          headers: { Accept: 'image/jpeg' },
          ...(typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? { signal: AbortSignal.timeout(15000) } : {}),
        });
        if (!logoResp.ok) {
          return send(res, 502, { ok: false, logo_url: logoUrl, status: logoResp.status,
            description: `Logo fetch HTTP ${logoResp.status}`,
            error: `Logo download হয়নি (${logoUrl} থেকে HTTP ${logoResp.status})। আগে logo.jpg সহ deploy হয়েছে কিনা দেখুন।` });
        }
        logoBuffer = Buffer.from(await logoResp.arrayBuffer());
      } catch (e) {
        return send(res, 502, { ok: false, logo_url: logoUrl,
          description: clean(e && e.message),
          error: 'Logo download করা যায়নি: ' + clean(e && e.message) });
      }
      if (!logoBuffer.length || logoBuffer.length > 10 * 1024 * 1024
        || logoBuffer[0] !== 0xff || logoBuffer[1] !== 0xd8) {
        return send(res, 502, { ok: false, logo_url: logoUrl, logo_bytes: logoBuffer.length,
          description: 'Downloaded logo is not a valid JPEG within size limits',
          error: 'Logo file ঠিক JPEG নয় বা আকার বেশি বড়। public/assets/logo.jpg যাচাই করে আবার deploy করুন।' });
      }
      const form = new FormData();
      form.append('photo', JSON.stringify({ type: 'static', photo: 'attach://logo' }));
      form.append('logo', new Blob([logoBuffer], { type: 'image/jpeg' }), 'logo.jpg');
      let tgResp;
      let data;
      try {
        tgResp = await fetch(`${TELEGRAM_API_BASE}/bot${BOT_TOKEN}/setMyProfilePhoto`, {
          method: 'POST',
          body: form,
          ...(typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? { signal: AbortSignal.timeout(30000) } : {}),
        });
        data = await tgResp.json().catch(() => ({ ok: false, description: 'bad telegram response' }));
      } catch (e) {
        return send(res, 502, { ok: false, logo_url: logoUrl, logo_bytes: logoBuffer.length,
          description: clean(e && e.message),
          error: 'Telegram এর সাথে যোগাযোগ করা যায়নি: ' + clean(e && e.message) });
      }
      if (!data || !data.ok) {
        const description = clean((data && data.description) || 'setMyProfilePhoto ব্যর্থ হয়েছে');
        return send(res, 502, { ok: false, logo_url: logoUrl, logo_bytes: logoBuffer.length,
          error_code: (data && data.error_code) || tgResp.status || null,
          description,
          error: 'Telegram bot profile photo বসায়নি: ' + description });
      }
      return send(res, 200, { ok: true,
        description: data.description ? clean(data.description) : null,
        result: data.result === undefined ? true : data.result,
        logo_url: logoUrl, logo_bytes: logoBuffer.length });
    }
    if (route === '/api/admin/profiles' && method === 'GET') {
      const rows = await db.all(
        'SELECT p.*, u.username, u.telegram_id, u.banned, u.is_premium, u.is_verified FROM profiles p JOIN users u ON u.id = p.user_id ORDER BY p.updated_at DESC'
      );
      return send(res, 200, { profiles: rows.map((r) => ({ ...publicProfile(r), username: r.username, telegram_id: r.telegram_id, banned: !!r.banned })) });
    }
    if (route === '/api/admin/reports' && method === 'GET') {
      const rows = await db.all('SELECT * FROM reports ORDER BY created_at DESC LIMIT 200');
      return send(res, 200, { reports: rows });
    }
    if (route === '/api/admin/ban' && method === 'POST') {
      const target = Number(body.user_id);
      const banned = body.banned === false ? 0 : 1;
      await db.run('UPDATE users SET banned = ? WHERE id = ?', [banned, target]);
      if (banned) await db.run('DELETE FROM sessions WHERE user_id = ?', [target]);
      return send(res, 200, { ok: true, user_id: target, banned: !!banned });
    }
    if (route === '/api/admin/stats' && method === 'GET') {
      const count = async (sql) => (await db.get(sql)).c;
      const funnel = {};
      for (const name of ['signup_started','signup_completed','profile_completed','first_like','first_match','premium_page_viewed','share_clicked']) {
        funnel[name] = (await db.get('SELECT COUNT(DISTINCT COALESCE(user_id, anon_id)) AS c FROM events WHERE name = ?', [name])).c;
      }
      const sources = { group: { users: 0, profiles: 0 }, referral: { users: 0, profiles: 0 }, direct: { users: 0, profiles: 0 } };
      const sourceRows = await db.all(`
        SELECT COALESCE(NULLIF(u.source, ''), 'direct') AS source,
          COUNT(*) AS users,
          SUM(CASE WHEN p.user_id IS NOT NULL THEN 1 ELSE 0 END) AS profiles
        FROM users u LEFT JOIN profiles p ON p.user_id = u.id
        GROUP BY COALESCE(NULLIF(u.source, ''), 'direct')`);
      for (const row of sourceRows) {
        if (sources[row.source]) {
          sources[row.source].users = row.users || 0;
          sources[row.source].profiles = row.profiles || 0;
        }
      }
      return send(res, 200, {
        users: await count('SELECT COUNT(*) AS c FROM users'),
        profiles: await count('SELECT COUNT(*) AS c FROM profiles'),
        premium_users: await count("SELECT COUNT(*) AS c FROM users WHERE is_premium = 1 OR (premium_until IS NOT NULL AND premium_until > datetime('now'))"),
        matches: await count("SELECT COUNT(*) AS c FROM interests i1 JOIN interests i2 ON i2.from_id=i1.to_id AND i2.to_id=i1.from_id WHERE i1.kind='like' AND i2.kind='like'") / 2,
        messages: await count('SELECT COUNT(*) AS c FROM messages'),
        reports: await count('SELECT COUNT(*) AS c FROM reports'),
        referrals: await count('SELECT COUNT(*) AS c FROM users WHERE referred_by IS NOT NULL'),
        sources,
        group_funnel: await group.funnelStats(),
        funnel,
      });
    }
    if (route === '/api/admin/automation' && method === 'GET') {
      return send(res, 200, await automation.status());
    }
    if (route === '/api/admin/automation/run' && method === 'POST') {
      const job = String(body.job || '');
      if (job === 'all') {
        const results = [];
        for (const j of automation.AUTOMATIONS) results.push(await automation.runJob(j, { force: true }));
        return send(res, 200, { ok: true, results });
      }
      if (!automation.AUTOMATIONS.includes(job)) return send(res, 400, { error: 'unknown job' });
      return send(res, 200, await automation.runJob(job, { force: true }));
    }
    if (route === '/api/admin/automation/toggle' && method === 'POST') {
      const job = String(body.job || '');
      if (!automation.AUTOMATIONS.includes(job)) return send(res, 400, { error: 'unknown job' });
      await automation.setSetting('auto_' + job, body.enabled ? '1' : '0');
      return send(res, 200, { ok: true, job, enabled: !!body.enabled });
    }
    if (route === '/api/admin/automation/banned-words' && method === 'POST') {
      const words = Array.isArray(body.words) ? body.words.map((w) => String(w).trim()).filter(Boolean).slice(0, 200) : null;
      if (!words) return send(res, 400, { error: 'words list দিন।' });
      await automation.setSetting('banned_words', JSON.stringify(words));
      return send(res, 200, { ok: true, banned_words: words });
    }
    if (route === '/api/admin/automation/flag' && method === 'POST') {
      // Resolve a moderation flag: approve (keep user), ban, or unban (reverse auto-ban).
      const flagId = Number(body.flag_id);
      const action = String(body.action || '');
      const flag = await db.get('SELECT * FROM moderation_flags WHERE id = ?', [flagId]);
      if (!flag) return send(res, 404, { error: 'flag পাওয়া যায়নি।' });
      if (action === 'approve') {
        await db.run("UPDATE moderation_flags SET status = 'approved', resolved_at = datetime('now') WHERE id = ?", [flagId]);
      } else if (action === 'ban') {
        await db.run('UPDATE users SET banned = 1 WHERE id = ?', [flag.user_id]);
        await db.run('DELETE FROM sessions WHERE user_id = ?', [flag.user_id]);
        await db.run("UPDATE moderation_flags SET status = 'banned', resolved_at = datetime('now') WHERE id = ?", [flagId]);
      } else if (action === 'unban') {
        await db.run('UPDATE users SET banned = 0 WHERE id = ?', [flag.user_id]);
        await db.run("UPDATE moderation_flags SET status = 'approved', resolved_at = datetime('now') WHERE id = ?", [flagId]);
      } else return send(res, 400, { error: 'action: approve, ban বা unban' });
      return send(res, 200, { ok: true, flag_id: flagId, action });
    }
    if (route === '/api/admin/payments' && method === 'GET') {
      const rows = await db.all(`
        SELECT pay.*, u.username, p.name AS profile_name
        FROM payments pay
        LEFT JOIN users u ON u.id = pay.user_id
        LEFT JOIN profiles p ON p.user_id = pay.user_id
        ORDER BY pay.id DESC LIMIT 200`);
      const sum = async (sql) => (await db.get(sql)).s || 0;
      const count = async (sql) => (await db.get(sql)).c;
      const completedStars = await sum("SELECT COALESCE(SUM(stars),0) AS s FROM payments WHERE status = 'completed'");
      const refundedStars = await sum("SELECT COALESCE(SUM(stars),0) AS s FROM payments WHERE status = 'refunded'");
      return send(res, 200, {
        payments: rows,
        totals: {
          completed_stars: completedStars,
          refunded_stars: refundedStars,
          net_stars: completedStars,
          today_stars: await sum("SELECT COALESCE(SUM(stars),0) AS s FROM payments WHERE status = 'completed' AND completed_at > datetime('now', '-1 day')"),
          pending_count: await count("SELECT COUNT(*) AS c FROM payments WHERE status = 'pending'"),
          completed_count: await count("SELECT COUNT(*) AS c FROM payments WHERE status = 'completed'"),
          refunded_count: await count("SELECT COUNT(*) AS c FROM payments WHERE status = 'refunded'"),
          failed_count: await count("SELECT COUNT(*) AS c FROM payments WHERE status = 'failed'"),
        },
      });
    }
    if (route === '/api/admin/payments/refund' && method === 'POST') {
      const payment = body.payment_id
        ? await db.get('SELECT * FROM payments WHERE id = ?', [Number(body.payment_id)])
        : await db.get('SELECT * FROM payments WHERE telegram_payment_charge_id = ?', [String(body.charge_id || '')]);
      const r = await refundPayment(payment);
      if (!r.ok) return send(res, r.status, { error: r.error });
      return send(res, 200, { ok: true, payment_id: r.payment_id, status: 'refunded', revoked_until: r.revoked_until });
    }
    // --- Verified badge: automation decides, this is the decision log ---
    // Admin only overrides exceptions (approve / reject / revoke).
    if (route === '/api/admin/verifications' && method === 'GET') {
      const rows = await db.all(`
        SELECT vr.*, u.username, u.telegram_id, u.is_verified, p.name AS profile_name,
               p.district, p.country, p.profession, pay.stars, pay.status AS payment_status
        FROM verification_requests vr
        JOIN users u ON u.id = vr.user_id
        LEFT JOIN profiles p ON p.user_id = vr.user_id
        LEFT JOIN payments pay ON pay.id = vr.payment_id
        ORDER BY (vr.status = 'pending') DESC, vr.id DESC LIMIT 200`);
      const summary = { auto_approved: 0, auto_rejected: 0, expired_incomplete: 0, pending: 0, manual_override: 0 };
      for (const r of rows) {
        if (r.decision === 'auto_approved') summary.auto_approved++;
        else if (r.decision === 'auto_rejected') summary.auto_rejected++;
        else if (r.decision === 'expired_incomplete') summary.expired_incomplete++;
        else if (r.decision && r.decision.startsWith('manual_')) summary.manual_override++;
        if (r.status === 'pending') summary.pending++;
      }
      return send(res, 200, { verifications: rows, summary });
    }
    if (route === '/api/admin/verifications/decide' && method === 'POST') {
      // Manual override for exceptions only. Normal decisions are automated.
      const reqRow = await db.get('SELECT * FROM verification_requests WHERE id = ?', [Number(body.request_id)]);
      if (!reqRow) return send(res, 404, { error: 'আবেদন পাওয়া যায়নি।' });
      const action = String(body.action || '');
      const target = await db.get('SELECT * FROM users WHERE id = ?', [reqRow.user_id]);
      if (action === 'approve') {
        if (reqRow.status === 'approved') return send(res, 409, { error: 'এই আবেদন আগেই অনুমোদিত।' });
        await db.run('UPDATE users SET is_verified = 1 WHERE id = ?', [reqRow.user_id]);
        await db.run("UPDATE verification_requests SET status = 'approved', decision = 'manual_approved', checklist = NULL, checked_at = datetime('now'), resolved_at = datetime('now') WHERE id = ?", [reqRow.id]);
        await automation.log('verification', 'manual_approved', reqRow.user_id, `request ${reqRow.id} admin override`);
        if (target && target.telegram_id) {
          await sendTelegram(target.telegram_id, 'অভিনন্দন! আপনার profile এ যাচাই করা প্রোফাইল badge চালু হয়েছে। এটি সরকারি পরিচয়পত্র যাচাই নয়।');
        }
        return send(res, 200, { ok: true, request_id: reqRow.id, status: 'approved', decision: 'manual_approved' });
      }
      if (action === 'revoke') {
        if (reqRow.status !== 'approved') return send(res, 409, { error: 'শুধু অনুমোদিত badge তোলা যায়।' });
        await db.run('UPDATE users SET is_verified = 0 WHERE id = ?', [reqRow.user_id]);
        await db.run("UPDATE verification_requests SET status = 'revoked', decision = 'manual_revoked', checked_at = datetime('now'), resolved_at = datetime('now') WHERE id = ?", [reqRow.id]);
        await automation.log('verification', 'manual_revoked', reqRow.user_id, `request ${reqRow.id} admin override`);
        if (target && target.telegram_id) {
          await sendTelegram(target.telegram_id, 'আপনার profile থেকে যাচাই করা প্রোফাইল badge তুলে নেওয়া হয়েছে।');
        }
        return send(res, 200, { ok: true, request_id: reqRow.id, status: 'revoked', decision: 'manual_revoked' });
      }
      if (action === 'reject') {
        if (reqRow.status !== 'pending') return send(res, 409, { error: 'শুধু যাচাই বাকি আবেদন বাতিল করা যায়।' });
        await db.run("UPDATE verification_requests SET status = 'rejected', decision = 'manual_rejected', checked_at = datetime('now'), resolved_at = datetime('now') WHERE id = ?", [reqRow.id]);
        // Rejection refunds the Stars through the same refund path. If the
        // refund itself fails, the request stays rejected and the payment
        // remains visible in the admin payments list for manual refund.
        let refund = { ok: false, error: 'payment তথ্য নেই' };
        if (reqRow.payment_id) {
          const payment = await db.get('SELECT * FROM payments WHERE id = ?', [reqRow.payment_id]);
          refund = await refundPayment(payment);
        }
        await automation.log('verification', 'manual_rejected', reqRow.user_id,
          `request ${reqRow.id} admin override${refund.ok ? ', Stars ফেরত হয়েছে' : ', Stars ফেরত হয়নি'}`);
        if (target && target.telegram_id && !refund.ok) {
          await sendTelegram(target.telegram_id, 'দুঃখিত, যাচাই করা প্রোফাইল badge দেওয়া যায়নি। Stars ফেরতের ব্যবস্থা করা হচ্ছে।');
        }
        return send(res, 200, { ok: true, request_id: reqRow.id, status: refund.ok ? 'refunded' : 'rejected',
          decision: 'manual_rejected', refund_ok: !!refund.ok, refund_error: refund.ok ? null : refund.error });
      }
      return send(res, 400, { error: 'action: approve, reject বা revoke' });
    }
    if (route === '/api/admin/notify-daily' && method === 'POST') {
      // Daily new profiles notification hook. Dry run by default.
      // With BOT_TOKEN set and body.send === true it messages Telegram users
      // who have a profile. Run once a day from a scheduler after launch.
      const targets = await db.all('SELECT telegram_id FROM users WHERE telegram_id IS NOT NULL AND banned = 0');
      if (!BOT_TOKEN || body.send !== true) {
        return send(res, 200, { ok: true, dry_run: true, would_notify: targets.length, note: 'BOT_TOKEN আর send=true ছাড়া message যাবে না।' });
      }
      let sent = 0;
      for (const t of targets) {
        if (await sendTelegram(t.telegram_id, 'জীবনসঙ্গীতে আজ নতুন profile এসেছে। দেখে নিন।')) sent++;
      }
      return send(res, 200, { ok: true, dry_run: false, notified: sent });
    }
    return send(res, 404, { error: 'not found' });
  }

  // Everything below needs a logged in user.
  const me = await authUser(req);
  if (!me) return send(res, 401, { error: 'আগে login করুন।' });
  if (me.banned) return send(res, 403, { error: 'আপনার account বন্ধ করা হয়েছে।' });
  // Activity tracking for dormant automation; returning users become visible again.
  try { await db.run("UPDATE users SET last_active_at = datetime('now'), dormant = 0 WHERE id = ?", [me.id]); } catch {}

  if (route === '/api/me' && method === 'GET') {
    const profile = await db.get('SELECT p.*, u.is_premium, u.is_verified FROM profiles p JOIN users u ON u.id = p.user_id WHERE p.user_id = ?', [me.id]);
    if (!me.referral_code) {
      await db.run('UPDATE users SET referral_code = ? WHERE id = ?', [makeReferralCode(me.id), me.id]);
      me.referral_code = (await db.get('SELECT referral_code FROM users WHERE id = ?', [me.id])).referral_code;
    }
    return send(res, 200, {
      user_id: me.id,
      is_premium: isPremiumUser(me),
      premium_until: me.premium_until || null,
      is_verified: !!me.is_verified,
      ...(await verificationInfo(me)),
      referral_code: me.referral_code,
      source: me.source || 'direct',
      group_invite_url: GROUP_INVITE_URL,
      profile: profile ? { ...publicProfile(profile), dob: profile.dob, pref_age_min: profile.pref_age_min, pref_age_max: profile.pref_age_max, pref_district: profile.pref_district, pref_country: profile.pref_country, group_highlight_opt_in: !!profile.group_highlight_opt_in, source: profile.source || me.source || 'direct' } : null,
    });
  }

  // --- Profile create / update ---
  if (route === '/api/profile' && method === 'POST') {
    const name = String(body.name || '').trim();
    const gender = String(body.gender || '');
    const dob = String(body.dob || '');
    const district = String(body.district || '').trim();
    if (!name || name.length > 60) return send(res, 400, { error: 'নাম দিন (সর্বোচ্চ 60 অক্ষর)।' });
    if (!['male', 'female'].includes(gender)) return send(res, 400, { error: 'Gender বেছে নিন।' });
    const age = ageFromDob(dob);
    if (age === null) return send(res, 400, { error: 'সঠিক জন্মতারিখ দিন।' });
    if (age < 18) return send(res, 403, { error: 'জীবনসঙ্গী শুধু 18 বছর বা তার বেশি বয়সীদের জন্য।' });
    if (age > 100) return send(res, 400, { error: 'সঠিক জন্মতারিখ দিন।' });
    if (!district) return send(res, 400, { error: 'জেলা বেছে নিন।' });

    // Optional photo: base64 data URL, jpg/png/webp, max about 1.5 MB decoded.
    // Stored as a data URL in the database photo column, because free hosting
    // disks are ephemeral and uploaded files would vanish on restart.
    let photoPath = null; // null means keep existing
    if (typeof body.photo_data === 'string' && body.photo_data) {
      const m = body.photo_data.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
      if (!m) return send(res, 400, { error: 'ছবি শুধু JPG, PNG বা WebP হতে হবে।' });
      const buf = Buffer.from(m[2], 'base64');
      if (buf.length > 1.5 * 1024 * 1024) return send(res, 400, { error: 'ছবি সর্বোচ্চ 1.5 MB হতে হবে।' });
      photoPath = body.photo_data;
    }

    const existing = await db.get('SELECT photo, group_highlight_opt_in, source FROM profiles WHERE user_id = ?', [me.id]);
    const vals = {
      user_id: me.id,
      name, gender, dob, district,
      country: String(body.country || 'Bangladesh').trim() || 'Bangladesh',
      city: String(body.city || '').trim().slice(0, 60),
      probashi: body.probashi ? 1 : 0,
      profession: String(body.profession || '').trim().slice(0, 80),
      education: String(body.education || '').trim().slice(0, 80),
      marital_status: ['never_married', 'divorced', 'widowed'].includes(body.marital_status) ? body.marital_status : 'never_married',
      religious_practice: String(body.religious_practice || '').trim().slice(0, 40),
      height_cm: Number(body.height_cm) >= 100 && Number(body.height_cm) <= 230 ? Number(body.height_cm) : null,
      about: String(body.about || '').trim().slice(0, 600),
      pref_age_min: Number(body.pref_age_min) >= 18 ? Number(body.pref_age_min) : null,
      pref_age_max: Number(body.pref_age_max) >= 18 ? Number(body.pref_age_max) : null,
      pref_district: String(body.pref_district || '').trim().slice(0, 60),
      pref_country: String(body.pref_country || '').trim().slice(0, 60),
      photo: photoPath !== null ? photoPath : (existing ? existing.photo : ''),
      // Group highlight is opt-in only, default off. Onboarding does not
      // send this field, so an existing choice is preserved.
      group_highlight_opt_in: body.group_highlight_opt_in === undefined
        ? (existing ? existing.group_highlight_opt_in || 0 : 0)
        : (body.group_highlight_opt_in ? 1 : 0),
      source: existing && existing.source && existing.source !== 'direct'
        ? existing.source
        : (me.source || normalizeSource(body.src)),
    };
    if (vals.pref_age_min && vals.pref_age_max && vals.pref_age_min > vals.pref_age_max) {
      return send(res, 400, { error: 'পছন্দের বয়সের range ঠিক করুন।' });
    }
    const cols = ['user_id','name','gender','dob','district','country','city','probashi','profession','education','marital_status','religious_practice','height_cm','about','pref_age_min','pref_age_max','pref_district','pref_country','photo','group_highlight_opt_in','source'];
    const updates = cols.slice(1).map((c) => `${c}=excluded.${c}`).join(', ');
    await db.run(
      `INSERT INTO profiles (${cols.join(',')},updated_at) VALUES (${cols.map(() => '?').join(',')},datetime('now'))
       ON CONFLICT(user_id) DO UPDATE SET ${updates}, updated_at=datetime('now')`,
      cols.map((c) => vals[c])
    );
    if (!existing) {
      await trackEvent(me.id, 'profile_completed', vals.source);
      // Group funnel conversion: profile completion is the onboarding
      // finish line. Only now may the bot private-message this user,
      // because they have opened the app/bot themselves.
      let groupConversion = { converted: false, newly_converted: false };
      if (me.telegram_id) {
        groupConversion = await group.markConverted(me.telegram_id, me.id).catch((e) => {
          console.error('group conversion marking error:', e.message);
          return groupConversion;
        });
      }
      if (me.telegram_id && (groupConversion.newly_converted || vals.source === 'group')) {
        await sendTelegram(me.telegram_id, [
          '🌸 অভিনন্দন! আপনার জীবনসঙ্গী profile তৈরি হয়ে গেছে।',
          'এখন app এ পছন্দের পাত্র পাত্রীর profile দেখে আগ্রহ পাঠান। দুজনের আগ্রহ মিললেই chat খুলবে, ফোন নম্বর গোপন থাকবে।',
          'আপনি আমাদের Telegram গ্রুপে আগেই যোগ দিয়েছেন। গ্রুপে প্রতিদিন profile highlight আর আলোচনা পাবেন, বন্ধুদের invite করলে দুজনেই 7 দিন Premium ফ্রি।',
        ].join('\n'), { buttonText: '💌 Profile দেখা শুরু করুন' });
      }
      // Referral reward: inviter and invitee both get 7 days premium,
      // granted once, only after the invitee completes a real profile.
      const fresh = await db.get('SELECT referred_by, referral_rewarded FROM users WHERE id = ?', [me.id]);
      if (fresh && fresh.referred_by && !fresh.referral_rewarded) {
        await grantPremiumDays(me.id, 7);
        await grantPremiumDays(fresh.referred_by, 7);
        await db.run('UPDATE users SET referral_rewarded = 1 WHERE id = ?', [me.id]);
        await trackEvent(me.id, 'referral_rewarded', String(fresh.referred_by));
      }
    }
    // A pending badge request is re-checked the moment the profile is
    // fixed, so the user does not wait for the hourly automation run.
    let verification = null;
    try {
      const pendingReq = await db.get(
        "SELECT id FROM verification_requests WHERE user_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1", [me.id]);
      if (pendingReq) verification = await automation.evaluateVerification(pendingReq.id);
    } catch (e) { console.error('verification re-check error:', e.message); }
    return send(res, 200, { ok: true, verification });
  }

  // --- Browse with free daily limit ---
  if (route === '/api/browse' && method === 'GET') {
    const myProfile = await db.get('SELECT * FROM profiles WHERE user_id = ?', [me.id]);
    if (!myProfile) return send(res, 400, { error: 'আগে নিজের profile তৈরি করুন।', need_profile: true });
    const today = new Date().toISOString().slice(0, 10);
    const viewedToday = (await db.get('SELECT COUNT(*) AS c FROM profile_views WHERE user_id = ? AND day = ?', [me.id, today])).c;
    const remaining = isPremiumUser(me) ? Infinity : Math.max(0, FREE_VIEWS_PER_DAY - viewedToday);
    if (remaining === 0) {
      return send(res, 200, { profiles: [], remaining_today: 0, limit_reached: true, message: 'আজকের ফ্রি সীমা শেষ। Premium নিলে সীমাহীন profile দেখা যাবে।' });
    }
    const opposite = myProfile.gender === 'male' ? 'female' : 'male';
    let rows = await db.all(`
      SELECT p.*, u.is_premium, u.is_verified FROM profiles p JOIN users u ON u.id = p.user_id
      WHERE p.gender = ? AND p.user_id != ? AND u.banned = 0 AND COALESCE(u.dormant, 0) = 0
        AND p.user_id NOT IN (SELECT to_id FROM interests WHERE from_id = ?)
        AND p.user_id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id = ?)
        AND p.user_id NOT IN (SELECT blocker_id FROM blocks WHERE blocked_id = ?)
      ORDER BY (u.boosted_until IS NOT NULL AND u.boosted_until > datetime('now')) DESC, p.updated_at DESC LIMIT 100
    `, [opposite, me.id, me.id, me.id, me.id]);
    // Apply partner preferences.
    rows = rows.filter((r) => {
      const age = ageFromDob(r.dob);
      if (myProfile.pref_age_min && age < myProfile.pref_age_min) return false;
      if (myProfile.pref_age_max && age > myProfile.pref_age_max) return false;
      if (myProfile.pref_district && r.district.toLowerCase() !== myProfile.pref_district.toLowerCase()) return false;
      if (myProfile.pref_country && r.country.toLowerCase() !== myProfile.pref_country.toLowerCase()) return false;
      return true;
    });
    const take = isPremiumUser(me) ? rows.slice(0, 20) : rows.slice(0, remaining);
    for (const r of take) await db.run('INSERT OR IGNORE INTO profile_views (user_id, viewed_id, day) VALUES (?, ?, ?)', [me.id, r.user_id, today]);
    const newViewed = (await db.get('SELECT COUNT(*) AS c FROM profile_views WHERE user_id = ? AND day = ?', [me.id, today])).c;
    return send(res, 200, {
      profiles: take.map(publicProfile),
      remaining_today: isPremiumUser(me) ? null : Math.max(0, FREE_VIEWS_PER_DAY - newViewed),
      limit_reached: false,
    });
  }

  // --- Interest / pass ---
  if (route === '/api/interest' && method === 'POST') {
    if (me.throttled_until && new Date(me.throttled_until) > new Date()) {
      return send(res, 429, { error: 'অল্প সময়ের জন্য বিরতি নিন, তারপর আবার চেষ্টা করুন।', throttled: true });
    }
    const toId = Number(body.to_id);
    const kind = body.kind === 'pass' ? 'pass' : 'like';
    if (!toId || toId === me.id) return send(res, 400, { error: 'ভুল profile।' });
    const target = await db.get('SELECT id, banned FROM users WHERE id = ?', [toId]);
    if (!target || target.banned) return send(res, 404, { error: 'Profile পাওয়া যায়নি।' });
    if (await isBlockedEitherWay(me.id, toId)) return send(res, 403, { error: 'এই profile এর সাথে যোগাযোগ বন্ধ আছে।' });
    const priorLikes = (await db.get("SELECT COUNT(*) AS c FROM interests WHERE from_id = ? AND kind = 'like'", [me.id])).c;
    await db.run('INSERT INTO interests (from_id, to_id, kind) VALUES (?, ?, ?) ON CONFLICT(from_id, to_id) DO UPDATE SET kind = excluded.kind', [me.id, toId, kind]);
    const mutual = kind === 'like' && await mutualLike(me.id, toId);
    if (kind === 'like' && priorLikes === 0) await trackEvent(me.id, 'first_like');
    if (mutual) await trackEvent(me.id, 'first_match', String(toId));
    return send(res, 200, { ok: true, kind, mutual });
  }

  // --- Matches (mutual likes) ---
  if (route === '/api/matches' && method === 'GET') {
    const rows = await db.all(`
      SELECT p.*, u.is_premium, u.is_verified FROM interests i1
      JOIN interests i2 ON i2.from_id = i1.to_id AND i2.to_id = i1.from_id AND i2.kind = 'like'
      JOIN profiles p ON p.user_id = i1.to_id
      JOIN users u ON u.id = p.user_id
      WHERE i1.from_id = ? AND i1.kind = 'like' AND u.banned = 0
        AND p.user_id NOT IN (SELECT blocked_id FROM blocks WHERE blocker_id = ?)
        AND p.user_id NOT IN (SELECT blocker_id FROM blocks WHERE blocked_id = ?)
    `, [me.id, me.id, me.id]);
    return send(res, 200, { matches: rows.map(publicProfile) });
  }

  // --- Who liked me (premium feature) ---
  if (route === '/api/likes' && method === 'GET') {
    if (!isPremiumUser(me)) {
      const count = (await db.get("SELECT COUNT(*) AS c FROM interests WHERE to_id = ? AND kind = 'like'", [me.id])).c;
      return send(res, 200, { premium_required: true, count, likes: [] });
    }
    const rows = await db.all(`
      SELECT p.*, u.is_premium, u.is_verified FROM interests i
      JOIN profiles p ON p.user_id = i.from_id
      JOIN users u ON u.id = p.user_id
      WHERE i.to_id = ? AND i.kind = 'like' AND u.banned = 0
    `, [me.id]);
    return send(res, 200, { premium_required: false, count: rows.length, likes: rows.map(publicProfile) });
  }

  // --- Chat (mutual interest only) ---
  if (route === '/api/chat' && method === 'GET') {
    const withId = Number(url.searchParams.get('with'));
    if (!withId || !(await mutualLike(me.id, withId)) || await isBlockedEitherWay(me.id, withId)) {
      return send(res, 403, { error: 'দুজনের আগ্রহ মিললেই chat খুলবে।' });
    }
    const rows = await db.all(
      'SELECT id, from_id, to_id, body, created_at FROM messages WHERE (from_id=? AND to_id=?) OR (from_id=? AND to_id=?) ORDER BY id ASC LIMIT 200'
    , [me.id, withId, withId, me.id]);
    return send(res, 200, { messages: rows });
  }
  if (route === '/api/chat' && method === 'POST') {
    if (me.throttled_until && new Date(me.throttled_until) > new Date()) {
      return send(res, 429, { error: 'অল্প সময়ের জন্য বিরতি নিন, তারপর আবার চেষ্টা করুন।', throttled: true });
    }
    const toId = Number(body.to_id);
    const text = String(body.body || '').trim();
    if (!text || text.length > 1000) return send(res, 400, { error: 'Message লিখুন (সর্বোচ্চ 1000 অক্ষর)।' });
    if (!toId || !(await mutualLike(me.id, toId)) || await isBlockedEitherWay(me.id, toId)) {
      return send(res, 403, { error: 'দুজনের আগ্রহ মিললেই chat খুলবে।' });
    }
    if (containsContactInfo(text)) {
      return send(res, 422, {
        error: 'নিরাপত্তার জন্য ফোন নম্বর বা বাইরের যোগাযোগের তথ্য পাঠানো যাবে না। এখানেই কথা বলুন, পরিবারের সাথে কথা বলার সময় হলে আমরা সাহায্য করব।',
        blocked_contact_info: true,
      });
    }
    const info = await db.run('INSERT INTO messages (from_id, to_id, body) VALUES (?, ?, ?)', [me.id, toId, text]);
    return send(res, 201, { ok: true, id: Number(info.lastInsertRowid) });
  }

  // --- Report / block ---
  if (route === '/api/report' && method === 'POST') {
    const reportedId = Number(body.reported_id);
    const reason = String(body.reason || '').trim().slice(0, 500);
    if (!reportedId || reportedId === me.id || !reason) return send(res, 400, { error: 'কারণ লিখুন।' });
    await db.run('INSERT INTO reports (reporter_id, reported_id, reason) VALUES (?, ?, ?)', [me.id, reportedId, reason]);
    return send(res, 201, { ok: true, message: 'Report পেয়েছি। আমরা যাচাই করে ব্যবস্থা নেব।' });
  }
  if (route === '/api/block' && method === 'POST') {
    const blockedId = Number(body.blocked_id);
    if (!blockedId || blockedId === me.id) return send(res, 400, { error: 'ভুল profile।' });
    await db.run('INSERT OR IGNORE INTO blocks (blocker_id, blocked_id) VALUES (?, ?)', [me.id, blockedId]);
    return send(res, 200, { ok: true });
  }

  // --- In-app notifications (automation nudges, digests, reminders) ---
  if (route === '/api/notifications' && method === 'GET') {
    const rows = await db.all('SELECT id, kind, text, created_at FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 50', [me.id]);
    return send(res, 200, { notifications: rows, notify_opt_out: !!me.notify_opt_out });
  }
  if (route === '/api/notifications/opt-out' && method === 'POST') {
    await db.run('UPDATE users SET notify_opt_out = ? WHERE id = ?', [body.opt_out ? 1 : 0, me.id]);
    return send(res, 200, { ok: true, notify_opt_out: !!body.opt_out });
  }

  // --- Telegram group highlight opt-in (default off) ---
  if (route === '/api/profile/group-highlight' && method === 'POST') {
    const profile = await db.get('SELECT user_id FROM profiles WHERE user_id = ?', [me.id]);
    if (!profile) return send(res, 400, { error: 'আগে profile তৈরি করুন।', need_profile: true });
    const optIn = body.opt_in ? 1 : 0;
    await db.run('UPDATE profiles SET group_highlight_opt_in = ? WHERE user_id = ?', [optIn, me.id]);
    return send(res, 200, { ok: true, group_highlight_opt_in: !!optIn,
      note: optIn ? 'গ্রুপে নাম ছবি ছাড়া শুধু বয়স, জেলা, পেশা আর খোঁজের তথ্য দেখানো হবে।' : 'গ্রুপ highlight বন্ধ করা হয়েছে।' });
  }

  // --- Premium / Telegram Stars ---
  if (route === '/api/premium' && method === 'GET') {
    return send(res, 200, {
      is_premium: isPremiumUser(me),
      premium_until: me.premium_until || null,
      boosted_until: me.boosted_until || null,
      is_verified: !!me.is_verified,
      ...(await verificationInfo(me)),
      price_stars: PREMIUM_PRICE_STARS,
      premium_days: PREMIUM_DAYS,
      weekly_price_stars: PREMIUM_WEEKLY_PRICE_STARS,
      weekly_days: PREMIUM_WEEKLY_DAYS,
      boost_price_stars: BOOST_PRICE_STARS,
      boost_days: BOOST_DAYS,
      verified_price_stars: VERIFIED_PRICE_STARS,
      stars_enabled: STARS_ENABLED && !!BOT_TOKEN,
      free: ['Profile তৈরি', `দিনে ${FREE_VIEWS_PER_DAY}টা profile দেখা`, 'আগ্রহ পাঠানো'],
      premium: ['সীমাহীন profile দেখা', 'কে আপনাকে পছন্দ করেছে দেখা', 'দুজনের আগ্রহ মিললে chat', 'Profile সবার আগে দেখানো'],
    });
  }
  if (route === '/api/referral' && method === 'GET') {
    const invited = (await db.get('SELECT COUNT(*) AS c FROM users WHERE referred_by = ?', [me.id])).c;
    const rewarded = (await db.get('SELECT COUNT(*) AS c FROM users WHERE referred_by = ? AND referral_rewarded = 1', [me.id])).c;
    return send(res, 200, {
      referral_code: me.referral_code,
      invite_link: APP_URL ? `${APP_URL}?ref=${me.referral_code}` : `?ref=${me.referral_code}`,
      telegram_start_param: `ref_${me.referral_code}`,
      invited, rewarded,
      group_invite_url: GROUP_INVITE_URL,
      share_text: 'জীবনসঙ্গীতে আমার profile আছে। তুমিও profile তৈরি করো, দুজনেই 7 দিন Premium ফ্রি পাব। আমাদের Telegram গ্রুপেও যোগ দাও: ' + GROUP_INVITE_URL,
      reward_text: 'বন্ধু profile তৈরি করলেই দুজনেই 7 দিন Premium ফ্রি।',
    });
  }
  // --- Telegram Stars invoice (premium + boost) ---
  // Creates a pending payment row first, then a real invoice link via the
  // Bot API. Nothing is granted here: premium/boost is granted only by the
  // webhook successful_payment handler after Telegram confirms payment.
  async function createStarsInvoice(product) {
    const prod = PRODUCTS[product];
    if (!prod) return send(res, 400, { error: 'ভুল product।' });
    if (!BOT_TOKEN || !STARS_ENABLED) {
      return send(res, 501, { error: 'Payment এখনো চালু হয়নি। Bot তৈরি আর Stars test শেষ হলে চালু হবে।' });
    }
    if (!me.telegram_id) {
      return send(res, 400, { error: 'Payment শুধু Telegram app এর ভেতরে করা যাবে। Telegram থেকে জীবনসঙ্গী খুলুন।', telegram_required: true });
    }
    if (product === 'verified') {
      if (me.is_verified) return send(res, 409, { error: 'আপনার profile আগেই যাচাই করা। আবার কেনার দরকার নেই।' });
      const pending = await db.get("SELECT id FROM verification_requests WHERE user_id = ? AND status = 'pending'", [me.id]).catch(() => null);
      if (pending) return send(res, 409, { error: 'আপনার যাচাই বাকি আছে। Profile ঠিক করলেই automation নিজে যাচাই করে badge দেবে, 7 দিনে ঠিক না হলে Stars ফেরত যাবে।' });
    }
    const nonce = crypto.randomBytes(12).toString('hex');
    const payload = `js:${product}:${me.id}:${nonce}`;
    const info = await db.run(
      'INSERT INTO payments (user_id, product, stars, payload, nonce, status, telegram_user_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [me.id, product, prod.price_stars, payload, nonce, 'pending', String(me.telegram_id)]);
    const paymentId = Number(info.lastInsertRowid);
    const data = await telegramApi('createInvoiceLink', {
      title: prod.title,
      description: prod.description,
      payload,
      currency: 'XTR',
      prices: [{ label: prod.label, amount: prod.price_stars }],
    });
    if (!data.ok || !data.result) {
      await db.run("UPDATE payments SET status = 'failed' WHERE id = ?", [paymentId]);
      return send(res, 502, { error: 'Invoice তৈরি করা যায়নি। আবার চেষ্টা করুন।' });
    }
    await trackEvent(me.id, 'invoice_created', product);
    return send(res, 200, { invoice_link: data.result, payment_id: paymentId, product, stars: prod.price_stars });
  }
  if (route === '/api/payments/invoice' && method === 'POST') {
    return createStarsInvoice(String(body.product || 'premium'));
  }
  if (route === '/api/premium/invoice' && method === 'POST') {
    return createStarsInvoice('premium');
  }
  if (route === '/api/boost' && method === 'POST') {
    return createStarsInvoice('boost');
  }
  if (route === '/api/premium/weekly/invoice' && method === 'POST') {
    return createStarsInvoice('premium_weekly');
  }
  if (route === '/api/verified/invoice' && method === 'POST') {
    return createStarsInvoice('verified');
  }

  return send(res, 404, { error: 'not found' });
}

// ---------- Telegram bot webhook (only active when BOT_TOKEN is set) ----------
// Handles /start, pre_checkout_query and successful_payment for Stars.
// Premium/boost is granted here and only here, exactly once per
// telegram_payment_charge_id, after amount and payload validation.
async function answerPreCheckout(id, ok, errorMessage) {
  const payload = { pre_checkout_query_id: id, ok };
  if (!ok) payload.error_message = errorMessage || 'Payment যাচাই করা যায়নি। আবার চেষ্টা করুন।';
  return telegramApi('answerPreCheckoutQuery', payload);
}

async function handlePreCheckout(q) {
  const fail = async (msg) => { await answerPreCheckout(q.id, false, msg); };
  const payment = await db.get('SELECT * FROM payments WHERE payload = ?', [String(q.invoice_payload || '')]);
  if (!payment) return fail('এই invoice টা খুঁজে পাওয়া যাচ্ছে না। App থেকে আবার চেষ্টা করুন।');
  if (payment.status !== 'pending') return fail('এই invoice দিয়ে আগেই payment হয়েছে বা মেয়াদ শেষ।');
  if (q.currency !== 'XTR' || Number(q.total_amount) !== Number(payment.stars)) {
    return fail('Payment এর পরিমাণ মিলছে না। App থেকে আবার চেষ্টা করুন।');
  }
  const user = payment.user_id ? await db.get('SELECT * FROM users WHERE id = ?', [payment.user_id]) : null;
  if (!user || user.banned) return fail('Account পাওয়া যাচ্ছে না।');
  if (user.telegram_id && q.from && String(q.from.id) !== String(user.telegram_id)) {
    return fail('যেই Telegram account দিয়ে app খুলেছেন, সেটা দিয়েই payment করুন।');
  }
  await answerPreCheckout(q.id, true);
}

async function handleSuccessfulPayment(msg) {
  const sp = msg.successful_payment;
  const chargeId = String(sp.telegram_payment_charge_id || '');
  const payload = String(sp.invoice_payload || '');
  const fromId = msg.from && msg.from.id ? String(msg.from.id) : null;
  if (!chargeId) return;
  // Duplicate webhook delivery: already processed, never grant twice.
  const byCharge = await db.get('SELECT * FROM payments WHERE telegram_payment_charge_id = ?', [chargeId]);
  if (byCharge) return;
  let payment = await db.get('SELECT * FROM payments WHERE payload = ?', [payload]);
  if (!payment) {
    // Money arrived for an unknown payload. Record it so the owner can see
    // and refund it from the admin panel. Grant nothing.
    const parts = payload.split(':');
    try {
      await db.run(
        `INSERT INTO payments (user_id, product, stars, payload, status, telegram_user_id,
           telegram_payment_charge_id, provider_payment_charge_id, completed_at)
         VALUES (NULL, ?, ?, ?, 'failed', ?, ?, ?, datetime('now'))`,
        [PRODUCTS[parts[1]] ? parts[1] : 'unknown', Number(sp.total_amount) || 0, payload || null,
         fromId, chargeId, sp.provider_payment_charge_id || null]);
    } catch {}
    console.error('successful_payment with unknown payload, recorded as failed:', payload);
    return;
  }
  if (payment.status === 'completed' || payment.status === 'refunded') return;
  const amountOk = sp.currency === 'XTR' && Number(sp.total_amount) === Number(payment.stars);
  if (!amountOk) {
    await db.run(
      `UPDATE payments SET status = 'failed', telegram_user_id = ?,
         telegram_payment_charge_id = ?, provider_payment_charge_id = ?, completed_at = datetime('now')
       WHERE id = ?`,
      [fromId, chargeId, sp.provider_payment_charge_id || null, payment.id]);
    console.error('successful_payment amount mismatch, not granted:', payment.id, sp.total_amount, payment.stars);
    return;
  }
  const prod = PRODUCTS[payment.product];
  if (!prod || !payment.user_id) return;
  // Claim the payment first (status flip + charge id). Only the run that
  // flips pending -> completed grants the entitlement.
  const claim = await db.run(
    `UPDATE payments SET status = 'completed', telegram_user_id = ?,
       telegram_payment_charge_id = ?, provider_payment_charge_id = ?, completed_at = datetime('now')
     WHERE id = ? AND status = 'pending'`,
    [fromId, chargeId, sp.provider_payment_charge_id || null, payment.id]);
  if (!claim.changes) return;
  await trackEvent(payment.user_id, 'payment_completed', `${payment.product}:${payment.stars}`);
  let text = null;
  if (payment.product === 'verified') {
    // Payment creates the request and automated checks run immediately:
    // clear pass grants the badge now, clear fail refunds, borderline
    // sends the user a fix checklist. The automation sends the decision
    // message itself, so no extra text is sent below.
    const info = await db.run(
      "INSERT OR IGNORE INTO verification_requests (user_id, payment_id, status) VALUES (?, ?, 'pending')",
      [payment.user_id, payment.id]);
    const reqRow = await db.get('SELECT id FROM verification_requests WHERE payment_id = ?', [payment.id]);
    const result = reqRow ? await automation.evaluateVerification(reqRow.id) : null;
    if (!result || result.skipped === 'disabled') {
      text = 'ধন্যবাদ! যাচাই করা প্রোফাইল badge এর আবেদন পেয়েছি। যাচাই শেষ হলে জানিয়ে দেওয়া হবে। অনুমোদন না হলে Stars ফেরত দেওয়া হবে।';
    }
  } else {
    const until = payment.product === 'boost'
      ? await grantBoostDays(payment.user_id, prod.days)
      : await grantPremiumDays(payment.user_id, prod.days);
    const untilText = new Date(until).toLocaleDateString('bn-BD');
    text = payment.product === 'boost'
      ? `ধন্যবাদ! Profile Boost চালু হয়েছে। ${untilText} পর্যন্ত আপনার profile সবার আগে দেখানো হবে।`
      : `ধন্যবাদ! Premium চালু হয়েছে। ${untilText} পর্যন্ত সীমাহীন profile, কে পছন্দ করেছে দেখা আর chat সুবিধা পাবেন।`;
  }
  if (text) await sendTelegram(msg.chat && msg.chat.id ? msg.chat.id : fromId, text);
}

async function handleWebhook(req, res) {
  if (WEBHOOK_SECRET && req.headers['x-telegram-bot-api-secret-token'] !== WEBHOOK_SECRET) {
    return send(res, 401, { error: 'unauthorized' });
  }
  if (!BOT_TOKEN) return send(res, 501, { error: 'BOT_TOKEN set করা নেই।' });
  let update;
  try { update = await readBody(req); } catch { return send(res, 400, { error: 'bad json' }); }
  try {
    if (update.pre_checkout_query) {
      await handlePreCheckout(update.pre_checkout_query);
      return send(res, 200, { ok: true });
    }
    const msg = update.message;
    if (msg && msg.successful_payment) {
      await handleSuccessfulPayment(msg);
      return send(res, 200, { ok: true });
    }
    // FAQ button taps in private chat (faq:* callback data only).
    if (update.callback_query) {
      await privateFaq.handleUpdate(update);
      return send(res, 200, { ok: true });
    }
    // Telegram group: welcome, commands, anti-spam moderation.
    const groupResult = await group.handleUpdate(update);
    if (groupResult) return send(res, 200, { ok: true });
    // Private chat: any message gets a reply into the app with FAQ help
    // (join, search, profile, bio). /start and /help live there too.
    if (msg) await privateFaq.handleUpdate(update);
  } catch (err) {
    // Answer 200 anyway so Telegram does not retry forever; the payment row
    // and logs keep enough state for the owner to reconcile.
    console.error('webhook error:', err);
  }
  return send(res, 200, { ok: true });
}

// ---------- Static files ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
// public/ location differs by host: next to server.js locally/Docker/
// Render/Vercel, but inside the function bundle on Netlify (included_files
// are placed relative to the project root under the working directory,
// while the bundled code may live elsewhere). Pick the first candidate
// that actually contains index.html.
const PUBLIC_DIR = [
  path.join(__dirname, 'public'),
  path.join(process.cwd(), 'public'),
  path.join(__dirname, '..', 'public'),
  path.join(__dirname, '..', '..', 'public'),
].find((dir) => { try { return fs.existsSync(path.join(dir, 'index.html')); } catch { return false; } })
  || path.join(__dirname, 'public');
function serveStatic(req, res, url) {
  const publicDir = PUBLIC_DIR;
  let filePath;
  if (url.pathname === '/') filePath = path.join(publicDir, 'index.html');
  else {
    // Allow subfolders like /assets/hero.webp, but never escape public/.
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    filePath = path.resolve(publicDir, rel);
    if (!filePath.startsWith(publicDir + path.sep)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not found');
    }
  }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found'); }
    const ext = path.extname(filePath).toLowerCase();
    const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };
    // Design graphics rarely change: let phones cache them for a week.
    if (['.webp', '.jpg', '.png', '.svg'].includes(ext)) headers['Cache-Control'] = 'public, max-age=604800';
    res.writeHead(200, headers);
    res.end(data);
  });
}

// ---------- Cron endpoints (serverless automation) ----------
// Vercel Hobby allows one cron run per day, so vercel.json schedules
// /api/cron/daily once daily. For hourly jobs, point a free external cron
// (cron-job.org) at /api/cron/hourly with the secret header. Both are
// idempotent: automation.runDueJobs respects per-job last-run timestamps
// and the DB lock, so overlapping calls cannot double-run a job.
function cronAuthorized(req) {
  if (!CRON_SECRET) return false;
  const auth = req.headers.authorization || '';
  if (auth === 'Bearer ' + CRON_SECRET) return true;
  if (req.headers['x-cron-secret'] === CRON_SECRET) return true;
  return false;
}
// Shared by the HTTP cron endpoints and the Netlify scheduled function
// (netlify/functions/daily.js), which has no HTTP request to authorize.
async function runCronJobs(mode) {
  const results = await automation.runDueJobs();
  if (mode === 'daily' && !results.some((r) => r.job === 'group_marketing')) {
    // The daily cron is timed for a group-marketing slot (see vercel.json
    // and netlify.toml); run that check even if the hourly interval has
    // not elapsed. Slot and once-per-day guards inside group.js prevent
    // duplicate posts.
    results.push(await automation.runJob('group_marketing'));
  }
  return results;
}
async function handleCron(req, res, url) {
  if (!cronAuthorized(req)) return send(res, 401, { error: 'unauthorized' });
  const daily = url.pathname === '/api/cron/daily';
  const results = await runCronJobs(daily ? 'daily' : 'hourly');
  return send(res, 200, {
    ok: true,
    mode: daily ? 'daily' : 'hourly',
    ran: results.map((r) => ({ job: r.job, ok: !!r.ok, skipped: r.skipped || null })),
  });
}

// Opportunistic automation for serverless: intervals do not persist, so on
// incoming requests check (at most every 5 minutes per instance) whether
// the hourly jobs are overdue and kick them off without blocking the
// response. The DB lock + last-run timestamps keep this idempotent across
// concurrent instances. Note: a serverless platform may freeze the
// function after the response, so this is a bonus; the cron endpoints
// above are the reliable trigger.
let lastOpportunisticCheck = 0;
let opportunisticRunning = false;
function maybeTriggerAutomation() {
  if (!IS_SERVERLESS && process.env.AUTOMATION_OPPORTUNISTIC !== '1') return null;
  if (process.env.AUTOMATION_ENABLED === '0') return null;
  const now = Date.now();
  if (opportunisticRunning || now - lastOpportunisticCheck < 5 * 60 * 1000) return null;
  lastOpportunisticCheck = now;
  opportunisticRunning = true;
  const p = (async () => {
    await initDb();
    const last = await automation.getSetting('auto_last_run_moderation', '');
    if (last && now - new Date(last).getTime() < 60 * 60 * 1000) return { skipped: 'not_due' };
    return automation.runDueJobs();
  })()
    .catch((e) => { console.error('opportunistic automation error:', e.message); return null; })
    .finally(() => { opportunisticRunning = false; });
  return p;
}

// Single request handler shared by the long-running server (local, Docker,
// Render) and the serverless entries (api/index.js on Vercel,
// netlify/functions/api.js via netlify/lib/adapter.js).
async function handleRequest(req, res) {
  const url = new URL(req.url, 'http://localhost');
  try {
    await initDb();
    if (url.pathname === '/api/cron/daily' || url.pathname === '/api/cron/hourly') {
      return await handleCron(req, res, url);
    }
    // Fire-and-forget; never blocks the response. Cron paths skip this
    // because they already run the due jobs synchronously.
    maybeTriggerAutomation();
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (url.pathname === '/webhook' && req.method === 'POST') return await handleWebhook(req, res);
    if (url.pathname === '/health') return send(res, 200, { ok: true, app: 'jibonsongi', database: db.kind, serverless: IS_SERVERLESS });
    return serveStatic(req, res, url);
  } catch (err) {
    console.error(err);
    return send(res, 500, { error: 'Server error' });
  }
}

const server = http.createServer(handleRequest);

if (require.main === module) {
  initDb().then(() => server.listen(PORT, () => {
    console.log(`JibonSongi চলছে: http://localhost:${PORT} (database: ${db.kind})`);
    console.log(`Telegram bot: ${BOT_TOKEN ? 'token set আছে' : 'token set নেই (browser demo mode)'}`);
    console.log(`Admin panel: ${ADMIN_PASSWORD ? 'চালু' : 'ADMIN_PASSWORD set নেই, বন্ধ'}`);
    automation.startScheduler();
    console.log('Admin automation: scheduler চালু (moderation/verification/cleanup প্রতি ঘণ্টা, বাকি প্রতিদিন)');
  })).catch((err) => { console.error('Database init ব্যর্থ:', err.message); process.exit(1); });
}
module.exports = { server, db, initDb, automation, group, handleRequest, handler: handleRequest, maybeTriggerAutomation, runCronJobs };
