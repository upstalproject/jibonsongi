'use strict';
/*
  JibonSongi admin automation engine. Zero external dependencies.
  Runs inside the same Node process on intervals, safe on Render free
  (process sleeps when idle; jobs catch up on next wake) and on Turso.
  Duplicate runs are prevented with a DB lock row plus per-job last-run
  timestamps, so a restart or a second instance cannot double-run a job.
  Every automated ban or flag is logged with a reason and is reversible
  from the admin panel. Nothing here spends money or calls paid services:
  Telegram messages go through the user's own bot only when BOT_TOKEN is
  set, otherwise notifications are stored in the DB and shown in-app.
*/

const DEFAULT_BANNED_WORDS = [
  'bkash', 'বিকাশ', 'nagad', 'নগদ', 'rocket', 'রকেট',
  'টাকা পাঠান', 'টাকা পাঠাও', 'send money', 'advance payment', 'অগ্রিম টাকা',
  'registration fee', 'রেজিস্ট্রেশন ফি', 'gift card', 'crypto', 'investment return',
  'লটারি', 'lottery winner', 'visa processing fee', 'ভিসা করে দেব',
];
const crypto = require('crypto');
const AUTOMATIONS = ['moderation', 'verification', 'quality', 'daily_report', 'engagement', 'cleanup', 'group_marketing'];
// How often each job is due. Checked every AUTOMATION_TICK_MS.
const JOB_INTERVALS_MS = {
  moderation: 60 * 60 * 1000,        // hourly
  verification: 60 * 60 * 1000,      // hourly re-check of pending badge requests
  quality: 24 * 60 * 60 * 1000,      // daily
  daily_report: 24 * 60 * 60 * 1000, // daily
  engagement: 24 * 60 * 60 * 1000,   // daily
  cleanup: 60 * 60 * 1000,           // hourly
  group_marketing: 60 * 60 * 1000,   // hourly check, posts in Dhaka morning/evening slots
};

const AUTO_SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS automation_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job TEXT NOT NULL,
  action TEXT NOT NULL,
  user_id INTEGER,
  reason TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS moderation_flags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  source TEXT NOT NULL,
  reason TEXT NOT NULL,
  score INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  sent_via TEXT NOT NULL DEFAULT 'in_app',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS admin_daily_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  day TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

// ---------- Scam / spam scoring ----------
// Returns { score, reasons, clearScam }. A single weak signal never bans:
// clearScam needs a payment destination or several strong signals together.
function scanText(text, bannedWords = DEFAULT_BANNED_WORDS) {
  const t = String(text || '');
  const low = t.toLowerCase();
  const reasons = [];
  let score = 0;
  const hasPhone = /(\+?880|0)1[3-9][\s-]?\d{4}[\s-]?\d{4}/.test(t) || /\+\d[\d\s-]{7,}\d/.test(t);
  const hasLink = /(https?:\/\/|www\.|t\.me\/|wa\.me|bit\.ly|tinyurl)/i.test(t);
  const paymentApp = /(bkash|বিকাশ|nagad|নগদ|rocket|রকেট|upay|উপায়)/i.test(t);
  const moneyAsk = /(টাকা পাঠা|টাকা দাও|টাকা লাগবে|send money|pay me|advance|অগ্রিম|fee|ফি|deposit|জমা দিন|gift card|crypto|investment|লাভ নিশ্চিত|visa|ভিসা)/i.test(t);
  if (paymentApp && hasPhone) { score += 5; reasons.push('payment app এর নম্বর দেওয়া হয়েছে'); }
  else if (paymentApp) { score += 2; reasons.push('payment app এর উল্লেখ'); }
  if (moneyAsk && (hasPhone || hasLink)) { score += 4; reasons.push('টাকা চাওয়া হচ্ছে যোগাযোগের তথ্যসহ'); }
  else if (moneyAsk) { score += 2; reasons.push('টাকা সংক্রান্ত কথা'); }
  if (hasLink) { score += 2; reasons.push('বাইরের link'); }
  if (hasPhone && !paymentApp) { score += 1; reasons.push('ফোন নম্বর'); }
  const hits = bannedWords.filter((w) => w && low.includes(String(w).toLowerCase()));
  // Payment-app words already scored above; count only extra banned words.
  const extraHits = hits.filter((w) => !/(bkash|বিকাশ|nagad|নগদ|rocket|রকেট)/i.test(w));
  if (extraHits.length) { score += Math.min(3, extraHits.length); reasons.push('নিষিদ্ধ শব্দ: ' + extraHits.slice(0, 3).join(', ')); }
  const clearScam = score >= 5;
  return { score, reasons, clearScam };
}

