'use strict';
/*
  JibonSongi Telegram group automation + organic marketing engine.
  Zero external dependencies. The bot cannot join a group by itself:
  the owner adds @JibonSongiBot to the group and makes it admin with
  delete-messages, pin and restrict permissions. After that this engine
  welcomes new members, answers commands, deletes spam, and posts daily
  marketing content (anonymized profile highlight only for users who
  explicitly opted in, evening engagement question, weekly tips, and a
  soft premium mention at most twice a week). BOT_TOKEN stays in env;
  every Telegram call goes through the telegramApi function from server.js.
*/
const crypto = require('crypto');

const DEFAULT_GROUP_INVITE_URL = 'https://t.me/+25Z3ZHDghc03YWRl';

// 32 rotating evening engagement questions (Bangla, marriage + probashi).
const ENGAGEMENT_QUESTIONS = [
  'বিয়ের জন্য সবচেয়ে গুরুত্বপূর্ণ কোনটা?\nA) সততা\nB) আর্থিক স্থিতি\nC) পরিবারের সম্মতি\nD) ধর্মীয় মূল্যবোধ',
  'প্রবাসী পাত্রের ক্ষেত্রে দেশে থাকা পাত্রীর সবচেয়ে বড় চিন্তা কোনটা?\nA) দূরত্ব\nB) বিশ্বাস\nC) পরিবারের সাথে মানিয়ে নেওয়া\nD) ভবিষ্যৎ পরিকল্পনা',
  'প্রথম পরিচয়ে কোন তথ্য জানা সবচেয়ে জরুরি?\nA) পেশা\nB) জেলা\nC) বৈবাহিক অবস্থা\nD) ভবিষ্যৎ পরিকল্পনা',
  'বিয়ের আগে পরিবারের সাথে কথা বলা কতটা জরুরি মনে করেন?\nA) অবশ্যই আগে\nB) পরিচয়ের পর\nC) সিদ্ধান্তের আগে\nD) দরকার নেই',
  'জীবনসঙ্গীর কোন গুণটা আপনার কাছে সবার আগে?\nA) ধৈর্য\nB) দায়িত্বশীলতা\nC) হাসিখুশি মন\nD) পরিশ্রমী স্বভাব',
  'প্রবাসে থাকলে দেশে বিয়ের জন্য ছুটি কতদিনের হওয়া উচিত?\nA) ২ সপ্তাহ\nB) ১ মাস\nC) ২ মাস\nD) যতদিন লাগে',
  'Profile এ ছবি থাকলে আগ্রহ কতটা বাড়ে মনে করেন?\nA) অনেক বাড়ে\nB) কিছুটা বাড়ে\nC) একই থাকে\nD) ছবি ছাড়াই ভালো',
  'বিয়ের পর কোথায় থাকতে চান?\nA) নিজের জেলায়\nB) ঢাকায়\nC) প্রবাসে\nD) যেখানে কাজ সেখানে',
  'পাত্র পাত্রী খোঁজার ক্ষেত্রে সবচেয়ে বড় সমস্যা কোনটা?\nA) ভুয়া profile\nB) টাকা চাওয়া\nC) সঠিক তথ্য না পাওয়া\nD) পরিবারের মতামত',
  'কেমন বয়সের ব্যবধান ঠিক মনে করেন?\nA) ১ থেকে ৩ বছর\nB) ৪ থেকে ৬ বছর\nC) ৭ থেকে ১০ বছর\nD) বয়স বিষয় না',
  'শিক্ষাগত যোগ্যতা মিল থাকা কতটা জরুরি?\nA) খুব জরুরি\nB) মোটামুটি\nC) জরুরি না\nD) মন মিললেই হবে',
  'প্রবাসী পাত্রীর জন্য দেশে ফেরার পরিকল্পনা থাকা উচিত?\nA) হ্যাঁ, নির্দিষ্ট সময়ে\nB) পরিস্থিতি বুঝে\nC) প্রবাসেই স্থায়ী\nD) দুজনের সিদ্ধান্তে',
  'বিয়ের খরচ নিয়ে আপনার মত কী?\nA) সাদামাটা আয়োজন\nB) মাঝারি আয়োজন\nC) বড় আয়োজন\nD) দুই পরিবারের সিদ্ধান্ত',
  'জীবনসঙ্গীর পেশা নিয়ে কোনটা বেশি পছন্দ?\nA) সরকারি চাকরি\nB) বেসরকারি চাকরি\nC) ব্যবসা\nD) প্রবাসে কাজ',
  'প্রথম chat এ কোন বিষয়ে কথা বলা ভালো?\nA) পরিবার\nB) পেশা আর ভবিষ্যৎ\nC) পছন্দ অপছন্দ\nD) ধর্মীয় মূল্যবোধ',
  'দেনমোহর নিয়ে খোলামেলা কথা বলা উচিত কখন?\nA) শুরুতেই\nB) পরিবারের আলোচনায়\nC) বিয়ের আগে\nD) এ নিয়ে কথা না বলাই ভালো',
  'একই জেলার পাত্র পাত্রী হলে সুবিধা কী?\nA) পরিবার কাছাকাছি\nB) সংস্কৃতি মেলে\nC) যাতায়াত সহজ\nD) জেলা বিষয় না',
  'বিয়ের পর শ্বশুরবাড়িতে থাকা নিয়ে মত কী?\nA) একসাথে থাকা ভালো\nB) আলাদা বাসা ভালো\nC) কাছাকাছি আলাদা\nD) পরিস্থিতি অনুযায়ী',
  'Profile যাচাই করা থাকলে বিশ্বাস কতটা বাড়ে?\nA) অনেক বাড়ে\nB) কিছুটা\nC) একই থাকে\nD) যাচাই দরকার নেই',
  'প্রবাস থেকে দেশে টাকা পাঠানো নিয়ে বিয়ের আগে কথা বলা উচিত?\nA) হ্যাঁ, পরিষ্কারভাবে\nB) মোটামুটি ধারণা দিলেই হবে\nC) বিয়ের পর\nD) দরকার নেই',
  'জীবনসঙ্গীর কোন অভ্যাসটা একদম মেনে নিতে পারবেন না?\nA) মিথ্যা বলা\nB) রাগ বেশি\nC) অলসতা\nD) ধূমপান',
  'বিয়ের জন্য নিজেকে তৈরি মনে করেন কখন?\nA) স্থায়ী আয় হলে\nB) পরিবার রাজি হলে\nC) সঠিক মানুষ পেলে\nD) এখনই তৈরি',
  'পাত্রীর চাকরি করা নিয়ে আপনার মত কী?\nA) অবশ্যই করতে পারে\nB) পরিবারের সিদ্ধান্তে\nC) ঘর সামলানো আগে\nD) দুজনের বোঝাপড়ায়',
  'দূরত্বের সম্পর্ক টিকিয়ে রাখতে সবচেয়ে জরুরি কী?\nA) প্রতিদিন কথা বলা\nB) বিশ্বাস\nC) নির্দিষ্ট ভবিষ্যৎ পরিকল্পনা\nD) পরিবারের যোগাযোগ',
  'বিয়ের আগে কতদিন পরিচয় থাকা ভালো?\nA) ১ মাস\nB) ৩ মাস\nC) ৬ মাস\nD) পরিবার জানলেই যথেষ্ট',
  'কোন তথ্য profile এ অবশ্যই থাকা উচিত?\nA) ছবি\nB) পেশা\nC) জেলা\nD) সবগুলোই',
  'প্রবাসী জীবনে সবচেয়ে কষ্টের কোনটা?\nA) পরিবার থেকে দূরে থাকা\nB) একাকীত্ব\nC) কাজের চাপ\nD) দেশের খাবার মিস করা',
  'সঙ্গীর পরিবারের সাথে সম্পর্ক কেমন হওয়া উচিত?\nA) নিজের পরিবারের মতো\nB) সম্মানজনক দূরত্ব\nC) শুধু প্রয়োজনে যোগাযোগ\nD) সঙ্গীর সিদ্ধান্তে',
  'বিয়ের পর সঞ্চয়ের পরিকল্পনা কেমন হওয়া উচিত?\nA) প্রতি মাসে নির্দিষ্ট সঞ্চয়\nB) খরচের পর যা থাকে\nC) বড় লক্ষ্য ধরে সঞ্চয়\nD) এখন ভাবছি না',
  'সঠিক জীবনসঙ্গী পেতে সবচেয়ে বেশি ধৈর্য লাগে কোন ধাপে?\nA) profile খোঁজা\nB) পরিচিত হওয়া\nC) পরিবারের সম্মতি\nD) সিদ্ধান্ত নেওয়া',
  'গ্রুপে কোন ধরনের post বেশি চান?\nA) নতুন profile এর খবর\nB) বিয়ে নিয়ে আলোচনা\nC) প্রবাসীদের গল্প\nD) সফল match এর খবর',
  'বন্ধুকে এই গ্রুপে invite করার সবচেয়ে ভালো কারণ কোনটা?\nA) সৎ পাত্র পাত্রী পাওয়া\nB) নিরাপদ পরিবেশ\nC) প্রবাসীদের জন্য সুবিধা\nD) ফ্রি তে শুরু করা যায়',
];

const SUCCESS_TIPS = [
  'Profile এ পরিষ্কার ছবি আর সত্যি তথ্য দিলে আগ্রহ পাওয়ার সম্ভাবনা অনেক বাড়ে। আজই profile টা সম্পূর্ণ করুন।',
  'প্রথম chat এ ভদ্রভাবে পরিচয় দিন, পরিবার আর ভবিষ্যৎ পরিকল্পনা নিয়ে কথা বলুন। তাড়াহুড়া করে নম্বর চাইবেন না।',
  'কেউ টাকা, বিকাশ নম্বর বা registration fee চাইলে সেটা প্রতারণা। সাথে সাথে report করুন, টাকা দেবেন না।',
  'প্রবাসী হলে profile এ কোন দেশে থাকেন আর দেশে ফেরার পরিকল্পনা লিখুন। এতে সঠিক match পাওয়া সহজ হয়।',
  'পছন্দের profile পেলে পরিবারকে জানিয়ে এগোন। দুই পরিবারের সম্মতিতে বিয়ে সবচেয়ে নিরাপদ।',
  'নিজের সম্পর্কে দুই তিন লাইন সত্যি কথা লিখুন: পেশা, জেলা, কেমন জীবনসঙ্গী চান। ফাঁকা profile এ আগ্রহ কম আসে।',
  'যাচাই করা profile badge থাকলে অন্যরা বেশি বিশ্বাস করে। Profile সম্পূর্ণ করে যাচাই নিন।',
  'বন্ধুদের invite করলে profile বাড়বে, match এর সুযোগও বাড়বে। Invite এ দুজনেই 7 দিন Premium ফ্রি।',
];