// ---------- Profile photo inspection (no image library) ----------
// Photos are stored as base64 data URLs. Verify the declared type matches
// the actual file signature, the size is reasonable, and read pixel
// dimensions from the header (PNG IHDR, JPEG SOF, WebP VP8/VP8L/VP8X).
function inspectPhoto(photo) {
  if (!photo || typeof photo !== 'string') return { ok: false, reason: 'ছবি নেই' };
  const m = photo.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return { ok: false, reason: 'ছবির format ঠিক নেই (JPG, PNG বা WebP লাগবে)' };
  let buf;
  try { buf = Buffer.from(m[2], 'base64'); } catch { return { ok: false, reason: 'ছবির file পড়া যায়নি' }; }
  if (buf.length < 1024) return { ok: false, reason: 'ছবিটা খুব ছোট বা নষ্ট, পরিষ্কার ছবি দিন' };
  if (buf.length > 1.5 * 1024 * 1024) return { ok: false, reason: 'ছবি 1.5 MB এর বেশি বড়' };
  const hash = crypto.createHash('sha256').update(buf).digest('hex');
  let width = 0, height = 0;
  if (m[1] === 'png') {
    const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (buf.length < 33 || !sig.every((b, i) => buf[i] === b) || buf.toString('ascii', 12, 16) !== 'IHDR') {
      return { ok: false, reason: 'ছবির file টা আসল PNG নয়' };
    }
    width = buf.readUInt32BE(16); height = buf.readUInt32BE(20);
  } else if (m[1] === 'jpeg') {
    if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[buf.length - 2] !== 0xff || buf[buf.length - 1] !== 0xd9) {
      return { ok: false, reason: 'ছবির file টা আসল JPG নয়' };
    }
    let off = 2;
    while (off + 9 < buf.length) {
      if (buf[off] !== 0xff) break;
      const marker = buf[off + 1];
      const len = buf.readUInt16BE(off + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        height = buf.readUInt16BE(off + 5); width = buf.readUInt16BE(off + 7);
        break;
      }
      if (len < 2) break;
      off += 2 + len;
    }
    if (!width || !height) return { ok: false, reason: 'ছবির আকার পড়া যায়নি, অন্য ছবি দিন' };
  } else { // webp
    if (buf.length < 21 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') {
      return { ok: false, reason: 'ছবির file টা আসল WebP নয়' };
    }
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8X' && buf.length >= 30) {
      width = 1 + buf.readUIntLE(24, 3); height = 1 + buf.readUIntLE(27, 3);
    } else if (chunk === 'VP8L' && buf.length >= 25) {
      const b = buf.readUInt32LE(21);
      width = 1 + (b & 0x3fff); height = 1 + ((b >> 14) & 0x3fff);
    } else if (chunk === 'VP8 ' && buf.length >= 30) {
      width = buf.readUInt16LE(26) & 0x3fff; height = buf.readUInt16LE(28) & 0x3fff;
    } else return { ok: false, reason: 'ছবির আকার পড়া যায়নি, অন্য ছবি দিন' };
  }
  if (width < 200 || height < 200) {
    return { ok: false, reason: `ছবিটা খুব ছোট (${width}x${height}), কমপক্ষে 200x200 পরিষ্কার ছবি দিন`, hash, width, height };
  }
  return { ok: true, hash, width, height, bytes: buf.length };
}

function createAutomation(deps) {
  const { db, sendTelegram, ageFromDob, refundPayment, group } = deps;
  const nowIso = () => new Date().toISOString();
  const daysAgoIso = (d) => new Date(Date.now() - d * 86400000).toISOString();

  async function init() {
    await db.exec(AUTO_SCHEMA);
    const cols = async (table) => (await db.all(`PRAGMA table_info(${table})`)).map((c) => c.name);
    const userCols = await cols('users');
    const add = async (table, col, type, existing) => {
      if (!existing.includes(col)) await db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
    };
    await add('users', 'last_active_at', 'TEXT', userCols);
    await add('users', 'dormant', 'INTEGER NOT NULL DEFAULT 0', userCols);
    await add('users', 'notify_opt_out', 'INTEGER NOT NULL DEFAULT 0', userCols);
    await add('users', 'throttled_until', 'TEXT', userCols);
    await add('users', 'premium_reminded_for', 'TEXT', userCols);
    // Auto-verification decision record on each badge request. The table is
    // created by server.js schema before automation.init() runs; guard in
    // case automation is ever used standalone.
    const vrTable = await db.get("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'verification_requests'");
    if (vrTable) {
      const vrCols = await cols('verification_requests');
      await add('verification_requests', 'decision', 'TEXT', vrCols);
      await add('verification_requests', 'score', 'INTEGER', vrCols);
      await add('verification_requests', 'reasons', 'TEXT', vrCols);
      await add('verification_requests', 'checklist', 'TEXT', vrCols);
      await add('verification_requests', 'checked_at', 'TEXT', vrCols);
    }
    if (group) await group.init();
    for (const job of AUTOMATIONS) {
      await db.run('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)', ['auto_' + job, '1']);
    }
    await db.run('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)',
      ['banned_words', JSON.stringify(DEFAULT_BANNED_WORDS)]);
  }

  async function getSetting(key, fallback = '') {
    const row = await db.get('SELECT value FROM settings WHERE key = ?', [key]);
    return row ? row.value : fallback;
  }
  async function setSetting(key, value) {
    await db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      [key, String(value)]);
  }
  async function log(job, action, userId, reason) {
    await db.run('INSERT INTO automation_log (job, action, user_id, reason) VALUES (?, ?, ?, ?)',
      [job, action, userId || null, String(reason || '').slice(0, 500)]);
  }
  async function bannedWords() {
    const envWords = (process.env.BANNED_WORDS || '').split(',').map((s) => s.trim()).filter(Boolean);
    try {
      const saved = JSON.parse(await getSetting('banned_words', '[]'));
      return [...new Set([...(Array.isArray(saved) ? saved : []), ...envWords])];
    } catch { return [...DEFAULT_BANNED_WORDS, ...envWords]; }
  }
  async function notify(user, kind, text) {
    let via = 'in_app';
    if (user.telegram_id && sendTelegram) {
      const ok = await sendTelegram(user.telegram_id, text);
      if (ok) via = 'telegram';
    }
    await db.run('INSERT INTO notifications (user_id, kind, text, sent_via) VALUES (?, ?, ?, ?)',
      [user.id, kind, text, via]);
    return via;
  }
  async function recentlyNotified(userId, kind, days) {
    const row = await db.get(
      'SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND kind = ? AND created_at > ?',
      [userId, kind, daysAgoIso(days).replace('T', ' ').slice(0, 19)]);
    return row.c > 0;
  }

  // DB lock: only one runner at a time, lock auto-expires after 10 minutes.
  async function acquireLock() {
    const until = new Date(Date.now() + 10 * 60000).toISOString();
    await db.run('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)', ['automation_lock_until', '']);
    const info = await db.run(
      "UPDATE settings SET value = ? WHERE key = 'automation_lock_until' AND (value = '' OR value < ?)",
      [until, nowIso()]);
    return info.changes > 0;
  }
  async function releaseLock() { await setSetting('automation_lock_until', ''); }

  async function flagUser(userId, source, reason, score, status) {
    const existing = await db.get(
      "SELECT id FROM moderation_flags WHERE user_id = ? AND source = ? AND reason = ? AND status = 'pending'",
      [userId, source, reason]);
    if (existing) return existing.id;
    const info = await db.run(
      'INSERT INTO moderation_flags (user_id, source, reason, score, status) VALUES (?, ?, ?, ?, ?)',
      [userId, source, reason, score, status]);
    return Number(info.lastInsertRowid);
  }
  async function autoBan(userId, reason) {
    await db.run('UPDATE users SET banned = 1 WHERE id = ?', [userId]);
    await db.run('DELETE FROM sessions WHERE user_id = ?', [userId]);
    await flagUser(userId, 'automation', reason, 99, 'auto_banned');
    await log('moderation', 'auto_ban', userId, reason);
  }

  // ---------- Job 1: auto-moderation ----------
  async function jobModeration() {
    const words = await bannedWords();
    let flagged = 0, banned = 0, scannedProfiles = 0, scannedMessages = 0;
    const profiles = await db.all(
      'SELECT p.user_id, p.name, p.about, p.profession, u.banned FROM profiles p JOIN users u ON u.id = p.user_id WHERE u.banned = 0');
    for (const p of profiles) {
      scannedProfiles++;
      const r = scanText([p.name, p.about, p.profession].join(' '), words);
      if (r.clearScam) { await autoBan(p.user_id, 'Profile এ প্রতারণার স্পষ্ট চিহ্ন: ' + r.reasons.join('; ')); banned++; }
      else if (r.score >= 2) {
        const before = (await db.get("SELECT COUNT(*) AS c FROM moderation_flags WHERE user_id = ? AND status = 'pending'", [p.user_id])).c;
        await flagUser(p.user_id, 'profile', r.reasons.join('; '), r.score, 'pending');
        if (!before) { flagged++; await log('moderation', 'flag_profile', p.user_id, r.reasons.join('; ')); }
      }
    }
    // Chat messages newer than the last scanned id.
    const lastId = Number(await getSetting('moderation_last_message_id', '0')) || 0;
    const messages = await db.all(
      'SELECT m.id, m.from_id, m.body FROM messages m JOIN users u ON u.id = m.from_id WHERE m.id > ? AND u.banned = 0 ORDER BY m.id ASC LIMIT 500',
      [lastId]);
    let maxId = lastId;
    for (const m of messages) {
      scannedMessages++;
      maxId = Math.max(maxId, m.id);
      const r = scanText(m.body, words);
      if (r.clearScam) {
        const already = await db.get('SELECT banned FROM users WHERE id = ?', [m.from_id]);
        if (already && !already.banned) { await autoBan(m.from_id, 'Chat এ প্রতারণার স্পষ্ট চিহ্ন: ' + r.reasons.join('; ')); banned++; }
      } else if (r.score >= 2) {
        await flagUser(m.from_id, 'chat', r.reasons.join('; '), r.score, 'pending');
        flagged++;
        await log('moderation', 'flag_chat', m.from_id, r.reasons.join('; '));
      }
    }
    if (maxId > lastId) await setSetting('moderation_last_message_id', String(maxId));
    // Repeated identical messages to many people = spam pattern.
    const repeats = await db.all(`
      SELECT from_id, body, COUNT(*) AS c, COUNT(DISTINCT to_id) AS people
      FROM messages WHERE created_at > datetime('now', '-1 day')
      GROUP BY from_id, body HAVING c >= 5 AND people >= 3`);
    for (const rep of repeats) {
      const u = await db.get('SELECT banned FROM users WHERE id = ?', [rep.from_id]);
      if (u && !u.banned) {
        await flagUser(rep.from_id, 'spam_repeat', `একই message ${rep.c} বার ${rep.people} জনকে পাঠানো হয়েছে`, 3, 'pending');
        await db.run('UPDATE users SET throttled_until = ? WHERE id = ?',
          [new Date(Date.now() + 3600000).toISOString(), rep.from_id]);
        flagged++;
        await log('moderation', 'flag_spam_repeat_throttle', rep.from_id, `একই message ${rep.c} বার`);
      }
    }
    return { scanned_profiles: scannedProfiles, scanned_messages: scannedMessages, flagged, auto_banned: banned };
  }

  // ---------- Job: auto-verification of paid badge requests ----------
  // The badge means "যাচাই করা প্রোফাইল": profile completeness, a real
  // photo, and scam/duplicate checks passed. It is NOT government ID
  // verification, and user-facing text says so. Clear pass approves at
  // once, clear fail rejects with an automatic Stars refund, borderline
  // stays pending with a Bangla fix checklist and is re-checked on every
  // profile update and hourly; still incomplete after 7 days it is
  // rejected and refunded. Admin manual override stays available.
  const BIO_MIN_CHARS = 20;
  const VERIFICATION_PENDING_MAX_DAYS = 7;

  async function evaluateVerification(requestId, { force = false } = {}) {
    const reqRow = await db.get('SELECT * FROM verification_requests WHERE id = ?', [Number(requestId)]);
    if (!reqRow) return { ok: false, skipped: 'not_found' };
    if (reqRow.status !== 'pending') return { ok: true, skipped: 'already_decided', status: reqRow.status };
    if (!force && !(await isEnabled('verification'))) {
      return { ok: true, skipped: 'disabled', status: 'pending', decision: 'pending' };
    }
    const user = await db.get('SELECT * FROM users WHERE id = ?', [reqRow.user_id]);
    if (!user) return { ok: false, skipped: 'user_not_found' };
    const profile = await db.get('SELECT * FROM profiles WHERE user_id = ?', [reqRow.user_id]);
    const words = await bannedWords();
    const hardFails = [];   // clear fail: reject + refund now
    const holds = [];       // borderline: pending + fix checklist
    const notes = [];
    let score = 100;
    const hold = (fix, deduct) => { holds.push(fix); score -= deduct; };

    if (user.banned) { hardFails.push('account বন্ধ করা হয়েছে'); score -= 60; }
    if (!user.telegram_id) hold('Telegram app থেকে জীবনসঙ্গী খুলে আবার চেষ্টা করুন', 15);

    if (!profile) {
      hold('আগে নিজের profile সম্পূর্ণ তৈরি করুন (নাম, জন্মতারিখ, জেলা, পেশা, বৈবাহিক অবস্থা, নিজের সম্পর্কে লেখা, কেমন সঙ্গী চান, ছবি)', 50);
    } else {
      if (!profile.name || profile.name.trim().length < 2) hold('profile এ আসল নাম দিন', 8);
      if (!['male', 'female'].includes(profile.gender)) hold('profile এ পাত্র না পাত্রী বেছে নিন', 8);
      const age = ageFromDob ? ageFromDob(profile.dob) : null;
      if (age === null) hold('profile এ সঠিক জন্মতারিখ দিন', 8);
      else if (age < 18) { hardFails.push('বয়স 18 বছরের কম'); score -= 60; }
      else if (age > 100) hold('profile এ সঠিক জন্মতারিখ দিন', 8);
      if (!profile.district || !profile.district.trim()) hold('profile এ জেলা বেছে নিন', 8);
      if (!profile.profession || !profile.profession.trim()) hold('profile এ পেশা লিখুন', 8);
      if (!['never_married', 'divorced', 'widowed'].includes(profile.marital_status)) hold('profile এ বৈবাহিক অবস্থা বেছে নিন', 8);
      if (!profile.about || profile.about.trim().length < BIO_MIN_CHARS) {
        hold(`নিজের সম্পর্কে কমপক্ষে ${BIO_MIN_CHARS} অক্ষর লিখুন (পরিবার, কাজ, কেমন জীবন চান)`, 8);
      }
      const lookingFor = profile.pref_age_min || profile.pref_age_max
        || (profile.pref_district && profile.pref_district.trim())
        || (profile.pref_country && profile.pref_country.trim());
      if (!lookingFor) hold('কেমন সঙ্গী চান তা বেছে নিন (পছন্দের বয়স, জেলা বা দেশ)', 8);

      // Photo: present, real image, reasonable size/dimensions, not a copy
      // of a verified or banned account's photo, no name+photo duplicate.
      const photo = inspectPhoto(profile.photo);
      if (!photo.ok) hold(photo.reason, 25);
      else {
        notes.push(`ছবি ঠিক আছে (${photo.width}x${photo.height})`);
        const others = await db.all(`
          SELECT p.user_id, p.name, p.photo, u.banned, u.is_verified
          FROM profiles p JOIN users u ON u.id = p.user_id
          WHERE p.user_id != ? AND p.photo != ''
            AND (p.photo = ? OR u.is_verified = 1 OR u.banned = 1 OR lower(p.name) = lower(?))`,
          [reqRow.user_id, profile.photo, profile.name || '']);
        for (const o of others) {
          const other = inspectPhoto(o.photo);
          if (!other.hash || other.hash !== photo.hash) continue;
          if (o.banned) { hardFails.push('ছবিটি বন্ধ করা একটি account এর ছবির সাথে মিলে গেছে'); score -= 60; }
          else if (o.is_verified) { hardFails.push('ছবিটি অন্য যাচাই করা profile এর ছবির সাথে মিলে গেছে'); score -= 60; }
          else if ((o.name || '').trim().toLowerCase() === (profile.name || '').trim().toLowerCase()) {
            hardFails.push('একই নাম আর ছবি দিয়ে আরেকটি profile আছে'); score -= 60;
          } else {
            hold('ছবিটি অন্য একটি profile এও আছে, নিজের আলাদা ছবি দিন', 20);
          }
          break;
        }
      }

      // Scam pattern in profile text reuses the moderation scanner.
      const scan = scanText([profile.name, profile.about, profile.profession].join(' '), words);
      if (scan.clearScam) { hardFails.push('profile এ প্রতারণার চিহ্ন: ' + scan.reasons.join('; ')); score -= 50; }
      else if (scan.score >= 2) hold('profile থেকে টাকা, নম্বর বা বাইরের link জাতীয় কথা সরিয়ে ফেলুন', 15);
      else if (scan.score === 1) { score -= 5; notes.push('profile লেখায় হালকা সন্দেহের চিহ্ন'); }
    }

    // Open moderation flags: a serious one holds the badge until resolved.
    try {
      const flag = await db.get(
        "SELECT MAX(score) AS s FROM moderation_flags WHERE user_id = ? AND status = 'pending'", [reqRow.user_id]);
      if (flag && flag.s >= 3) hold('আপনার account এর একটি যাচাই বাকি আছে, শেষ হলে নিজে থেকে জানিয়ে দেওয়া হবে', 20);
      else if (flag && flag.s >= 1) { score -= 5; notes.push('account এ হালকা flag আছে'); }
    } catch { /* flags table exists after init; ignore on very old DBs */ }

    // Brand-new accounts are not punished if onboarding is fully complete;
    // age only lowers the score a little.
    const accountAgeHours = (Date.now() - new Date(String(user.created_at).replace(' ', 'T') + 'Z')) / 3600000;
    if (accountAgeHours < 1) { score -= 5; notes.push('নতুন account (1 ঘণ্টার কম)'); }

    score = Math.max(0, Math.min(100, score));
    const reasons = [...hardFails, ...holds, ...notes];
    const requestAgeDays = (Date.now() - new Date(String(reqRow.created_at).replace(' ', 'T') + 'Z')) / 86400000;
    const saveDecision = async (status, decision, checklist) => {
      await db.run(
        `UPDATE verification_requests SET status = ?, decision = ?, score = ?, reasons = ?,
           checklist = ?, checked_at = datetime('now'),
           resolved_at = CASE WHEN ? = 'pending' THEN resolved_at ELSE datetime('now') END
         WHERE id = ?`,
        [status, decision, score, JSON.stringify(reasons),
         checklist ? JSON.stringify(checklist) : null, status, reqRow.id]);
    };

    // Clear fail, or borderline that stayed incomplete for 7 days:
    // reject and refund the Stars through the shared refund path.
    const expired = !hardFails.length && holds.length && requestAgeDays > VERIFICATION_PENDING_MAX_DAYS;
    if (hardFails.length || expired) {
      const decision = expired ? 'expired_incomplete' : 'auto_rejected';
      const category = expired
        ? `${VERIFICATION_PENDING_MAX_DAYS} দিনেও profile সম্পূর্ণ হয়নি`
        : hardFails[0];
      if (expired) reasons.unshift(category);
      await saveDecision('rejected', decision, holds.length ? holds : null);
      let refund = { ok: false, error: 'payment তথ্য নেই' };
      if (reqRow.payment_id && refundPayment) {
        const payment = await db.get('SELECT * FROM payments WHERE id = ?', [reqRow.payment_id]);
        if (payment) refund = await refundPayment(payment);
      }
      await log('verification', decision, reqRow.user_id,
        `score ${score}: ${category}${refund.ok ? ', Stars ফেরত হয়েছে' : ', Stars ফেরত হয়নি: ' + (refund.error || '')}`);
      await notify({ id: user.id, telegram_id: user.telegram_id }, 'verification_rejected',
        `দুঃখিত, যাচাই করা প্রোফাইল badge দেওয়া যায়নি। কারণের ধরন: ${category}। `
        + (refund.ok ? 'আপনার Stars ফেরত দেওয়া হয়েছে।' : 'Stars ফেরতের ব্যবস্থা করা হচ্ছে।')
        + ' profile ঠিক করে আবার আবেদন করতে পারবেন।');
      const after = await db.get('SELECT status FROM verification_requests WHERE id = ?', [reqRow.id]);
      return { ok: true, decision, status: after ? after.status : 'rejected', score, reasons, refund_ok: !!refund.ok };
    }

    // Borderline: stay pending, send the fix checklist only when it changed
    // (first check always sends), re-check on profile update and hourly.
    if (holds.length) {
      const checklistJson = JSON.stringify(holds);
      const changed = reqRow.checklist !== checklistJson;
      await saveDecision('pending', 'pending', holds);
      await log('verification', 'verification_pending', reqRow.user_id, `score ${score}: বাকি ${holds.join('; ')}`);
      if (changed) {
        await notify({ id: user.id, telegram_id: user.telegram_id }, 'verification_checklist',
          'আপনার যাচাই করা প্রোফাইল badge এর যাচাই বাকি আছে। নিচের বিষয়গুলো ঠিক করলেই automation নিজে আবার যাচাই করে badge দিয়ে দেবে:\n'
          + holds.map((h) => '• ' + h).join('\n')
          + `\n${VERIFICATION_PENDING_MAX_DAYS} দিনের মধ্যে ঠিক না হলে Stars ফেরত দেওয়া হবে।`);
      }
      return { ok: true, decision: 'pending', status: 'pending', score, reasons, checklist: holds };
    }

    // Clear pass: approve immediately, no admin wait.
    await db.run('UPDATE users SET is_verified = 1 WHERE id = ?', [reqRow.user_id]);
    await saveDecision('approved', 'auto_approved', null);
    await log('verification', 'verification_auto_approved', reqRow.user_id, `score ${score}: সব যাচাই pass`);
    try {
      await db.run('INSERT INTO events (user_id, name, meta) VALUES (?, ?, ?)',
        [reqRow.user_id, 'verification_auto_approved', String(score)]);
    } catch {}
    await notify({ id: user.id, telegram_id: user.telegram_id }, 'verification_approved',
      'অভিনন্দন! আপনার profile এ যাচাই করা প্রোফাইল badge চালু হয়েছে। '
      + 'Profile সম্পূর্ণতা, ছবি আর প্রতারণা/duplicate যাচাই শেষে automation নিজে অনুমোদন দিয়েছে। '
      + 'মনে রাখবেন, এটি সরকারি পরিচয়পত্র যাচাই নয়।');
    return { ok: true, decision: 'auto_approved', status: 'approved', score, reasons };
  }

  async function jobVerification() {
    const pending = await db.all(
      "SELECT id FROM verification_requests WHERE status = 'pending' ORDER BY id ASC LIMIT 200");
    const counts = { checked: 0, auto_approved: 0, auto_rejected: 0, expired_refunded: 0, still_pending: 0 };
    for (const row of pending) {
      const r = await evaluateVerification(row.id, { force: true });
      counts.checked++;
      if (r.decision === 'auto_approved') counts.auto_approved++;
      else if (r.decision === 'auto_rejected') counts.auto_rejected++;
      else if (r.decision === 'expired_incomplete') counts.expired_refunded++;
      else counts.still_pending++;
    }
    return counts;
  }

  // ---------- Job 2: profile quality + dormant ----------
  async function jobQuality() {
    let nudged = 0, photoReminders = 0, dormant = 0;
    const rows = await db.all(`
      SELECT p.*, u.telegram_id, u.last_active_at, u.dormant, u.created_at AS user_created
      FROM profiles p JOIN users u ON u.id = p.user_id WHERE u.banned = 0`);
    for (const p of rows) {
      const user = { id: p.user_id, telegram_id: p.telegram_id };
      const missing = [];
      if (!p.photo) missing.push('ছবি');
      if (!p.profession) missing.push('পেশা');
      if (!p.education) missing.push('শিক্ষা');
      if (!p.about) missing.push('নিজের সম্পর্কে লেখা');
      const profileAgeDays = (Date.now() - new Date(p.user_created.replace(' ', 'T') + 'Z')) / 86400000;
      if (!p.photo && profileAgeDays >= 3 && !(await recentlyNotified(p.user_id, 'photo_reminder', 7))) {
        await notify(user, 'photo_reminder', 'জীবনসঙ্গী: আপনার profile এ ছবি নেই। ছবি দিলে আগ্রহ পাওয়ার সম্ভাবনা অনেক বাড়ে।');
        photoReminders++;
        await log('quality', 'photo_reminder', p.user_id, '3 দিনের বেশি ছবি নেই');
      } else if (missing.length >= 2 && !(await recentlyNotified(p.user_id, 'profile_nudge', 7))) {
        await notify(user, 'profile_nudge', `জীবনসঙ্গী: আপনার profile অসম্পূর্ণ (${missing.join(', ')} বাকি)। পূরণ করলে ভালো match পাবেন।`);
        nudged++;
        await log('quality', 'profile_nudge', p.user_id, 'বাকি: ' + missing.join(', '));
      }
      const lastActive = p.last_active_at || p.updated_at;
      const inactiveDays = (Date.now() - new Date(String(lastActive).replace(' ', 'T') + (String(lastActive).endsWith('Z') ? '' : 'Z'))) / 86400000;
      if (inactiveDays >= 30 && !p.dormant) {
        await db.run('UPDATE users SET dormant = 1 WHERE id = ?', [p.user_id]);
        dormant++;
        await log('quality', 'marked_dormant', p.user_id, `${Math.floor(inactiveDays)} দিন নিষ্ক্রিয়`);
      }
    }
    return { nudged, photo_reminders: photoReminders, marked_dormant: dormant };
  }

  // ---------- Job 3: daily admin report ----------
  async function buildDailyReport() {
    const since = "datetime('now', '-1 day')";
    const count = async (sql) => (await db.get(sql)).c;
    // Payments table may not exist on a very old database; report 0 then.
    const sumStars = async (sql) => { try { return (await db.get(sql)).s || 0; } catch { return 0; } };
    const stats = {
      new_users: await count(`SELECT COUNT(*) AS c FROM users WHERE created_at > ${since}`),
      profiles_completed: await count(`SELECT COUNT(*) AS c FROM events WHERE name = 'profile_completed' AND created_at > ${since}`),
      matches: await count(`SELECT COUNT(*) AS c FROM events WHERE name = 'first_match' AND created_at > ${since}`),
      chats: await count(`SELECT COUNT(*) AS c FROM messages WHERE created_at > ${since}`),
      reports: await count(`SELECT COUNT(*) AS c FROM reports WHERE created_at > ${since}`),
      auto_bans: await count(`SELECT COUNT(*) AS c FROM automation_log WHERE action = 'auto_ban' AND created_at > ${since}`),
      pending_flags: await count("SELECT COUNT(*) AS c FROM moderation_flags WHERE status = 'pending'"),
      total_users: await count('SELECT COUNT(*) AS c FROM users'),
      total_profiles: await count('SELECT COUNT(*) AS c FROM profiles'),
      premium_users: await count("SELECT COUNT(*) AS c FROM users WHERE is_premium = 1 OR (premium_until IS NOT NULL AND premium_until > datetime('now'))"),
      stars_earned_today: await sumStars(`SELECT COALESCE(SUM(stars),0) AS s FROM payments WHERE status = 'completed' AND completed_at > ${since}`),
      stars_refunded_today: await sumStars(`SELECT COALESCE(SUM(stars),0) AS s FROM payments WHERE status = 'refunded' AND refunded_at > ${since}`),
      stars_total_completed: await sumStars("SELECT COALESCE(SUM(stars),0) AS s FROM payments WHERE status = 'completed'"),
      verified_auto_approved_today: await count(`SELECT COUNT(*) AS c FROM automation_log WHERE action = 'verification_auto_approved' AND created_at > ${since}`),
      verified_auto_rejected_today: await count(`SELECT COUNT(*) AS c FROM automation_log WHERE action IN ('auto_rejected','expired_incomplete') AND created_at > ${since}`),
      group_welcomes_today: await sumStars(`SELECT COUNT(*) AS s FROM group_events WHERE kind = 'welcome' AND created_at > ${since}`),
      group_posts_today: await sumStars(`SELECT COUNT(*) AS s FROM group_posts WHERE status = 'sent' AND created_at > ${since}`),
      group_spam_deleted_today: await sumStars(`SELECT COUNT(*) AS s FROM group_events WHERE kind = 'spam_deleted' AND created_at > ${since}`),
      group_muted_today: await sumStars(`SELECT COUNT(*) AS s FROM group_events WHERE kind = 'user_muted' AND created_at > ${since}`),
      group_joins_today: await sumStars(`SELECT COUNT(*) AS s FROM group_joins WHERE joined_at > ${since}`),
      group_onboarded_today: await sumStars(`SELECT COUNT(*) AS s FROM group_joins WHERE converted_at > ${since}`),
      group_joins_total: await sumStars('SELECT COUNT(*) AS s FROM group_joins'),
      group_onboarded_total: await sumStars("SELECT COUNT(*) AS s FROM group_joins WHERE status = 'converted'"),
      group_pending_onboarding: await sumStars("SELECT COUNT(*) AS s FROM group_joins WHERE status = 'pending' AND left_at IS NULL"),
      source_group_users_today: await sumStars(`SELECT COUNT(*) AS s FROM users WHERE source = 'group' AND created_at > ${since}`),
      source_referral_users_today: await sumStars(`SELECT COUNT(*) AS s FROM users WHERE source = 'referral' AND created_at > ${since}`),
      source_direct_users_today: await sumStars(`SELECT COUNT(*) AS s FROM users WHERE COALESCE(NULLIF(source, ''), 'direct') = 'direct' AND created_at > ${since}`),
    };
    stats.group_conversion_rate = stats.group_joins_total
      ? Math.round((stats.group_onboarded_total / stats.group_joins_total) * 1000) / 10
      : 0;
    const day = new Date().toISOString().slice(0, 10);
    const body = [
      `জীবনসঙ্গী daily report (${day})`,
      `নতুন user: ${stats.new_users}`,
      `Profile সম্পূর্ণ: ${stats.profiles_completed}`,
      `নতুন match: ${stats.matches}`,
      `Chat message: ${stats.chats}`,
      `Report: ${stats.reports}`,
      `Auto-ban: ${stats.auto_bans}`,
      `যাচাই বাকি flag: ${stats.pending_flags}`,
      `Verified badge auto-অনুমোদন: ${stats.verified_auto_approved_today}, auto-বাতিল: ${stats.verified_auto_rejected_today}`,
      `আজকের Stars আয়: ${stats.stars_earned_today} ⭐${stats.stars_refunded_today ? `, refund: ${stats.stars_refunded_today} ⭐` : ''}`,
      `মোট Stars আয়: ${stats.stars_total_completed} ⭐`,
      `Telegram group: নতুন সদস্য welcome ${stats.group_welcomes_today}, post ${stats.group_posts_today}, spam মুছেছে ${stats.group_spam_deleted_today}, mute ${stats.group_muted_today}`,
      `Group onboarding: আজ join ${stats.group_joins_today}, আজ profile সম্পূর্ণ ${stats.group_onboarded_today}, মোট conversion ${stats.group_onboarded_total}/${stats.group_joins_total} (${stats.group_conversion_rate}%), বাকি ${stats.group_pending_onboarding} জন`,
      `আজকের source: group ${stats.source_group_users_today}, referral ${stats.source_referral_users_today}, direct ${stats.source_direct_users_today}`,
      `মোট user: ${stats.total_users}, profile: ${stats.total_profiles}, premium: ${stats.premium_users}`,
    ].join('\n');
    return { day, body, stats };
  }
  async function jobDailyReport() {
    const { day, body, stats } = await buildDailyReport();
    await db.run('INSERT INTO admin_daily_reports (day, body) VALUES (?, ?)', [day, body]);
    let sent = false;
    const adminTg = process.env.ADMIN_TELEGRAM_ID || '';
    if (adminTg && sendTelegram) sent = !!(await sendTelegram(adminTg, body));
    await log('daily_report', sent ? 'report_sent_telegram' : 'report_stored', null, day);
    return { day, sent_to_admin_telegram: sent, stats };
  }

  // ---------- Job 4: daily engagement ----------
  async function jobEngagement() {
    let digests = 0, expiryReminders = 0;
    const users = await db.all(`
      SELECT u.id, u.telegram_id, u.premium_until, u.premium_reminded_for, p.gender, p.pref_age_min, p.pref_age_max, p.pref_district, p.pref_country
      FROM users u JOIN profiles p ON p.user_id = u.id
      WHERE u.banned = 0 AND u.dormant = 0 AND u.notify_opt_out = 0`);
    const newProfiles = await db.all(`
      SELECT p.* FROM profiles p JOIN users u ON u.id = p.user_id
      WHERE u.banned = 0 AND u.dormant = 0 AND p.updated_at > datetime('now', '-1 day')`);
    for (const u of users) {
      const opposite = u.gender === 'male' ? 'female' : 'male';
      const matches = newProfiles.filter((p) => {
        if (p.gender !== opposite || p.user_id === u.id) return false;
        const age = ageFromDob ? ageFromDob(p.dob) : null;
        if (u.pref_age_min && age !== null && age < u.pref_age_min) return false;
        if (u.pref_age_max && age !== null && age > u.pref_age_max) return false;
        if (u.pref_district && p.district.toLowerCase() !== u.pref_district.toLowerCase()) return false;
        if (u.pref_country && p.country.toLowerCase() !== u.pref_country.toLowerCase()) return false;
        return true;
      });
      if (matches.length && !(await recentlyNotified(u.id, 'daily_digest', 1))) {
        await notify(u, 'daily_digest', `জীবনসঙ্গী: আপনার পছন্দমতো ${matches.length}টা নতুন profile এসেছে আজ। দেখে নিন।`);
        digests++;
      }
      if (u.premium_until) {
        const daysLeft = (new Date(u.premium_until) - Date.now()) / 86400000;
        if (daysLeft > 0 && daysLeft <= 2 && u.premium_reminded_for !== u.premium_until) {
          await notify(u, 'premium_expiry', 'জীবনসঙ্গী: আপনার Premium আর 2 দিনের মধ্যে শেষ হবে। চালু রাখতে renew করুন।');
          await db.run('UPDATE users SET premium_reminded_for = ? WHERE id = ?', [u.premium_until, u.id]);
          expiryReminders++;
          await log('engagement', 'premium_expiry_reminder', u.id, u.premium_until);
        }
      }
    }
    if (digests) await log('engagement', 'daily_digest_sent', null, `${digests} জনকে`);
    return { digests_sent: digests, premium_expiry_reminders: expiryReminders };
  }

  // ---------- Job 5: cleanup + rate-limit throttle ----------
  async function jobCleanup() {
    let premiumDowngraded = 0, notificationsDeleted = 0, throttled = 0;
    const expired = await db.all(
      "SELECT id FROM users WHERE premium_until IS NOT NULL AND premium_until <= datetime('now') AND is_premium = 0");
    for (const u of expired) {
      await db.run('UPDATE users SET premium_until = NULL, premium_reminded_for = NULL WHERE id = ?', [u.id]);
      premiumDowngraded++;
      await log('cleanup', 'premium_expired_downgrade', u.id, '');
    }
    const del = await db.run("DELETE FROM notifications WHERE created_at < datetime('now', '-90 day')");
    notificationsDeleted = del.changes || 0;
    await db.run("DELETE FROM sessions WHERE created_at < datetime('now', '-30 day')");
    // Rate-limit abusers: too many messages in an hour or likes in a day.
    const msgAbusers = await db.all(`
      SELECT from_id, COUNT(*) AS c FROM messages
      WHERE created_at > datetime('now', '-1 hour') GROUP BY from_id HAVING c > 50`);
    const likeAbusers = await db.all(`
      SELECT from_id, COUNT(*) AS c FROM interests
      WHERE created_at > datetime('now', '-1 day') GROUP BY from_id HAVING c > 100`);
    for (const a of [...msgAbusers, ...likeAbusers]) {
      await db.run('UPDATE users SET throttled_until = ? WHERE id = ?',
        [new Date(Date.now() + 3600000).toISOString(), a.from_id]);
      throttled++;
      await log('cleanup', 'rate_limit_throttle', a.from_id, `${a.c}টা action সীমার বেশি`);
    }
    return { premium_downgraded: premiumDowngraded, old_notifications_deleted: notificationsDeleted, throttled };
  }

  // ---------- Job 6: Telegram group marketing ----------
  // Morning anonymized profile highlight (opted-in users only), evening
  // engagement question, Monday tips, Tue/Fri soft premium mention.
  // Slot timing and once-per-day guards live in group.js.
  async function jobGroupMarketing(opts = {}) {
    if (!group) return { skipped: 'group_engine_not_configured', sent: [] };
    const result = await group.runMarketing({ force: !!opts.force });
    if (result.sent && result.sent.length) {
      await log('group_marketing', 'posts_sent', null,
        result.sent.map((x) => x.slot).join(', ') + ' -> chat ' + result.chat_id);
    }
    if (result.onboarding_reminder && result.onboarding_reminder.sent) {
      await log('group_marketing', 'onboarding_reminder_sent', null,
        'tagged ' + result.onboarding_reminder.tagged.map((u) => '@' + u).join(', '));
    }
    return result;
  }

  const JOBS = {
    moderation: jobModeration,
    verification: jobVerification,
    quality: jobQuality,
    daily_report: jobDailyReport,
    engagement: jobEngagement,
    cleanup: jobCleanup,
    group_marketing: jobGroupMarketing,
  };

  async function isEnabled(job) { return (await getSetting('auto_' + job, '1')) === '1'; }

  async function runJob(job, { force = false } = {}) {
    if (!JOBS[job]) throw new Error('unknown automation job: ' + job);
    if (!force && !(await isEnabled(job))) return { job, skipped: 'disabled' };
    if (!(await acquireLock())) return { job, skipped: 'locked' };
    try {
      const result = await JOBS[job]({ force });
      await setSetting('auto_last_run_' + job, nowIso());
      await log(job, 'run_completed', null, JSON.stringify(result).slice(0, 300));
      return { job, ok: true, result };
    } finally {
      await releaseLock();
    }
  }

  async function runDueJobs() {
    const results = [];
    for (const job of AUTOMATIONS) {
      if (!(await isEnabled(job))) continue;
      const last = await getSetting('auto_last_run_' + job, '');
      const due = !last || (Date.now() - new Date(last)) >= JOB_INTERVALS_MS[job];
      if (due) results.push(await runJob(job));
    }
    return results;
  }

  let timer = null;
  function startScheduler() {
    if (process.env.AUTOMATION_ENABLED === '0') return null;
    const tickMs = Number(process.env.AUTOMATION_TICK_MS || 10 * 60 * 1000);
    const tick = () => { runDueJobs().catch((e) => console.error('automation tick error:', e.message)); };
    timer = setInterval(tick, tickMs);
    if (timer.unref) timer.unref();
    setTimeout(tick, 30000).unref?.();
    return timer;
  }

  async function status() {
    const jobs = {};
    for (const job of AUTOMATIONS) {
      jobs[job] = {
        enabled: await isEnabled(job),
        last_run: (await getSetting('auto_last_run_' + job, '')) || null,
        interval_hours: JOB_INTERVALS_MS[job] / 3600000,
      };
    }
    const logRows = await db.all('SELECT * FROM automation_log ORDER BY id DESC LIMIT 100');
    const flags = await db.all(`
      SELECT f.*, p.name AS profile_name, u.username, u.banned
      FROM moderation_flags f
      LEFT JOIN profiles p ON p.user_id = f.user_id
      LEFT JOIN users u ON u.id = f.user_id
      ORDER BY (f.status = 'pending') DESC, f.id DESC LIMIT 100`);
    const reports = await db.all('SELECT * FROM admin_daily_reports ORDER BY id DESC LIMIT 7');
    let verification = { auto_approved: 0, auto_rejected: 0, expired_incomplete: 0, pending: 0, manual_override: 0 };
    try {
      const rows = await db.all('SELECT decision, status, COUNT(*) AS c FROM verification_requests GROUP BY decision, status');
      for (const r of rows) {
        if (r.decision === 'auto_approved') verification.auto_approved += r.c;
        else if (r.decision === 'auto_rejected') verification.auto_rejected += r.c;
        else if (r.decision === 'expired_incomplete') verification.expired_incomplete += r.c;
        else if (r.decision && r.decision.startsWith('manual_')) verification.manual_override += r.c;
        if (r.status === 'pending') verification.pending += r.c;
      }
    } catch { /* verification table not created yet */ }
    const groupStatus = group ? await group.status().catch(() => null) : null;
    return { jobs, log: logRows, flags, daily_reports: reports, banned_words: await bannedWords(), verification, group: groupStatus };
  }

  return {
    init, runJob, runDueJobs, startScheduler, status, evaluateVerification, log,
    getSetting, setSetting, bannedWords, buildDailyReport,
    AUTOMATIONS,
  };
}

module.exports = { createAutomation, scanText, inspectPhoto, DEFAULT_BANNED_WORDS, AUTOMATIONS, JOB_INTERVALS_MS };