const GROUP_RULES_TEXT = [
  '📜 গ্রুপের নিয়ম',
  '১. শুধু 18+ দের জন্য। সম্মানজনক ভাষায় কথা বলুন।',
  '২. টাকা চাওয়া, বিকাশ/নগদ নম্বর, registration fee সম্পূর্ণ নিষেধ। এমন post মুছে দেওয়া হবে।',
  '৩. বাইরের link, বিজ্ঞাপন আর একই message বারবার পাঠানো যাবে না।',
  '৪. ফোন নম্বর বা ব্যক্তিগত তথ্য গ্রুপে দেবেন না। পরিচয় হবে app এর ভেতরে নিরাপদে।',
  '৫. ভুয়া profile বা প্রতারণা দেখলে admin কে জানান।',
  'নিয়ম ভাঙলে message মুছে যাবে, বারবার ভাঙলে কিছুক্ষণ mute করা হবে।',
].join('\n');

// ---------- Spam scan for group messages ----------
// Own app/invite links are allowed; every other external link is spam in
// this group. Money requests and payment numbers are always spam.
function scanGroupSpam(text, allowedUrls = []) {
  const t = String(text || '');
  const low = t.toLowerCase();
  const reasons = [];
  const urlMatches = t.match(/(https?:\/\/[^\s]+|www\.[^\s]+|t\.me\/[^\s]+|wa\.me[^\s]*|bit\.ly[^\s]*|tinyurl[^\s]*)/gi) || [];
  const allowed = allowedUrls.filter(Boolean).map((u) => String(u).toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, ''));
  const external = urlMatches.filter((u) => {
    const clean = u.toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '');
    return !allowed.some((a) => clean === a || clean.startsWith(a + '/') || clean.startsWith(a + '?'));
  });
  if (external.length) reasons.push('বাইরের link');
  const hasPhone = /(\+?880|0)1[3-9][\s-]?\d{4}[\s-]?\d{4}/.test(t);
  const paymentApp = /(bkash|বিকাশ|nagad|নগদ|rocket|রকেট|upay|উপায়)/i.test(t);
  if (paymentApp && hasPhone) reasons.push('বিকাশ/নগদ নম্বর');
  else if (paymentApp && /(নম্বর|number|পাঠা|send)/i.test(t)) reasons.push('payment নম্বর চাওয়া/দেওয়া');
  const moneyAsk = /(টাকা পাঠা|টাকা দাও|টাকা লাগবে|send money|pay me|advance payment|অগ্রিম টাকা|registration fee|রেজিস্ট্রেশন ফি|deposit|জমা দিন|gift card|crypto|investment return|লাভ নিশ্চিত|visa processing|ভিসা করে দেব)/i;
  if (moneyAsk.test(t)) reasons.push('টাকা চাওয়া');
  return { spam: reasons.length > 0, reasons };
}

function ageFromDob(dob) {
  const d = new Date(String(dob || '') + 'T00:00:00Z');
  if (isNaN(d)) return null;
  const now = new Date();
  let age = now.getUTCFullYear() - d.getUTCFullYear();
  const m = now.getUTCMonth() - d.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < d.getUTCDate())) age--;
  return age;
}

function lookingForText(p) {
  const parts = [];
  if (p.pref_age_min && p.pref_age_max) parts.push(`বয়স ${p.pref_age_min} থেকে ${p.pref_age_max}`);
  else if (p.pref_age_min) parts.push(`বয়স কমপক্ষে ${p.pref_age_min}`);
  else if (p.pref_age_max) parts.push(`বয়স সর্বোচ্চ ${p.pref_age_max}`);
  if (p.pref_district) parts.push(`${p.pref_district} জেলার`);
  if (p.pref_country) parts.push(`${p.pref_country} থেকে`);
  return parts.length ? parts.join(', ') : 'সৎ ও দায়িত্বশীল জীবনসঙ্গী';
}

// Anonymized highlight: age, district, profession, looking-for only.
// Never name, photo or contact. Caller must only pass opted-in profiles.
function buildProfileHighlight(p) {
  const who = p.gender === 'female' ? 'একজন পাত্রী' : 'একজন পাত্র';
  const age = ageFromDob(p.dob);
  const lines = [
    '🌸 আজকের profile highlight',
    `${who}${age ? `, বয়স ${age}` : ''}, জেলা ${p.district}${p.probashi || (p.country && p.country !== 'Bangladesh') ? `, এখন ${p.country} এ থাকেন` : ''}।`,
  ];
  if (p.profession) lines.push(`পেশা: ${p.profession}।`);
  if (p.education) lines.push(`শিক্ষা: ${p.education}।`);
  lines.push(`খুঁজছেন: ${lookingForText(p)}।`);
  lines.push('আগ্রহী হলে app এ profile দেখে আগ্রহ পাঠান। নাম আর ছবি শুধু app এর ভেতরেই দেখা যাবে।');
  return lines.join('\n');
}

function dayIndex(date = new Date()) {
  return Math.floor(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) / 86400000);
}
function buildEngagementPost(date = new Date()) {
  const q = ENGAGEMENT_QUESTIONS[dayIndex(date) % ENGAGEMENT_QUESTIONS.length];
  return `💬 আজকের আলোচনা\n${q}\n\nআপনার উত্তর comment এ লিখুন। বন্ধুদেরও invite করুন, আলোচনা জমবে।`;
}
function buildTipsPost(date = new Date()) {
  const tip = SUCCESS_TIPS[Math.floor(dayIndex(date) / 7) % SUCCESS_TIPS.length];
  return `💡 সফল match এর টিপস\n${tip}`;
}
function buildPremiumPost() {
  return [
    '👑 Premium নিলে যা পাবেন',
    'সীমাহীন profile দেখা, কে আপনাকে পছন্দ করেছে তা জানা, আর match হলে chat সুবিধা।',
    'সাপ্তাহিক প্যাক মাত্র 75 Stars, মাসিক 250 Stars। বন্ধু invite করলে দুজনেই 7 দিন Premium ফ্রি।',
    'App খুলে Premium অংশ থেকে নিন।',
  ].join('\n');
}
function buildGenericHighlightPost() {
  return [
    '🌸 আজ নতুন profile আসছে',
    'প্রতিদিন নতুন পাত্র পাত্রী যোগ দিচ্ছেন। আপনার profile তৈরি থাকলে আজই app এ গিয়ে পছন্দের profile দেখুন।',
    'নিজের profile গ্রুপে highlight করতে চাইলে app এর profile page থেকে অনুমতি চালু করুন। নাম ছবি ছাড়া শুধু বয়স, জেলা আর পেশা দেখানো হবে।',
  ].join('\n');
}

const GROUP_SCHEMA = `
CREATE TABLE IF NOT EXISTS group_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  slot_key TEXT UNIQUE,
  chat_id TEXT,
  user_id INTEGER,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'sent',
  telegram_message_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS group_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  chat_id TEXT,
  telegram_user_id TEXT,
  detail TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS group_warnings (
  chat_id TEXT NOT NULL,
  telegram_user_id TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  last_at TEXT,
  muted_until TEXT,
  PRIMARY KEY (chat_id, telegram_user_id)
);
CREATE TABLE IF NOT EXISTS group_recent_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id TEXT NOT NULL,
  telegram_user_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

function createGroupEngine(deps) {
  const { db, telegramApi } = deps;
  const appUrl = deps.appUrl || '';
  const inviteUrl = deps.inviteUrl || DEFAULT_GROUP_INVITE_URL;
  const envChatId = deps.groupChatId ? String(deps.groupChatId) : '';
  const replyMinIntervalMs = Number(process.env.GROUP_REPLY_MIN_INTERVAL_MS || 20000);
  const adminCache = new Map(); // chatId:userId -> { admin, at }

  async function init() {
    await db.exec(GROUP_SCHEMA);
    // Settings table is created by automation; create here too so the
    // group engine also works standalone (detected chat id lives there).
    await db.exec("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '')");
    const cols = (await db.all('PRAGMA table_info(profiles)')).map((c) => c.name);
    if (cols.length && !cols.includes('group_highlight_opt_in')) {
      await db.exec('ALTER TABLE profiles ADD COLUMN group_highlight_opt_in INTEGER NOT NULL DEFAULT 0');
    }
  }
  async function getSetting(key, fallback = '') {
    try {
      const row = await db.get('SELECT value FROM settings WHERE key = ?', [key]);
      return row ? row.value : fallback;
    } catch { return fallback; }
  }
  async function setSetting(key, value) {
    await db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      [key, String(value)]);
  }
  async function logEvent(kind, chatId, telegramUserId, detail) {
    try {
      await db.run('INSERT INTO group_events (kind, chat_id, telegram_user_id, detail) VALUES (?, ?, ?, ?)',
        [kind, chatId ? String(chatId) : null, telegramUserId ? String(telegramUserId) : null, String(detail || '').slice(0, 500)]);
    } catch {}
  }
  async function detectedChatId() {
    return (await getSetting('group_detected_chat_id', '')) || '';
  }
  async function resolveChatId() {
    return envChatId || (await detectedChatId()) || '';
  }
  async function rememberChat(chat) {
    if (!chat || !chat.id) return;
    if (!['group', 'supergroup'].includes(chat.type)) return;
    const current = await detectedChatId();
    if (current !== String(chat.id)) {
      await setSetting('group_detected_chat_id', String(chat.id));
      if (chat.title) await setSetting('group_detected_chat_title', String(chat.title).slice(0, 120));
      await logEvent('chat_detected', chat.id, null, chat.title || '');
    }
  }

  function keyboard() {
    const row = [];
    if (appUrl) row.push({ text: '💌 জীবনসঙ্গী app খুলুন', web_app: { url: appUrl } });
    if (inviteUrl) row.push({ text: '👥 বন্ধুকে গ্রুপে invite করুন', url: inviteUrl });
    return row.length ? { inline_keyboard: [row] } : undefined;
  }
  async function sendGroupMessage(chatId, text, kind, opts = {}) {
    const data = await telegramApi('sendMessage', {
      chat_id: chatId, text, reply_markup: keyboard(),
      ...(opts.replyTo ? { reply_parameters: { message_id: opts.replyTo } } : {}),
    });
    const ok = !!(data && data.ok);
    try {
      await db.run(
        `INSERT INTO group_posts (kind, slot_key, chat_id, user_id, body, status, telegram_message_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(slot_key) DO UPDATE SET kind = excluded.kind, chat_id = excluded.chat_id,
           user_id = excluded.user_id, body = excluded.body, status = excluded.status,
           telegram_message_id = excluded.telegram_message_id, created_at = datetime('now')`,
        [kind || 'message', opts.slotKey || null, String(chatId), opts.userId || null,
         String(text).slice(0, 2000), ok ? 'sent' : 'failed',
         ok && data.result && data.result.message_id ? String(data.result.message_id) : null]);
    } catch (e) {
      // Slot already sent today (unique slot_key): not an error.
      if (!/unique/i.test(e.message)) throw e;
      return { ok: false, duplicate_slot: true };
    }
    if (!ok) await logEvent('send_failed', chatId, null, (data && data.description) || kind || '');
    return { ok, message_id: ok && data.result ? data.result.message_id : null };
  }

  // Rate limit: at most one bot reply per group per interval for commands
  // and warnings, so the bot never spams the group.
  async function canReply(chatId) {
    const key = 'group_last_reply_' + chatId;
    const last = Number(await getSetting(key, '0')) || 0;
    if (Date.now() - last < replyMinIntervalMs) return false;
    await setSetting(key, String(Date.now()));
    return true;
  }

  async function isGroupAdmin(chatId, userId) {
    const cacheKey = chatId + ':' + userId;
    const cached = adminCache.get(cacheKey);
    if (cached && Date.now() - cached.at < 10 * 60000) return cached.admin;
    let admin = false;
    try {
      const data = await telegramApi('getChatMember', { chat_id: chatId, user_id: userId });
      const status = data && data.ok && data.result ? data.result.status : '';
      admin = status === 'administrator' || status === 'creator';
    } catch { admin = false; }
    adminCache.set(cacheKey, { admin, at: Date.now() });
    return admin;
  }

  async function handleSpam(msg, reasons) {
    const chatId = msg.chat.id;
    const userId = msg.from && msg.from.id;
    const name = (msg.from && (msg.from.first_name || msg.from.username)) || 'সদস্য';
    let deleted = false;
    const del = await telegramApi('deleteMessage', { chat_id: chatId, message_id: msg.message_id });
    deleted = !!(del && del.ok);
    await logEvent(deleted ? 'spam_deleted' : 'spam_delete_failed', chatId, userId,
      reasons.join('; ') + (deleted ? '' : ' | ' + ((del && del.description) || 'delete permission নেই')));
    // Warning count per user in this group.
    const existing = await db.get('SELECT count FROM group_warnings WHERE chat_id = ? AND telegram_user_id = ?',
      [String(chatId), String(userId)]);
    const count = (existing ? existing.count : 0) + 1;
    await db.run(
      `INSERT INTO group_warnings (chat_id, telegram_user_id, count, last_at) VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT(chat_id, telegram_user_id) DO UPDATE SET count = excluded.count, last_at = datetime('now')`,
      [String(chatId), String(userId), count]);
    let muted = false;
    if (count >= 2) {
      const until = Math.floor(Date.now() / 1000) + 3600; // 1 hour mute
      const res = await telegramApi('restrictChatMember', {
        chat_id: chatId, user_id: userId, until_date: until,
        permissions: { can_send_messages: false, can_send_audios: false, can_send_documents: false,
          can_send_photos: false, can_send_videos: false, can_send_video_notes: false,
          can_send_voice_notes: false, can_send_polls: false, can_send_other_messages: false,
          can_add_web_page_previews: false },
      });
      muted = !!(res && res.ok);
      if (muted) {
        await db.run('UPDATE group_warnings SET muted_until = ? WHERE chat_id = ? AND telegram_user_id = ?',
          [new Date(until * 1000).toISOString(), String(chatId), String(userId)]);
      }
      await logEvent(muted ? 'user_muted' : 'mute_failed', chatId, userId,
        `offense ${count}` + (muted ? '' : ' | ' + ((res && res.description) || 'restrict permission নেই')));
    }
    if (await canReply(chatId)) {
      const text = count >= 2
        ? `⚠️ ${name}, নিয়ম ভাঙার কারণে আপনাকে 1 ঘণ্টা mute করা হয়েছে। টাকা চাওয়া, নম্বর বা বাইরের link এই গ্রুপে নিষেধ।`
        : `⚠️ ${name}, আপনার message টা মুছে দেওয়া হয়েছে (${reasons.join(', ')})। এই গ্রুপে টাকা চাওয়া, বিকাশ/নগদ নম্বর আর বাইরের link নিষেধ। আবার হলে mute করা হবে।`;
      await sendGroupMessage(chatId, text, 'spam_warning');
    }
    return { action: 'spam', deleted, muted, offense_count: count };
  }

  async function handleCommand(msg, command) {
    const chatId = msg.chat.id;
    if (!(await canReply(chatId))) return { action: 'command_rate_limited', command };
    const texts = {
      start: 'আসসালামু আলাইকুম। জীবনসঙ্গী গ্রুপে স্বাগতম।\nবাংলাদেশি আর প্রবাসী পাত্র পাত্রীর বিয়ের matchmaking app নিচের button এ। Profile তৈরি করে শুরু করুন, বন্ধুদেরও invite করুন।',
      app: '💌 জীবনসঙ্গী app খুলতে নিচের button চাপুন। Profile তৈরি, পছন্দের profile দেখা আর match হলে chat, সব app এর ভেতরে নিরাপদে।',
      premium: '👑 Premium: সীমাহীন profile, কে পছন্দ করেছে দেখা, chat সুবিধা।\nসাপ্তাহিক 75 Stars, মাসিক 250 Stars। বন্ধু invite করলে দুজনেই 7 দিন Premium ফ্রি। App এর Premium অংশ থেকে নিন।',
      rules: GROUP_RULES_TEXT,
    };
    const text = texts[command];
    if (!text) return { action: 'unknown_command', command };
    await sendGroupMessage(chatId, text, 'command_' + command);
    await logEvent('command', chatId, msg.from && msg.from.id, '/' + command);
    return { action: 'command', command };
  }

  // Returns a summary object, or null when the update is not group related
  // (private chat, payment, etc. stay with server.js webhook handling).
  async function handleUpdate(update) {
    if (!update) return null;
    // Bot added to / promoted in a group: remember the chat id.
    if (update.my_chat_member && update.my_chat_member.chat) {
      const chat = update.my_chat_member.chat;
      if (['group', 'supergroup'].includes(chat.type)) {
        await rememberChat(chat);
        const status = update.my_chat_member.new_chat_member && update.my_chat_member.new_chat_member.status;
        await logEvent('bot_membership', chat.id, null, status || '');
        if (status === 'administrator' && await canReply(chat.id)) {
          await sendGroupMessage(chat.id,
            'আসসালামু আলাইকুম। আমি জীবনসঙ্গী bot। এখন থেকে নতুন সদস্যদের স্বাগতম জানাব, spam মুছে দেব, আর প্রতিদিন profile highlight ও আলোচনার post দেব।\nসবাই app এ profile তৈরি করুন আর বন্ধুদের invite করুন।',
            'bot_admin_welcome');
        }
        return { action: 'bot_membership', status };
      }
      return null;
    }
    const msg = update.message || update.edited_message;
    if (!msg || !msg.chat || !['group', 'supergroup'].includes(msg.chat.type)) return null;
    const chatId = msg.chat.id;
    await rememberChat(msg.chat);

    // New members: warm welcome, one message per join batch.
    if (Array.isArray(msg.new_chat_members) && msg.new_chat_members.length) {
      const humans = msg.new_chat_members.filter((m) => !m.is_bot);
      for (const m of humans) await logEvent('welcome', chatId, m.id, m.first_name || m.username || '');
      if (humans.length) {
        const names = humans.map((m) => m.first_name || 'বন্ধু').slice(0, 5).join(', ');
        await sendGroupMessage(chatId,
          `🌸 স্বাগতম ${names}! জীবনসঙ্গী পরিবারে যোগ দেওয়ার জন্য ধন্যবাদ।\nনিচের button চেপে app এ profile তৈরি করুন। দুজনের আগ্রহ মিললেই chat খুলবে, নম্বর গোপন থাকবে।\nবন্ধুদেরও এই গ্রুপে invite করুন, যত বেশি সৎ পাত্র পাত্রী, তত ভালো match।`,
          'welcome');
      }
      return { action: 'welcome', count: humans.length };
    }
    if (msg.left_chat_member) {
      await logEvent('member_left', chatId, msg.left_chat_member.id, '');
      return { action: 'member_left' };
    }
    const text = typeof msg.text === 'string' ? msg.text : (typeof msg.caption === 'string' ? msg.caption : '');
    if (!text) return { action: 'ignored_no_text' };
    const fromId = msg.from && msg.from.id;
    if (msg.from && msg.from.is_bot) return { action: 'ignored_bot' };

    const cmdMatch = text.trim().match(/^\/(start|app|premium|rules)(@[A-Za-z0-9_]+)?(\s|$)/);
    if (cmdMatch) return handleCommand(msg, cmdMatch[1]);

    // Repeated identical message detection (same user, same text, 10 min).
    const fingerprint = crypto.createHash('sha256').update(text.trim().toLowerCase()).digest('hex');
    await db.run('INSERT INTO group_recent_messages (chat_id, telegram_user_id, fingerprint) VALUES (?, ?, ?)',
      [String(chatId), String(fromId), fingerprint]);
    await db.run("DELETE FROM group_recent_messages WHERE created_at < datetime('now', '-1 day')");
    const repeats = (await db.get(
      `SELECT COUNT(*) AS c FROM group_recent_messages
       WHERE chat_id = ? AND telegram_user_id = ? AND fingerprint = ? AND created_at > datetime('now', '-10 minute')`,
      [String(chatId), String(fromId), fingerprint])).c;

    const scan = scanGroupSpam(text, [appUrl, inviteUrl]);
    const reasons = [...scan.reasons];
    if (repeats >= 3) reasons.push('একই message বারবার');
    if (!reasons.length) return { action: 'ok' };

    // Never delete admin messages when we can detect them.
    if (fromId && await isGroupAdmin(chatId, fromId)) {
      await logEvent('admin_message_kept', chatId, fromId, reasons.join('; '));
      return { action: 'admin_kept', reasons };
    }
    return handleSpam(msg, reasons);
  }

  // ---------- Daily marketing posts ----------
  function dhakaParts(date = new Date()) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', hour12: false, weekday: 'short',
    }).formatToParts(date);
    const get = (t) => (parts.find((p) => p.type === t) || {}).value;
    return {
      day: `${get('year')}-${get('month')}-${get('day')}`,
      hour: Number(get('hour')) % 24,
      weekday: get('weekday'), // Mon Tue Wed Thu Fri Sat Sun
    };
  }
  async function slotSent(slotKey) {
    const row = await db.get('SELECT id FROM group_posts WHERE slot_key = ? AND status = ?', [slotKey, 'sent']);
    return !!row;
  }
  async function pickHighlightProfile() {
    // Opted-in only, not banned/dormant, not highlighted in the last 30 days.
    return db.get(`
      SELECT p.* FROM profiles p JOIN users u ON u.id = p.user_id
      WHERE p.group_highlight_opt_in = 1 AND u.banned = 0 AND COALESCE(u.dormant, 0) = 0
        AND p.user_id NOT IN (
          SELECT user_id FROM group_posts
          WHERE kind = 'profile_highlight' AND user_id IS NOT NULL
            AND created_at > datetime('now', '-30 day'))
      ORDER BY p.updated_at ASC LIMIT 1`);
  }
  async function sendHighlight(chatId, slotKey) {
    const profile = await pickHighlightProfile();
    if (profile) {
      return { ...(await sendGroupMessage(chatId, buildProfileHighlight(profile), 'profile_highlight',
        { slotKey, userId: profile.user_id })), highlighted_user_id: profile.user_id };
    }
    return sendGroupMessage(chatId, buildGenericHighlightPost(), 'profile_highlight', { slotKey });
  }

  // Called hourly by the automation scheduler; posts only in their Dhaka
  // time slots, once per slot per day. force=true (admin button / tests)
  // sends the morning highlight and evening question right away.
  async function runMarketing({ force = false, now = new Date() } = {}) {
    const chatId = await resolveChatId();
    if (!chatId) {
      await logEvent('marketing_skipped', null, null, 'GROUP_CHAT_ID set নেই, bot এখনো কোনো group message দেখেনি');
      return { skipped: 'no_group_chat_id', sent: [] };
    }
    const { day, hour, weekday } = dhakaParts(now);
    const sent = [];
    const maybe = async (slot, kind, sendFn) => {
      const slotKey = `${day}:${slot}`;
      if (!force && await slotSent(slotKey)) return;
      const r = await sendFn(slotKey);
      if (r.ok) sent.push({ slot, kind, ...(r.highlighted_user_id ? { highlighted_user_id: r.highlighted_user_id } : {}) });
    };
    if (force || hour >= 9) {
      await maybe('morning_highlight', 'profile_highlight', (slotKey) => sendHighlight(chatId, force ? null : slotKey));
    }
    if (force || hour >= 20) {
      await maybe('evening_question', 'engagement', (slotKey) =>
        sendGroupMessage(chatId, buildEngagementPost(now), 'engagement', { slotKey: force ? null : slotKey }));
    }
    if (!force && weekday === 'Mon' && hour >= 9) {
      await maybe('weekly_tips', 'success_tips', (slotKey) =>
        sendGroupMessage(chatId, buildTipsPost(now), 'success_tips', { slotKey }));
    }
    if (!force && (weekday === 'Tue' || weekday === 'Fri') && hour >= 20) {
      await maybe('premium_soft', 'premium', (slotKey) =>
        sendGroupMessage(chatId, buildPremiumPost(), 'premium', { slotKey }));
    }
    return { chat_id: chatId, sent };
  }

  async function status() {
    const count = async (sql) => { try { return (await db.get(sql)).c; } catch { return 0; } };
    const posts = await db.all('SELECT id, kind, chat_id, user_id, body, status, created_at FROM group_posts ORDER BY id DESC LIMIT 30')
      .catch(() => []);
    return {
      invite_url: inviteUrl,
      env_chat_id: envChatId || null,
      detected_chat_id: (await detectedChatId()) || null,
      detected_chat_title: (await getSetting('group_detected_chat_title', '')) || null,
      active_chat_id: (await resolveChatId()) || null,
      welcome_total: await count("SELECT COUNT(*) AS c FROM group_events WHERE kind = 'welcome'"),
      welcome_today: await count("SELECT COUNT(*) AS c FROM group_events WHERE kind = 'welcome' AND created_at > datetime('now', '-1 day')"),
      spam_deleted_total: await count("SELECT COUNT(*) AS c FROM group_events WHERE kind = 'spam_deleted'"),
      spam_deleted_today: await count("SELECT COUNT(*) AS c FROM group_events WHERE kind = 'spam_deleted' AND created_at > datetime('now', '-1 day')"),
      muted_total: await count("SELECT COUNT(*) AS c FROM group_events WHERE kind = 'user_muted'"),
      posts_today: await count("SELECT COUNT(*) AS c FROM group_posts WHERE status = 'sent' AND created_at > datetime('now', '-1 day')"),
      highlight_opt_ins: await count('SELECT COUNT(*) AS c FROM profiles WHERE group_highlight_opt_in = 1'),
      posts,
    };
  }

  return {
    init, handleUpdate, runMarketing, status, resolveChatId, detectedChatId,
    sendGroupMessage, inviteUrl,
  };
}

module.exports = {
  createGroupEngine, scanGroupSpam, buildProfileHighlight, buildEngagementPost,
  buildTipsPost, buildPremiumPost, ENGAGEMENT_QUESTIONS, SUCCESS_TIPS,
  GROUP_RULES_TEXT, DEFAULT_GROUP_INVITE_URL,
};
