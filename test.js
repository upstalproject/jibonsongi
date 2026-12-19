'use strict';
/* Integration test: starts the server on a temp DB and runs the main flows. */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = 3456;
const BASE = `http://localhost:${PORT}`;
const tmpDb = path.join(os.tmpdir(), `jibonsongi-test-${Date.now()}.db`);
let passed = 0, failed = 0;
function check(name, cond, extra = '') {
  if (cond) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.log(`  FAIL ${name} ${extra}`); }
}
async function call(method, route, body, token, headers = {}) {
  const res = await fetch(BASE + route, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function tursoAdapterUnitTests() {
  // Mock the Turso Hrana HTTP API: no credentials, no network.
  const { createTursoDb, encodeArg, decodeValue } = require('./db');
  console.log('Turso adapter unit test (mock)');
  check('encodeArg integer as string', JSON.stringify(encodeArg(42)) === JSON.stringify({ type: 'integer', value: '42' }));
  check('encodeArg null', encodeArg(null).type === 'null');
  check('encodeArg text', encodeArg('ঢাকা').type === 'text');
  check('decodeValue integer to number', decodeValue({ type: 'integer', value: '7' }) === 7);
  let lastRequest = null;
  const mockFetch = async (url, opts) => {
    lastRequest = { url, opts, body: JSON.parse(opts.body) };
    const stmt = lastRequest.body.requests[0].stmt;
    let result;
    if (stmt.sql.startsWith('INSERT')) {
      result = { cols: [], rows: [], affected_row_count: 1, last_insert_rowid: '99' };
    } else if (stmt.sql.startsWith('CREATE')) {
      result = { cols: [], rows: [], affected_row_count: 0, last_insert_rowid: null };
    } else {
      result = { cols: [{ name: 'id' }, { name: 'name' }, { name: 'photo' }],
        rows: [[{ type: 'integer', value: '5' }, { type: 'text', value: 'ফাতেমা' }, { type: 'null' }]],
        affected_row_count: 0, last_insert_rowid: null };
    }
    return { ok: true, json: async () => ({ results: [
      { type: 'ok', response: { type: 'execute', result } },
      { type: 'ok', response: { type: 'close' } },
    ] }) };
  };
  const tdb = createTursoDb('libsql://jibonsongi-test.turso.io', 'mock-token', mockFetch);
  const row = await tdb.get('SELECT id, name, photo FROM profiles WHERE user_id = ?', [5]);
  check('turso get decodes row', row.id === 5 && row.name === 'ফাতেমা' && row.photo === null, JSON.stringify(row));
  check('turso URL converted to https pipeline', lastRequest.url === 'https://jibonsongi-test.turso.io/v2/pipeline');
  check('turso auth header sent', lastRequest.opts.headers.Authorization === 'Bearer mock-token');
  check('turso args encoded', lastRequest.body.requests[0].stmt.args[0].value === '5');
  const info = await tdb.run('INSERT INTO users (username) VALUES (?)', ['x']);
  check('turso run lastInsertRowid', info.lastInsertRowid === 99 && info.changes === 1);
  await tdb.exec('CREATE TABLE a (id INTEGER);\nCREATE TABLE b (id INTEGER);');
  check('turso exec splits schema statements', lastRequest.body.requests.length === 3);
}


// ---------- Telegram Stars payment flow (mock Bot API) ----------
async function starsPaymentTests() {
  console.log('Telegram Stars payment test (mock Telegram API)');
  const http = require('http');
  const tgCalls = [];
  let mockWebhook = { url: '', pending_update_count: 0, allowed_updates: [] };
  let mockPhotoShouldFail = false;
  const mockTg = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => { chunks.push(c); });
    req.on('end', () => {
      const method = req.url.split('/').pop();
      const raw = Buffer.concat(chunks);
      const contentType = String(req.headers['content-type'] || '');
      const isMultipart = contentType.startsWith('multipart/form-data');
      const body = !isMultipart && raw.length ? JSON.parse(raw.toString('utf8')) : {};
      tgCalls.push({ method, body,
        ...(isMultipart ? { multipart: { contentType, raw, text: raw.toString('latin1') } } : {}) });
      if (method === 'setMyProfilePhoto' && mockPhotoShouldFail) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error_code: 400,
          description: 'Bad Request: method setMyProfilePhoto is not supported' }));
        return;
      }
      let result = true;
      if (method === 'createInvoiceLink') result = 'https://t.me/$mockinvoice123';
      if (method === 'sendMessage') result = { message_id: 9000 + tgCalls.length };
      if (method === 'getChatMember') result = { status: Number(body.user_id) === 555 ? 'administrator' : 'member' };
      if (method === 'setWebhook') mockWebhook = { url: body.url, pending_update_count: 3, allowed_updates: body.allowed_updates };
      if (method === 'getMe') result = { id: 424242, is_bot: true, first_name: 'জীবনসঙ্গী', username: 'JibonSongiBot' };
      if (method === 'getWebhookInfo') result = { ...mockWebhook };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, result }));
    });
  });
  await new Promise((r) => mockTg.listen(3458, r));
  const payDb = path.join(os.tmpdir(), `jibonsongi-pay-test-${Date.now()}.db`);
  // APP_URL points at the app itself so setup-bot-photo can fetch the real
  // public/assets/logo.jpg from /assets/logo.jpg during the test.
  const server = spawn('node', ['server.js'], {
    cwd: __dirname,
    env: { ...process.env, PORT: '3457', DB_PATH: payDb, ADMIN_PASSWORD: 'test-admin-pass',
      AUTOMATION_ENABLED: '0', BOT_TOKEN: 'test-bot-token', STARS_ENABLED: '1',
      TELEGRAM_API_BASE: 'http://localhost:3458', WEBHOOK_SECRET: 'test-webhook-secret',
      APP_URL: 'http://localhost:3457', GROUP_CHAT_ID: '-100999888',
      GROUP_INVITE_URL: 'https://t.me/+25Z3ZHDghc03YWRl', BOT_USERNAME: 'JibonSongiBot',
      GROUP_REPLY_MIN_INTERVAL_MS: '60',
      TURSO_DATABASE_URL: '', TURSO_AUTH_TOKEN: '', NODE_ENV: 'test' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const P = 'http://localhost:3457';
  const pcall = async (method, route, body, token, headers = {}) => {
    const res = await fetch(P + route, { method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  const hook = (update, secret = 'test-webhook-secret') =>
    pcall('POST', '/webhook', update, null, secret ? { 'x-telegram-bot-api-secret-token': secret } : {});
  try {
    for (let i = 0; i < 50; i++) {
      try { const r = await fetch(P + '/health'); if (r.ok) break; } catch {}
      await sleep(200);
    }
    // Buyer with a linked Telegram id
    let r = await pcall('POST', '/api/auth/register', { username: 'buyer_m', password: 'secret1' });
    const buyerToken = r.data.token, buyerId = r.data.user_id;
    const { DatabaseSync } = require('node:sqlite');
    const pdb = new DatabaseSync(payDb);
    pdb.prepare('UPDATE users SET telegram_id = ? WHERE id = ?').run('777001', buyerId);

    // Invoice creation: payload, XTR, amount, pending row
    r = await pcall('POST', '/api/payments/invoice', { product: 'premium' }, buyerToken);
    check('premium invoice created', r.status === 200 && !!r.data.invoice_link && r.data.stars === 250, JSON.stringify(r.data));
    const inv = tgCalls.find((c) => c.method === 'createInvoiceLink');
    check('invoice is XTR with 250 stars (BD monthly price)', inv && inv.body.currency === 'XTR' && inv.body.prices[0].amount === 250);
    check('invoice payload has product, user, nonce', !!inv && new RegExp(`^js:premium:${buyerId}:[0-9a-f]{24}$`).test(inv.body.payload), inv && inv.body.payload);
    const payload = inv.body.payload;
    let row = pdb.prepare('SELECT * FROM payments WHERE payload = ?').get(payload);
    check('pending payment row stored', !!row && row.status === 'pending' && row.stars === 250 && row.user_id === buyerId);

    // Webhook secret enforced
    r = await hook({ pre_checkout_query: { id: 'q0', from: { id: 777001 }, currency: 'XTR', total_amount: 250, invoice_payload: payload } }, 'wrong-secret');
    check('webhook rejects wrong secret', r.status === 401);
    r = await hook({ pre_checkout_query: { id: 'q0', from: { id: 777001 }, currency: 'XTR', total_amount: 250, invoice_payload: payload } }, null);
    check('webhook rejects missing secret', r.status === 401);

    // Pre-checkout: ok for correct, reject for amount mismatch / unknown payload
    r = await hook({ pre_checkout_query: { id: 'q1', from: { id: 777001 }, currency: 'XTR', total_amount: 250, invoice_payload: payload } });
    let ans = tgCalls.filter((c) => c.method === 'answerPreCheckoutQuery').pop();
    check('pre_checkout ok answered', r.status === 200 && ans.body.ok === true && ans.body.pre_checkout_query_id === 'q1');
    r = await hook({ pre_checkout_query: { id: 'q2', from: { id: 777001 }, currency: 'XTR', total_amount: 5, invoice_payload: payload } });
    ans = tgCalls.filter((c) => c.method === 'answerPreCheckoutQuery').pop();
    check('pre_checkout amount mismatch rejected', ans.body.ok === false && !!ans.body.error_message);
    r = await hook({ pre_checkout_query: { id: 'q3', from: { id: 777001 }, currency: 'XTR', total_amount: 250, invoice_payload: 'js:premium:999:deadbeef' } });
    ans = tgCalls.filter((c) => c.method === 'answerPreCheckoutQuery').pop();
    check('pre_checkout unknown payload rejected', ans.body.ok === false);
    r = await pcall('GET', '/api/me', null, buyerToken);
    check('no premium before successful_payment', r.data.is_premium === false);

    // Successful payment grants premium once
    const successUpdate = { message: { from: { id: 777001 }, chat: { id: 777001 },
      successful_payment: { currency: 'XTR', total_amount: 250, invoice_payload: payload,
        telegram_payment_charge_id: 'charge_aaa', provider_payment_charge_id: 'prov_aaa' } } };
    r = await hook(successUpdate);
    check('successful_payment webhook ok', r.status === 200);
    r = await pcall('GET', '/api/me', null, buyerToken);
    check('premium granted after payment', r.data.is_premium === true && !!r.data.premium_until);
    const until1 = r.data.premium_until;
    row = pdb.prepare('SELECT * FROM payments WHERE payload = ?').get(payload);
    check('payment completed with charge id', row.status === 'completed' && row.telegram_payment_charge_id === 'charge_aaa' && !!row.completed_at);
    check('confirmation message sent to buyer', tgCalls.some((c) => c.method === 'sendMessage' && String(c.body.chat_id) === '777001' && c.body.text.includes('Premium চালু')));

    // Duplicate webhook: no double grant
    r = await hook(successUpdate);
    r = await pcall('GET', '/api/me', null, buyerToken);
    check('duplicate webhook does not extend premium', r.data.premium_until === until1);

    // Boost purchase
    r = await pcall('POST', '/api/boost', {}, buyerToken);
    check('boost invoice created 50 stars (BD price)', r.status === 200 && r.data.stars === 50 && r.data.product === 'boost');
    const boostPayload = tgCalls.filter((c) => c.method === 'createInvoiceLink').pop().body.payload;
    await hook({ message: { from: { id: 777001 }, chat: { id: 777001 },
      successful_payment: { currency: 'XTR', total_amount: 50, invoice_payload: boostPayload,
        telegram_payment_charge_id: 'charge_boost', provider_payment_charge_id: 'prov_boost' } } });
    r = await pcall('GET', '/api/premium', null, buyerToken);
    check('boost granted after payment', !!r.data.boosted_until && new Date(r.data.boosted_until) > new Date());

    // Amount mismatch on successful_payment: recorded failed, nothing granted
    r = await pcall('POST', '/api/auth/register', { username: 'buyer2_f', password: 'secret1' });
    const buyer2Token = r.data.token, buyer2Id = r.data.user_id;
    pdb.prepare('UPDATE users SET telegram_id = ? WHERE id = ?').run('777002', buyer2Id);
    r = await pcall('POST', '/api/payments/invoice', { product: 'premium' }, buyer2Token);
    const payload2 = tgCalls.filter((c) => c.method === 'createInvoiceLink').pop().body.payload;
    await hook({ message: { from: { id: 777002 }, chat: { id: 777002 },
      successful_payment: { currency: 'XTR', total_amount: 1, invoice_payload: payload2,
        telegram_payment_charge_id: 'charge_bad', provider_payment_charge_id: 'prov_bad' } } });
    r = await pcall('GET', '/api/me', null, buyer2Token);
    check('amount mismatch grants nothing', r.data.is_premium === false);
    row = pdb.prepare('SELECT * FROM payments WHERE payload = ?').get(payload2);
    check('mismatch payment marked failed', row.status === 'failed');

    // Admin setup-bot: webhook + menu button via mock Telegram API
    const adminH = { 'x-admin-password': 'test-admin-pass' };
    r = await pcall('POST', '/api/admin/setup-bot', {}, null, { 'x-admin-password': 'wrong' });
    check('setup-bot rejects wrong admin password', r.status === 401);
    r = await pcall('POST', '/api/admin/setup-bot', {}, null, adminH);
    check('setup-bot ok with bot username and webhook info', r.status === 200 && r.data.ok === true
      && r.data.bot_username === 'JibonSongiBot'
      && r.data.webhook_url === 'http://localhost:3457/webhook'
      && r.data.pending_update_count === 3
      && r.data.menu_button === true && r.data.menu_button_result === true, JSON.stringify(r.data));
    check('setup-bot response leaks no token or secret',
      !JSON.stringify(r.data).includes('test-bot-token') && !JSON.stringify(r.data).includes('test-webhook-secret'));
    const setHook = tgCalls.find((c) => c.method === 'setWebhook');
    check('setWebhook payload url, secret, allowed updates', !!setHook
      && setHook.body.url === 'http://localhost:3457/webhook'
      && setHook.body.secret_token === 'test-webhook-secret'
      && JSON.stringify(setHook.body.allowed_updates) === JSON.stringify(['message', 'callback_query', 'pre_checkout_query', 'chat_member', 'my_chat_member']),
      JSON.stringify(setHook && setHook.body));
    const menuCall = tgCalls.find((c) => c.method === 'setChatMenuButton');
    check('setChatMenuButton web_app payload', !!menuCall
      && menuCall.body.menu_button.type === 'web_app'
      && menuCall.body.menu_button.text === 'জীবনসঙ্গী খুলুন'
      && menuCall.body.menu_button.web_app.url === 'http://localhost:3457',
      JSON.stringify(menuCall && menuCall.body));
    check('setup-bot verified via getMe and getWebhookInfo',
      tgCalls.some((c) => c.method === 'getMe') && tgCalls.some((c) => c.method === 'getWebhookInfo'));
    const commandsCall = tgCalls.find((c) => c.method === 'setMyCommands');
    check('setup-bot registers start/help/faq commands', !!commandsCall
      && JSON.stringify(commandsCall.body.commands.map((c) => c.command)) === JSON.stringify(['start', 'help', 'faq']));

    // ---------- Private chat FAQ automation ----------
    console.log('Private chat FAQ test (mock Telegram API)');
    const privMsg = (text, over = {}) => ({ message: { message_id: over.message_id || 1,
      from: over.from || { id: 888001, first_name: 'করিম', is_bot: false },
      chat: { id: 888001, type: 'private' }, ...(text != null ? { text } : {}), ...over.fields } });
    const lastSentTo = (chatId) => tgCalls.filter((c) => c.method === 'sendMessage'
      && String(c.body.chat_id) === String(chatId)).pop();
    const kbButtons = (call) => ((call && call.body.reply_markup
      && call.body.reply_markup.inline_keyboard) || []).flat();

    // Unknown private message: welcome + app button + FAQ buttons
    r = await hook(privMsg('আসসালামু আলাইকুম, কেমন আছেন?'));
    let sent = lastSentTo(888001);
    check('private unknown message gets welcome', r.status === 200 && !!sent
      && sent.body.text.includes('স্বাগতম'), sent && sent.body.text);
    check('welcome has app web_app button', kbButtons(sent).some((b) => b.web_app
      && b.web_app.url === 'http://localhost:3457'));
    check('welcome has FAQ callback buttons', ['faq:join', 'faq:search', 'faq:profile', 'faq:bio']
      .every((d) => kbButtons(sent).some((b) => b.callback_data === d)),
      JSON.stringify(kbButtons(sent)));

    // Keyword FAQ in Bangla script and Banglish
    const faqCases = [
      ['কীভাবে join করব?', 'join করা সহজ'],
      ['kivabe join korbo', 'join করা সহজ'],
      ['পাত্রী খুঁজব কীভাবে', 'পাত্র পাত্রী খোঁজা'],
      ['patri khujbo kivabe', 'পাত্র পাত্রী খোঁজা'],
      ['profile banabo kivabe', 'ভালো profile'],
      ['প্রোফাইল তৈরি করতে চাই', 'ভালো profile'],
      ['bio kivabe likhbo', 'উদাহরণ'],
      ['বায়ো লিখতে পারছি না', 'উদাহরণ'],
      ['ছবি কেমন দেব', 'ছবি পরিষ্কার'],
      ['profile edit korbo', 'বদলাতে পারবেন'],
      ['আমার ফোন নম্বর কি দেখা যাবে', 'ফোন নম্বর এখানে দেখানো হয় না'],
      ['keu taka chaiche, report korbo kivabe', 'report করুন'],
      ['probashi hole join kora jabe?', 'প্রবাসী হলেও'],
      ['match hole chat kivabe korbo', 'match হয়'],
    ];
    for (const [q, expect] of faqCases) {
      await hook(privMsg(q));
      sent = lastSentTo(888001);
      check(`FAQ answer for "${q}"`, !!sent && sent.body.text.includes(expect)
        && kbButtons(sent).some((b) => b.web_app && b.web_app.url === 'http://localhost:3457'),
        sent && sent.body.text.slice(0, 80));
    }

    // Stars/payment question: neutral line only, no payment info at all
    for (const q of ['stars koto lagbe?', 'premium price koto', 'পেমেন্ট কীভাবে করব']) {
      await hook(privMsg(q));
      sent = lastSentTo(888001);
      check(`payment question "${q}" gets no payment info`, !!sent
        && !/stars|premium|payment|price|250|75|স্টার|প্রিমিয়াম|পেমেন্ট|দাম/i.test(sent.body.text)
        && kbButtons(sent).some((b) => b.web_app),
        sent && sent.body.text);
    }

    // /start, /help, /faq and non-text private message
    await hook(privMsg('/start'));
    sent = lastSentTo(888001);
    check('/start still works with welcome and FAQ menu', !!sent
      && sent.body.text.includes('স্বাগতম')
      && kbButtons(sent).some((b) => b.callback_data === 'faq:join'));
    await hook(privMsg('/help'));
    sent = lastSentTo(888001);
    check('/help shows FAQ menu', !!sent && kbButtons(sent).some((b) => b.callback_data === 'faq:bio'));
    await hook(privMsg('/faq'));
    sent = lastSentTo(888001);
    check('/faq shows FAQ menu', !!sent && kbButtons(sent).some((b) => b.callback_data === 'faq:search'));
    await hook(privMsg(null, { fields: { sticker: { file_id: 'sticker1' } } }));
    sent = lastSentTo(888001);
    check('private sticker gets welcome into app', !!sent && sent.body.text.includes('স্বাগতম')
      && kbButtons(sent).some((b) => b.web_app));

    // Callback tap: answerCallbackQuery + topic answer with app button
    r = await hook({ callback_query: { id: 'cb1', from: { id: 888001, is_bot: false },
      message: { message_id: 5, chat: { id: 888001, type: 'private' } }, data: 'faq:bio' } });
    sent = lastSentTo(888001);
    const cbAnswer = tgCalls.filter((c) => c.method === 'answerCallbackQuery').pop();
    check('callback faq:bio answered and sends bio help', r.status === 200
      && !!cbAnswer && cbAnswer.body.callback_query_id === 'cb1'
      && !!sent && sent.body.text.includes('উদাহরণ')
      && kbButtons(sent).some((b) => b.web_app)
      && kbButtons(sent).some((b) => b.callback_data === 'faq:menu'));
    await hook({ callback_query: { id: 'cb2', from: { id: 888001, is_bot: false },
      message: { message_id: 6, chat: { id: 888001, type: 'private' } }, data: 'faq:menu' } });
    sent = lastSentTo(888001);
    check('callback faq:menu sends welcome menu', !!sent && sent.body.text.includes('স্বাগতম'));

    // Bot sender in private chat: no reply
    const sentBeforeBot = tgCalls.filter((c) => c.method === 'sendMessage').length;
    await hook(privMsg('hello', { from: { id: 999001, is_bot: true } }));
    check('private message from a bot gets no reply',
      tgCalls.filter((c) => c.method === 'sendMessage').length === sentBeforeBot);

    // Group message with FAQ words: group path only, no private FAQ reply
    const sentBeforeGroup = tgCalls.filter((c) => c.method === 'sendMessage').length;
    await hook({ message: { message_id: 700, from: { id: 888002, first_name: 'রহিম', is_bot: false },
      chat: { id: -100999888, type: 'supergroup', title: 'জীবনসঙ্গী গ্রুপ' },
      text: 'bio kivabe likhbo, profile banabo kivabe' } });
    const groupSends = tgCalls.filter((c) => c.method === 'sendMessage').slice(sentBeforeGroup);
    check('group FAQ words get no private FAQ reply',
      !groupSends.some((c) => String(c.body.chat_id) === '888002')
      && !groupSends.some((c) => c.body.text.includes('উদাহরণ')),
      JSON.stringify(groupSends.map((c) => c.body.chat_id)));

    // Admin setup-bot-photo: logo fetched from APP_URL, sent multipart
    r = await pcall('POST', '/api/admin/setup-bot-photo', {}, null, { 'x-admin-password': 'wrong' });
    check('setup-bot-photo rejects wrong admin password', r.status === 401);
    r = await pcall('POST', '/api/admin/setup-bot-photo', {}, null, adminH);
    check('setup-bot-photo ok with logo info', r.status === 200 && r.data.ok === true
      && r.data.logo_url === 'http://localhost:3457/assets/logo.jpg'
      && r.data.logo_bytes > 1000 && 'description' in r.data, JSON.stringify(r.data));
    check('setup-bot-photo response leaks no token',
      !JSON.stringify(r.data).includes('test-bot-token'));
    const photoCall = tgCalls.find((c) => c.method === 'setMyProfilePhoto');
    check('setMyProfilePhoto multipart photo field and logo file part', !!photoCall
      && !!photoCall.multipart
      && photoCall.multipart.contentType.startsWith('multipart/form-data; boundary=')
      && photoCall.multipart.text.includes('name="photo"')
      && photoCall.multipart.text.includes(JSON.stringify({ type: 'static', photo: 'attach://logo' }))
      && photoCall.multipart.text.includes('name="logo"; filename="logo.jpg"')
      && photoCall.multipart.text.includes('Content-Type: image/jpeg')
      && photoCall.multipart.raw.includes(Buffer.from([0xff, 0xd8, 0xff])),
      photoCall && photoCall.multipart && photoCall.multipart.contentType);
    mockPhotoShouldFail = true;
    r = await pcall('POST', '/api/admin/setup-bot-photo', {}, null, adminH);
    mockPhotoShouldFail = false;
    check('setup-bot-photo surfaces telegram unsupported error clearly', r.status === 502
      && r.data.ok === false && r.data.error_code === 400
      && String(r.data.description).includes('setMyProfilePhoto is not supported')
      && String(r.data.error).includes('setMyProfilePhoto is not supported')
      && !JSON.stringify(r.data).includes('test-bot-token'), JSON.stringify(r.data));

    // Admin payments view + totals
    r = await pcall('GET', '/api/admin/payments', null, null, adminH);
    check('admin payments list and totals', r.status === 200 && r.data.totals.completed_stars === 300
      && r.data.totals.completed_count === 2 && r.data.totals.failed_count === 1
      && r.data.totals.today_stars === 300, JSON.stringify(r.data.totals));
    const premiumPayment = r.data.payments.find((x) => x.telegram_payment_charge_id === 'charge_aaa');

    // Daily report includes stars earned
    r = await pcall('POST', '/api/admin/automation/run', { job: 'daily_report' }, null, adminH);
    check('daily report includes stars earned', r.data.result.stats.stars_earned_today === 300, JSON.stringify(r.data.result.stats));

    // Refund revokes premium
    r = await pcall('POST', '/api/admin/payments/refund', { payment_id: premiumPayment.id }, null, adminH);
    check('admin refund ok', r.status === 200 && r.data.status === 'refunded', JSON.stringify(r.data));
    const refundCall = tgCalls.find((c) => c.method === 'refundStarPayment');
    check('refundStarPayment called with charge id', !!refundCall
      && refundCall.body.telegram_payment_charge_id === 'charge_aaa' && refundCall.body.user_id === 777001);
    r = await pcall('GET', '/api/me', null, buyerToken);
    check('premium revoked after refund', r.data.is_premium === false);
    r = await pcall('POST', '/api/admin/payments/refund', { payment_id: premiumPayment.id }, null, adminH);
    check('double refund rejected', r.status === 409);
    r = await pcall('GET', '/api/admin/payments', null, null, adminH);
    check('totals after refund', r.data.totals.completed_stars === 50 && r.data.totals.refunded_stars === 250,
      JSON.stringify(r.data.totals));
    // Weekly trial pack: 75 Stars, 7 days premium (buyer was refunded above)
    r = await pcall('GET', '/api/premium', null, buyerToken);
    check('BD pricing exposed', r.data.price_stars === 250 && r.data.weekly_price_stars === 75
      && r.data.boost_price_stars === 50 && r.data.verified_price_stars === 100, JSON.stringify(r.data));
    r = await pcall('POST', '/api/payments/invoice', { product: 'premium_weekly' }, buyerToken);
    check('weekly invoice created 75 stars', r.status === 200 && r.data.stars === 75 && r.data.product === 'premium_weekly');
    const weeklyPayload = tgCalls.filter((c) => c.method === 'createInvoiceLink').pop().body.payload;
    check('weekly payload product', new RegExp(`^js:premium_weekly:${buyerId}:[0-9a-f]{24}$`).test(weeklyPayload), weeklyPayload);
    await hook({ message: { from: { id: 777001 }, chat: { id: 777001 },
      successful_payment: { currency: 'XTR', total_amount: 75, invoice_payload: weeklyPayload,
        telegram_payment_charge_id: 'charge_weekly', provider_payment_charge_id: 'prov_weekly' } } });
    r = await pcall('GET', '/api/me', null, buyerToken);
    const weeklyDays = r.data.premium_until ? (new Date(r.data.premium_until) - Date.now()) / 86400000 : 0;
    check('weekly pack grants about 7 days premium', r.data.is_premium === true && weeklyDays > 6 && weeklyDays < 8,
      String(weeklyDays));

    // Verified badge, incomplete profile: stays pending, admin override approves
    r = await pcall('POST', '/api/payments/invoice', { product: 'verified' }, buyerToken);
    check('verified invoice created 100 stars', r.status === 200 && r.data.stars === 100 && r.data.product === 'verified');
    const verifPayload = tgCalls.filter((c) => c.method === 'createInvoiceLink').pop().body.payload;
    await hook({ message: { from: { id: 777001 }, chat: { id: 777001 },
      successful_payment: { currency: 'XTR', total_amount: 100, invoice_payload: verifPayload,
        telegram_payment_charge_id: 'charge_verified', provider_payment_charge_id: 'prov_verified' } } });
    r = await pcall('GET', '/api/me', null, buyerToken);
    check('incomplete profile badge stays pending after payment', r.data.is_verified === false && r.data.verification_status === 'pending',
      JSON.stringify({ v: r.data.is_verified, s: r.data.verification_status }));
    r = await pcall('POST', '/api/payments/invoice', { product: 'verified' }, buyerToken);
    check('second verified application blocked while pending', r.status === 409);
    r = await pcall('GET', '/api/admin/verifications', null, null, adminH);
    const vreq = r.data.verifications.find((x) => x.user_id === buyerId && x.status === 'pending');
    check('verification request in admin queue', !!vreq && vreq.stars === 100, JSON.stringify(r.data.verifications));
    r = await pcall('POST', '/api/admin/verifications/decide', { request_id: vreq.id, action: 'approve' }, null, adminH);
    check('admin approve ok', r.status === 200 && r.data.status === 'approved');
    r = await pcall('GET', '/api/me', null, buyerToken);
    check('badge granted after admin override approval', r.data.is_verified === true && r.data.verification_status === 'approved');
    r = await pcall('POST', '/api/admin/verifications/decide', { request_id: vreq.id, action: 'reject' }, null, adminH);
    check('deciding twice rejected', r.status === 409);

    // Verified rejection refunds Stars and grants no badge (buyer2)
    r = await pcall('POST', '/api/payments/invoice', { product: 'verified' }, buyer2Token);
    const verif2Payload = tgCalls.filter((c) => c.method === 'createInvoiceLink').pop().body.payload;
    await hook({ message: { from: { id: 777002 }, chat: { id: 777002 },
      successful_payment: { currency: 'XTR', total_amount: 100, invoice_payload: verif2Payload,
        telegram_payment_charge_id: 'charge_verified2', provider_payment_charge_id: 'prov_verified2' } } });
    r = await pcall('GET', '/api/admin/verifications', null, null, adminH);
    const vreq2 = r.data.verifications.find((x) => x.user_id === buyer2Id && x.status === 'pending');
    r = await pcall('POST', '/api/admin/verifications/decide', { request_id: vreq2.id, action: 'reject' }, null, adminH);
    check('admin reject refunds stars', r.status === 200 && r.data.refund_ok === true && r.data.status === 'refunded',
      JSON.stringify(r.data));
    check('refundStarPayment called for verified rejection',
      tgCalls.some((c) => c.method === 'refundStarPayment' && c.body.telegram_payment_charge_id === 'charge_verified2'));
    r = await pcall('GET', '/api/me', null, buyer2Token);
    check('rejected user has no badge', r.data.is_verified === false && r.data.verification_status === 'refunded');
    row = pdb.prepare('SELECT * FROM payments WHERE payload = ?').get(verif2Payload);
    check('rejected verified payment marked refunded', row.status === 'refunded');


    // ---------- Auto-verification engine ----------
    // Real PNG fixture (220x220 noise) so photo signature, dimensions and
    // hash checks run against a genuine image file.
    const zlib = require('zlib');
    const crcTable = [];
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0; }
    const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const pngChunk = (type, data) => {
      const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
      const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
      const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
      return Buffer.concat([len, body, crc]);
    };
    const makePhoto = (seed) => {
      const w = 220, h = 220;
      const raw = Buffer.alloc(h * (1 + w * 3));
      let x = seed * 2654435761 >>> 0;
      for (let i = 0; i < raw.length; i++) {
        if (i % (1 + w * 3) === 0) { raw[i] = 0; continue; }
        x = (x * 1664525 + 1013904223) >>> 0; raw[i] = (x >>> 24) & 0xff;
      }
      const ihdr = Buffer.alloc(13);
      ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
      const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        pngChunk('IHDR', ihdr), pngChunk('IDAT', zlib.deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))]);
      return 'data:image/png;base64,' + png.toString('base64');
    };
    const completeProfile = (token, over = {}) => pcall('POST', '/api/profile', {
      name: 'যাচাই পাত্র', gender: 'male', dob: '1994-02-02', district: 'ঢাকা',
      country: 'Bangladesh', city: 'ঢাকা', profession: 'শিক্ষক', education: 'অনার্স',
      marital_status: 'never_married', about: 'পরিবার নিয়ে ঢাকায় থাকি, সৎ আর ধার্মিক জীবনসঙ্গী খুঁজছি।',
      pref_age_min: 22, pref_age_max: 32, photo_data: makePhoto(1), ...over,
    }, token);
    const registerTgUser = async (username, tgId) => {
      const reg = await pcall('POST', '/api/auth/register', { username, password: 'secret1' });
      pdb.prepare('UPDATE users SET telegram_id = ? WHERE id = ?').run(String(tgId), reg.data.user_id);
      return { token: reg.data.token, id: reg.data.user_id, tgId };
    };
    const payVerified = async (u, chargeId) => {
      const invRes = await pcall('POST', '/api/payments/invoice', { product: 'verified' }, u.token);
      if (invRes.status !== 200) return invRes;
      const payload = tgCalls.filter((c) => c.method === 'createInvoiceLink').pop().body.payload;
      await hook({ message: { from: { id: u.tgId }, chat: { id: u.tgId },
        successful_payment: { currency: 'XTR', total_amount: 100, invoice_payload: payload,
          telegram_payment_charge_id: chargeId, provider_payment_charge_id: 'prov_' + chargeId } } });
      return invRes;
    };
    const verifRow = async (userId) => {
      const res = await pcall('GET', '/api/admin/verifications', null, null, adminH);
      return { row: res.data.verifications.find((x) => x.user_id === userId), summary: res.data.summary };
    };

    // 1) Clean complete profile: auto-approved immediately on payment
    const clean = await registerTgUser('clean_m', 777101);
    await completeProfile(clean.token, { name: 'পরিষ্কার পাত্র', photo_data: makePhoto(11) });
    await payVerified(clean, 'charge_v_clean');
    r = await pcall('GET', '/api/me', null, clean.token);
    check('clean profile auto-approved badge on payment', r.data.is_verified === true
      && r.data.verification_status === 'approved' && r.data.verification_decision === 'auto_approved',
      JSON.stringify(r.data));
    let vr = await verifRow(clean.id);
    check('auto-approval logged with score and reasons', vr.row.decision === 'auto_approved'
      && vr.row.score >= 90 && JSON.parse(vr.row.reasons).length > 0, JSON.stringify(vr.row));
    check('approval bot message says not government ID',
      tgCalls.some((c) => c.method === 'sendMessage' && String(c.body.chat_id) === '777101'
        && c.body.text.includes('যাচাই করা প্রোফাইল') && c.body.text.includes('সরকারি পরিচয়পত্র যাচাই নয়')));

    // 2) Scam pattern in bio: auto-reject + automatic refund
    const scam = await registerTgUser('scam_v_m', 777102);
    await completeProfile(scam.token, { name: 'প্রতারক পাত্র', photo_data: makePhoto(12),
      about: 'বিয়ের আগে বিকাশে টাকা পাঠান 01712345678, তারপর কথা হবে ইনশাআল্লাহ।' });
    await payVerified(scam, 'charge_v_scam');
    r = await pcall('GET', '/api/me', null, scam.token);
    check('scam profile auto-rejected, no badge', r.data.is_verified === false
      && r.data.verification_status === 'refunded' && r.data.verification_decision === 'auto_rejected',
      JSON.stringify(r.data));
    check('scam rejection refunded automatically',
      tgCalls.some((c) => c.method === 'refundStarPayment' && c.body.telegram_payment_charge_id === 'charge_v_scam'));

    // 3) Duplicate photo of a verified account: auto-reject + refund
    const dupe = await registerTgUser('dupe_m', 777103);
    await completeProfile(dupe.token, { name: 'অন্য নাম পাত্র', photo_data: makePhoto(11) });
    await payVerified(dupe, 'charge_v_dupe');
    r = await pcall('GET', '/api/me', null, dupe.token);
    check('duplicate verified photo auto-rejected and refunded', r.data.is_verified === false
      && r.data.verification_status === 'refunded'
      && tgCalls.some((c) => c.method === 'refundStarPayment' && c.body.telegram_payment_charge_id === 'charge_v_dupe'),
      JSON.stringify(r.data));

    // 4) Borderline incomplete: pending with checklist, approve after fix
    const border = await registerTgUser('border_v_f', 777104);
    await pcall('POST', '/api/profile', { name: 'অসম্পূর্ণ পাত্রী', gender: 'female', dob: '2000-01-01', district: 'ঢাকা' }, border.token);
    await payVerified(border, 'charge_v_border');
    r = await pcall('GET', '/api/me', null, border.token);
    check('borderline stays pending with fix checklist', r.data.is_verified === false
      && r.data.verification_status === 'pending'
      && Array.isArray(r.data.verification_checklist) && r.data.verification_checklist.length >= 3,
      JSON.stringify(r.data));
    check('checklist sent to user by bot',
      tgCalls.some((c) => c.method === 'sendMessage' && String(c.body.chat_id) === '777104'
        && c.body.text.includes('ঠিক করলেই')));
    r = await completeProfile(border.token, { name: 'অসম্পূর্ণ পাত্রী', gender: 'female', dob: '2000-01-01',
      photo_data: makePhoto(14) });
    check('profile fix triggers immediate auto-approval',
      r.data.verification && r.data.verification.decision === 'auto_approved', JSON.stringify(r.data));
    r = await pcall('GET', '/api/me', null, border.token);
    check('badge on after borderline fix, no admin involved', r.data.is_verified === true);

    // 5) Still incomplete after 7 days: hourly job rejects + refunds
    const stale = await registerTgUser('stale_v_f', 777105);
    await pcall('POST', '/api/profile', { name: 'পুরনো পাত্রী', gender: 'female', dob: '2000-01-01', district: 'ঢাকা' }, stale.token);
    await payVerified(stale, 'charge_v_stale');
    pdb.prepare("UPDATE verification_requests SET created_at = datetime('now', '-8 day') WHERE user_id = ?").run(stale.id);
    r = await pcall('POST', '/api/admin/automation/run', { job: 'verification' }, null, adminH);
    check('verification job expires stale pending', r.data.ok === true && r.data.result.expired_refunded === 1,
      JSON.stringify(r.data));
    r = await pcall('GET', '/api/me', null, stale.token);
    check('stale incomplete refunded after 7 days', r.data.is_verified === false
      && r.data.verification_status === 'refunded' && r.data.verification_decision === 'expired_incomplete'
      && tgCalls.some((c) => c.method === 'refundStarPayment' && c.body.telegram_payment_charge_id === 'charge_v_stale'),
      JSON.stringify(r.data));

    // 6) Serious open moderation flag holds badge until resolved
    const flagged = await registerTgUser('flagged_m', 777106);
    await completeProfile(flagged.token, { name: 'flag পাত্র', photo_data: makePhoto(16) });
    pdb.prepare("INSERT INTO moderation_flags (user_id, source, reason, score, status) VALUES (?, 'chat', 'পরীক্ষা flag', 3, 'pending')").run(flagged.id);
    await payVerified(flagged, 'charge_v_flagged');
    r = await pcall('GET', '/api/me', null, flagged.token);
    check('flagged account held pending, not rejected', r.data.is_verified === false
      && r.data.verification_status === 'pending', JSON.stringify(r.data));
    pdb.prepare("UPDATE moderation_flags SET status = 'approved' WHERE user_id = ?").run(flagged.id);
    r = await pcall('POST', '/api/admin/automation/run', { job: 'verification' }, null, adminH);
    check('hourly re-check approves after flag resolved', r.data.result.auto_approved === 1, JSON.stringify(r.data));
    r = await pcall('GET', '/api/me', null, flagged.token);
    check('badge on after flag resolved', r.data.is_verified === true);

    // 7) Underage profile (inserted directly, API blocks it): auto-reject
    const young = await registerTgUser('young_m', 777107);
    pdb.prepare(`INSERT INTO profiles (user_id, name, gender, dob, district, profession, marital_status, about, pref_age_min, pref_age_max, photo)
      VALUES (?, 'ছোট পাত্র', 'male', '2015-01-01', 'ঢাকা', 'ছাত্র', 'never_married',
      'পরিবার নিয়ে থাকি, সৎ জীবনসঙ্গী খুঁজছি ইনশাআল্লাহ।', 18, 25, ?)`).run(young.id, makePhoto(17));
    await payVerified(young, 'charge_v_young');
    r = await pcall('GET', '/api/me', null, young.token);
    check('underage auto-rejected and refunded', r.data.is_verified === false
      && r.data.verification_status === 'refunded'
      && tgCalls.some((c) => c.method === 'refundStarPayment' && c.body.telegram_payment_charge_id === 'charge_v_young'),
      JSON.stringify(r.data));

    // Admin decision log summary + automation dashboard counts
    vr = await verifRow(clean.id);
    check('admin summary counts auto decisions', vr.summary.auto_approved === 3
      && vr.summary.auto_rejected === 3 && vr.summary.expired_incomplete === 1 && vr.summary.pending === 0,
      JSON.stringify(vr.summary));
    r = await pcall('GET', '/api/admin/automation', null, null, adminH);
    check('automation dashboard shows verification job and counts',
      !!r.data.jobs.verification && r.data.verification.auto_approved === 3
      && r.data.verification.auto_rejected === 3, JSON.stringify(r.data.verification));

    // 8) Manual override still works: revoke, then approve again
    vr = await verifRow(clean.id);
    r = await pcall('POST', '/api/admin/verifications/decide', { request_id: vr.row.id, action: 'revoke' }, null, adminH);
    check('admin override revoke ok', r.status === 200 && r.data.status === 'revoked', JSON.stringify(r.data));
    r = await pcall('GET', '/api/me', null, clean.token);
    check('badge removed after revoke', r.data.is_verified === false && r.data.verification_status === 'revoked');
    r = await pcall('POST', '/api/admin/verifications/decide', { request_id: vr.row.id, action: 'approve' }, null, adminH);
    check('admin override re-approve ok', r.status === 200 && r.data.decision === 'manual_approved');
    r = await pcall('GET', '/api/me', null, clean.token);
    check('badge back after override approve', r.data.is_verified === true);


    // ---------- Telegram group automation + marketing ----------
    console.log('Telegram group test (mock Telegram API)');
    const GROUP_ID = -100999888;
    const groupMsg = (over = {}) => ({ message: { message_id: over.message_id || 1,
      from: over.from || { id: 444, first_name: 'রহিম' },
      chat: { id: GROUP_ID, type: 'supergroup', title: 'জীবনসঙ্গী গ্রুপ' }, ...over.fields } });
    const sentToGroup = () => tgCalls.filter((c) => c.method === 'sendMessage' && Number(c.body.chat_id) === GROUP_ID);
    const deletedIds = () => tgCalls.filter((c) => c.method === 'deleteMessage').map((c) => c.body.message_id);

    // Public config + referral share carry the group invite
    r = await pcall('GET', '/api/config');
    check('config exposes group invite url', r.data.group_invite_url === 'https://t.me/+25Z3ZHDghc03YWRl');
    r = await pcall('GET', '/api/referral', null, clean.token);
    check('referral share text includes group invite', r.data.share_text.includes('https://t.me/+25Z3ZHDghc03YWRl')
      && r.data.group_invite_url === 'https://t.me/+25Z3ZHDghc03YWRl');

    // Welcome new member: join tracked, big onboarding button with source,
    // private-chat button as second entry. Bot cannot DM first.
    await hook(groupMsg({ fields: { new_chat_members: [
      { id: 444, first_name: 'রহিম', username: 'rahim_group', is_bot: false }] } }));
    let welcome = sentToGroup().pop();
    check('welcome message sent to group', !!welcome && welcome.body.text.includes('স্বাগতম রহিম')
      && welcome.body.text.includes('২ মিনিটে ফ্রি profile')
      && welcome.body.text.includes('নম্বর গোপন')
      && welcome.body.text.includes('invite'), JSON.stringify(welcome && welcome.body));
    const welcomeRows = welcome.body.reply_markup.inline_keyboard;
    check('welcome has big onboarding web_app button with group source',
      welcomeRows[0].length === 1
      && welcomeRows[0][0].text.includes('ফ্রি প্রোফাইল তৈরি করুন')
      && welcomeRows[0][0].web_app
      && welcomeRows[0][0].web_app.url === 'http://localhost:3457/?src=group_onboard',
      JSON.stringify(welcomeRows));
    check('welcome second row has private bot chat and invite buttons',
      welcomeRows[1].some((b) => b.url === 'https://t.me/JibonSongiBot?start=group_onboard')
      && welcomeRows[1].some((b) => b.url === 'https://t.me/+25Z3ZHDghc03YWRl'));
    let joinRow = pdb.prepare('SELECT * FROM group_joins WHERE telegram_user_id = ?').get('444');
    check('group join tracked as pending with username and source',
      !!joinRow && joinRow.status === 'pending' && joinRow.username === 'rahim_group'
      && joinRow.first_name === 'রহিম' && joinRow.source === 'group' && !!joinRow.joined_at,
      JSON.stringify(joinRow));

    // Group member opens app from welcome link and completes onboarding:
    // source stored, join converted with elapsed time, private welcome sent.
    const makeInitData = (tgId, startParam = '') => {
      const crypto = require('crypto');
      const params = new URLSearchParams({
        auth_date: String(Math.floor(Date.now() / 1000)),
        query_id: 'test-query',
        user: JSON.stringify({ id: tgId, first_name: 'রহিম', username: 'rahim_group' }),
      });
      if (startParam) params.set('start_param', startParam);
      const pairs = [...params.entries()].sort(([a], [b]) => a.localeCompare(b));
      const checkString = pairs.map(([k, v]) => `${k}=${v}`).join('\n');
      const secret = crypto.createHmac('sha256', 'WebAppData').update('test-bot-token').digest();
      params.set('hash', crypto.createHmac('sha256', secret).update(checkString).digest('hex'));
      return params.toString();
    };
    r = await pcall('POST', '/api/auth/telegram',
      { initData: makeInitData(444, 'group_onboard'), src: 'group_onboard' });
    check('group member telegram auth ok with group source',
      r.status === 200 && r.data.source === 'group', JSON.stringify(r.data));
    const groupUserToken = r.data.token;
    const groupUserId = r.data.user_id;
    r = await completeProfile(groupUserToken, { name: 'গ্রুপ রহিম', photo_data: makePhoto(21) });
    check('group member profile completed', r.status === 200, JSON.stringify(r.data));
    joinRow = pdb.prepare('SELECT * FROM group_joins WHERE telegram_user_id = ?').get('444');
    check('group join marked converted with user and conversion time',
      joinRow.status === 'converted' && joinRow.user_id === groupUserId
      && !!joinRow.converted_at && joinRow.conversion_seconds >= 0,
      JSON.stringify(joinRow));
    r = await pcall('GET', '/api/me', null, groupUserToken);
    check('source attribution stored on user and profile',
      r.data.source === 'group' && r.data.profile.source === 'group', JSON.stringify(r.data));
    check('private welcome sent after group onboarding',
      tgCalls.some((c) => c.method === 'sendMessage' && String(c.body.chat_id) === '444'
        && c.body.text.includes('profile তৈরি হয়ে গেছে')
        && c.body.text.includes('গ্রুপে আগেই যোগ দিয়েছেন')));

    // Source attribution: referral and direct stay distinct from group.
    r = await pcall('GET', '/api/me', null, clean.token);
    const inviterCode = r.data.referral_code;
    r = await pcall('POST', '/api/auth/register',
      { username: 'source_ref_m', password: 'secret1', ref: inviterCode });
    check('referral source attribution stored', r.data.source === 'referral', JSON.stringify(r.data));
    r = await pcall('POST', '/api/auth/register',
      { username: 'source_direct_m', password: 'secret1' });
    check('direct source attribution stored', r.data.source === 'direct', JSON.stringify(r.data));
    r = await pcall('GET', '/api/admin/stats', null, null, adminH);
    check('admin stats by source and group funnel',
      r.data.sources.group.users >= 1 && r.data.sources.group.profiles >= 1
      && r.data.sources.referral.users >= 1 && r.data.sources.direct.users >= 1
      && r.data.group_funnel.joins >= 1 && r.data.group_funnel.onboarded >= 1,
      JSON.stringify({ sources: r.data.sources, funnel: r.data.group_funnel }));

    // Commands answered, rate limited per group
    await sleep(90);
    await hook(groupMsg({ message_id: 2, fields: { text: '/rules' } }));
    check('/rules answered in Bangla', sentToGroup().pop().body.text.includes('গ্রুপের নিয়ম'));
    const beforeRate = sentToGroup().length;
    await hook(groupMsg({ message_id: 3, fields: { text: '/app' } }));
    check('second command inside interval rate limited', sentToGroup().length === beforeRate);
    await sleep(90);
    await hook(groupMsg({ message_id: 4, fields: { text: '/premium@JibonSongiBot' } }));
    check('/premium answered after interval', sentToGroup().pop().body.text.includes('75 Stars'));

    // Spam link deleted + warning once
    await sleep(90);
    await hook(groupMsg({ message_id: 10, fields: { text: 'এখানে ক্লিক করুন https://spam.example.com/win' } }));
    check('external link spam deleted', deletedIds().includes(10));
    check('spam warning sent', sentToGroup().pop().body.text.includes('মুছে দেওয়া হয়েছে'));
    // Repeat offense: bkash number deleted + muted
    await hook(groupMsg({ message_id: 11, fields: { text: 'বিকাশে টাকা পাঠান 01712345678' } }));
    check('bkash number spam deleted', deletedIds().includes(11));
    const mute = tgCalls.find((c) => c.method === 'restrictChatMember');
    check('repeat offender muted 1 hour', !!mute && Number(mute.body.chat_id) === GROUP_ID
      && mute.body.user_id === 444 && mute.body.permissions.can_send_messages === false
      && mute.body.until_date > Math.floor(Date.now() / 1000) + 3000);
    // Admin message never deleted
    await hook(groupMsg({ message_id: 12, from: { id: 555, first_name: 'Admin' },
      fields: { text: 'ঘোষণা https://example.com/notice' } }));
    check('admin message not deleted', !deletedIds().includes(12));
    // Repeated identical message: third one deleted
    for (let i = 0; i < 3; i++) {
      await hook(groupMsg({ message_id: 20 + i, from: { id: 556, first_name: 'করিম' },
        fields: { text: 'আসসালামু আলাইকুম সবাই কেমন আছেন' } }));
    }
    check('third identical message deleted', deletedIds().includes(22) && !deletedIds().includes(20));
    // Own invite link is allowed
    await hook(groupMsg({ message_id: 30, from: { id: 557, first_name: 'সালমা' },
      fields: { text: 'বন্ধুদের invite করুন https://t.me/+25Z3ZHDghc03YWRl' } }));
    check('own group invite link allowed', !deletedIds().includes(30));

    // Highlight opt-in: default off, toggle on for clean profile only
    r = await pcall('GET', '/api/me', null, border.token);
    check('group highlight opt-in default off', r.data.profile.group_highlight_opt_in === false);
    r = await pcall('POST', '/api/profile/group-highlight', { opt_in: true }, clean.token);
    check('group highlight opt-in toggle on', r.data.ok === true && r.data.group_highlight_opt_in === true);
    r = await pcall('GET', '/api/me', null, clean.token);
    check('opt-in saved on profile', r.data.profile.group_highlight_opt_in === true
      && r.data.group_invite_url === 'https://t.me/+25Z3ZHDghc03YWRl');

    // Daily marketing force run: anonymized highlight + engagement question
    const postsBefore = sentToGroup().length;
    r = await pcall('POST', '/api/admin/automation/run', { job: 'group_marketing' }, null, adminH);
    check('group marketing job sends posts', r.data.ok === true && r.data.result.sent.length === 2,
      JSON.stringify(r.data));
    const marketing = sentToGroup().slice(postsBefore);
    const highlight = marketing.find((c) => c.body.text.includes('profile highlight'));
    check('highlight anonymized: age district profession, no name/photo/contact',
      !!highlight && highlight.body.text.includes('ঢাকা') && highlight.body.text.includes('শিক্ষক')
      && !highlight.body.text.includes('পরিষ্কার পাত্র') && !highlight.body.text.includes('data:image')
      && !/01[3-9]\d{8}/.test(highlight.body.text), highlight && highlight.body.text);
    check('highlight only for opted-in user', r.data.result.sent[0].highlighted_user_id === clean.id);
    const question = marketing.find((c) => c.body.text.includes('আজকের আলোচনা'));
    check('evening engagement question posted with buttons', !!question
      && question.body.reply_markup.inline_keyboard[0].some((b) => b.url === 'https://t.me/+25Z3ZHDghc03YWRl'));

    // Admin panel group status + daily report group activity
    r = await pcall('GET', '/api/admin/automation', null, null, adminH);
    check('admin group status: chat id, welcomes, spam, posts log',
      !!r.data.group && r.data.group.active_chat_id === String(GROUP_ID)
      && r.data.group.welcome_total >= 1 && r.data.group.spam_deleted_total >= 3
      && r.data.group.posts.length >= 2 && !!r.data.jobs.group_marketing,
      JSON.stringify(r.data.group && { ...r.data.group, posts: undefined }));
    r = await pcall('POST', '/api/admin/automation/run', { job: 'daily_report' }, null, adminH);
    check('daily report includes group activity', r.data.result.stats.group_welcomes_today >= 1
      && r.data.result.stats.group_posts_today >= 2 && r.data.result.stats.group_spam_deleted_today >= 3,
      JSON.stringify(r.data.result.stats));

    // Gentle onboarding reminder: only pending >24h with @username, once
    // per person, one batch per day, none for converted/left/no-username,
    // and none while group marketing is toggled off.
    await hook(groupMsg({ message_id: 40, fields: { new_chat_members: [
      { id: 445, first_name: 'পুরনো', username: 'pending_old', is_bot: false },
      { id: 447, first_name: 'চলে গেছেন', username: 'left_old', is_bot: false },
      { id: 448, first_name: 'নামহীন', is_bot: false },
      { id: 449, first_name: 'নতুন', username: 'pending_new', is_bot: false },
    ] } }));
    await hook(groupMsg({ message_id: 41, fields: {
      left_chat_member: { id: 447, first_name: 'চলে গেছেন', username: 'left_old', is_bot: false } } }));
    pdb.prepare("UPDATE group_joins SET joined_at = datetime('now', '-25 hour') WHERE telegram_user_id IN ('444','445','447','448')").run();
    joinRow = pdb.prepare('SELECT * FROM group_joins WHERE telegram_user_id = ?').get('447');
    check('left member tracked and excluded from pending', joinRow.status === 'left' && !!joinRow.left_at,
      JSON.stringify(joinRow));

    r = await pcall('POST', '/api/admin/automation/toggle',
      { job: 'group_marketing', enabled: false }, null, adminH);
    check('group marketing toggled off for reminder test', r.data.enabled === false);
    let reminderBefore = sentToGroup().filter((c) => c.body.text.includes('@pending_old')).length;
    r = await pcall('POST', '/api/admin/automation/run', { job: 'group_marketing' }, null, adminH);
    check('no onboarding reminder while group marketing off',
      r.data.result.onboarding_reminder.skipped === 'group_marketing_disabled'
      && sentToGroup().filter((c) => c.body.text.includes('@pending_old')).length === reminderBefore,
      JSON.stringify(r.data.result.onboarding_reminder));

    r = await pcall('POST', '/api/admin/automation/toggle',
      { job: 'group_marketing', enabled: true }, null, adminH);
    r = await pcall('POST', '/api/admin/automation/run', { job: 'group_marketing' }, null, adminH);
    const reminder = sentToGroup().filter((c) => c.body.text.includes('@pending_old')).pop();
    check('onboarding reminder sent after 24h tagging pending username',
      r.data.result.onboarding_reminder.sent === true
      && JSON.stringify(r.data.result.onboarding_reminder.tagged) === JSON.stringify(['pending_old'])
      && !!reminder && reminder.body.text.includes('তাড়াহুড়া নেই'),
      JSON.stringify(r.data.result.onboarding_reminder));
    check('reminder has onboarding button and tags nobody else',
      reminder.body.reply_markup.inline_keyboard[0][0].web_app.url
        === 'http://localhost:3457/?src=group_onboard'
      && !reminder.body.text.includes('@rahim_group')
      && !reminder.body.text.includes('@left_old')
      && !reminder.body.text.includes('@pending_new'));
    joinRow = pdb.prepare('SELECT * FROM group_joins WHERE telegram_user_id = ?').get('445');
    check('reminder marked once on pending join', !!joinRow.reminded_at && joinRow.reminder_count === 1,
      JSON.stringify(joinRow));

    reminderBefore = sentToGroup().filter((c) => c.body.text.includes('@pending_old')).length;
    r = await pcall('POST', '/api/admin/automation/run', { job: 'group_marketing' }, null, adminH);
    check('onboarding reminder not repeated same day or same person',
      r.data.result.onboarding_reminder.sent === false
      && sentToGroup().filter((c) => c.body.text.includes('@pending_old')).length === reminderBefore,
      JSON.stringify(r.data.result.onboarding_reminder));
    joinRow = pdb.prepare('SELECT * FROM group_joins WHERE telegram_user_id = ?').get('445');
    check('reminder count stays one', joinRow.reminder_count === 1);

    // Admin funnel + daily report conversion after reminder scenario
    r = await pcall('GET', '/api/admin/automation', null, null, adminH);
    check('admin group funnel joins onboarded pending conversion pending list',
      r.data.group.funnel.joins >= 5 && r.data.group.funnel.onboarded >= 1
      && r.data.group.funnel.pending >= 3 && r.data.group.funnel.conversion_rate > 0
      && r.data.group.pending_list.some((p) => p.username === 'pending_old')
      && r.data.group.sources.group.profiles >= 1,
      JSON.stringify(r.data.group.funnel));
    r = await pcall('POST', '/api/admin/automation/run', { job: 'daily_report' }, null, adminH);
    check('daily report includes group conversion and sources',
      r.data.result.stats.group_joins_total >= 5
      && r.data.result.stats.group_onboarded_total >= 1
      && r.data.result.stats.group_pending_onboarding >= 3
      && r.data.result.stats.group_conversion_rate > 0
      && r.data.result.stats.source_group_users_today >= 1
      && r.data.result.stats.source_referral_users_today >= 1
      && r.data.result.stats.source_direct_users_today >= 1,
      JSON.stringify(r.data.result.stats));

    pdb.close();
  } finally {
    server.kill();
    mockTg.close();
    try { fs.unlinkSync(payDb); } catch {}
  }
}

// ---------- Netlify Functions simulation (child process) ----------
async function netlifyFunctionTests() {
  const netlifyDb = path.join(os.tmpdir(), `jibonsongi-netlify-test-${Date.now()}.db`);
  const child = spawn('node', ['test-netlify.js'], {
    cwd: __dirname,
    env: { ...process.env, DB_PATH: netlifyDb, ADMIN_PASSWORD: 'test-admin-pass',
      CRON_SECRET: 'test-cron-secret', AUTOMATION_ENABLED: '0', BOT_TOKEN: '',
      STARS_ENABLED: '', TURSO_DATABASE_URL: '', TURSO_AUTH_TOKEN: '', NODE_ENV: 'test' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d; process.stdout.write(d); });
  child.stderr.on('data', (d) => { out += d; process.stderr.write(d); });
  const code = await new Promise((resolve) => child.on('close', resolve));
  try { fs.unlinkSync(netlifyDb); } catch {}
  // The child prints its own PASS/FAIL lines; count it as one suite here.
  check('netlify function simulation suite', code === 0, 'exit ' + code);
}

(async () => {
  await tursoAdapterUnitTests();
  const server = spawn('node', ['server.js'], {
    cwd: __dirname,
    env: { ...process.env, PORT: String(PORT), DB_PATH: tmpDb, ADMIN_PASSWORD: 'test-admin-pass', AUTOMATION_ENABLED: '0', BOT_TOKEN: '', STARS_ENABLED: '', TURSO_DATABASE_URL: '', TURSO_AUTH_TOKEN: '', NODE_ENV: 'test' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    for (let i = 0; i < 50; i++) {
      try { const r = await fetch(BASE + '/health'); if (r.ok) break; } catch {}
      await sleep(200);
    }
    console.log('JibonSongi integration test');

    // Static + safety pages
    const home = await fetch(BASE + '/');
    const homeText = await home.text();
    check('home page loads with onboarding UI', home.status === 200 && homeText.includes('view-onboard'));
    check('privacy page loads', (await fetch(BASE + '/privacy.html')).status === 200);
    check('terms page loads', (await fetch(BASE + '/terms.html')).status === 200);

    // Events (anonymous signup_started)
    let r = await call('POST', '/api/events', { name: 'signup_started', anon_id: 'test-anon' });
    check('funnel event accepted', r.status === 201);

    // Register inviter + invitee with referral
    r = await call('POST', '/api/auth/register', { username: 'inviter_m', password: 'secret1' });
    check('register inviter', r.status === 201 && !!r.data.token);
    const inviterToken = r.data.token, inviterId = r.data.user_id;
    r = await call('GET', '/api/me', null, inviterToken);
    const refCode = r.data.referral_code;
    check('referral code issued', !!refCode, JSON.stringify(r.data));

    r = await call('POST', '/api/auth/register', { username: 'invitee_f', password: 'secret1', ref: refCode });
    check('register invitee with ref', r.status === 201);
    const inviteeToken = r.data.token, inviteeId = r.data.user_id;

    // Under 18 rejected
    r = await call('POST', '/api/profile', { name: 'ছোট', gender: 'female', dob: '2015-01-01', district: 'ঢাকা' }, inviteeToken);
    check('under 18 profile rejected', r.status === 403, JSON.stringify(r.data));

    // Onboarding completion (profile create) triggers referral reward
    r = await call('POST', '/api/profile', {
      name: 'পরীক্ষা পাত্রী', gender: 'female', dob: '2000-05-10', district: 'ঢাকা',
      country: 'Bangladesh', city: 'মিরপুর', profession: 'শিক্ষক', education: 'অনার্স',
      marital_status: 'never_married', religious_practice: 'নিয়মিত নামাজ পড়ি', height_cm: 160,
      about: 'পরীক্ষার profile', pref_age_min: 24, pref_age_max: 35,
    }, inviteeToken);
    check('invitee profile created (onboarding done)', r.status === 200, JSON.stringify(r.data));
    // Photo stored in DB as data URL (survives ephemeral free-host disk)
    const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';
    r = await call('POST', '/api/profile', {
      name: 'পরীক্ষা পাত্রী', gender: 'female', dob: '2000-05-10', district: 'ঢাকা', photo_data: tinyPng,
    }, inviteeToken);
    check('profile photo accepted', r.status === 200, JSON.stringify(r.data));
    r = await call('GET', '/api/me', null, inviteeToken);
    check('photo returned from DB as data URL', r.data.profile && r.data.profile.photo === tinyPng);
    r = await call('GET', '/api/me', null, inviteeToken);
    check('invitee got 7 day premium reward', r.data.is_premium === true && !!r.data.premium_until);
    r = await call('GET', '/api/referral', null, inviterToken);
    check('referral stats show rewarded invite', r.data.invited === 1 && r.data.rewarded === 1, JSON.stringify(r.data));

    // Inviter profile (male)
    r = await call('POST', '/api/profile', {
      name: 'পরীক্ষা পাত্র', gender: 'male', dob: '1995-03-03', district: 'ঢাকা',
      country: 'Saudi Arabia', city: 'রিয়াদ', probashi: true, profession: 'প্রবাসী শ্রমিক',
      education: 'HSC', marital_status: 'never_married', height_cm: 172, about: 'পরীক্ষার profile',
    }, inviterToken);
    check('inviter profile created', r.status === 200);

    // Create 7 more female profiles to test free limit on a fresh male user
    for (let i = 1; i <= 7; i++) {
      const reg = await call('POST', '/api/auth/register', { username: 'test_f' + i, password: 'secret1' });
      await call('POST', '/api/profile', {
        name: 'পরীক্ষা মেয়ে ' + i, gender: 'female', dob: '2001-01-01', district: 'ঢাকা',
        country: 'Bangladesh', city: 'ঢাকা', profession: 'চাকরি', education: 'অনার্স',
      }, reg.data.token);
    }
    r = await call('POST', '/api/auth/register', { username: 'free_male', password: 'secret1' });
    const freeToken = r.data.token;
    await call('POST', '/api/profile', {
      name: 'ফ্রি পাত্র', gender: 'male', dob: '1996-06-06', district: 'ঢাকা', country: 'Bangladesh',
    }, freeToken);
    r = await call('GET', '/api/browse', null, freeToken);
    check('free browse returns max 5 profiles', r.data.profiles.length === 5, 'got ' + r.data.profiles.length);
    check('free remaining today is 0 after viewing 5', r.data.remaining_today === 0);
    // Like them all so next browse would need new profiles, limit must block
    for (const p of r.data.profiles) await call('POST', '/api/interest', { to_id: p.user_id, kind: 'pass' }, freeToken);
    r = await call('GET', '/api/browse', null, freeToken);
    check('free daily limit enforced server-side', r.data.limit_reached === true && r.data.profiles.length === 0);

    // Mutual interest + chat
    r = await call('GET', '/api/browse', null, inviterToken);
    const seen = r.data.profiles.find((p) => p.user_id === inviteeId);
    check('browse shows opposite gender profile', !!seen);
    r = await call('POST', '/api/interest', { to_id: inviteeId, kind: 'like' }, inviterToken);
    check('like sent, not mutual yet', r.data.ok === true && r.data.mutual === false);
    r = await call('POST', '/api/chat', { to_id: inviteeId, body: 'আসসালামু আলাইকুম' }, inviterToken);
    check('chat blocked before mutual interest', r.status === 403);
    r = await call('POST', '/api/interest', { to_id: inviterId, kind: 'like' }, inviteeToken);
    check('mutual interest detected', r.data.mutual === true);
    r = await call('GET', '/api/matches', null, inviterToken);
    check('match listed', r.data.matches.some((m) => m.user_id === inviteeId));
    r = await call('POST', '/api/chat', { to_id: inviteeId, body: 'আসসালামু আলাইকুম, কেমন আছেন?' }, inviterToken);
    check('chat message sent after match', r.status === 201);
    r = await call('POST', '/api/chat', { to_id: inviteeId, body: 'আমার নম্বর 01712345678, কল করুন' }, inviterToken);
    check('phone number blocked in chat', r.status === 422 && r.data.blocked_contact_info === true, JSON.stringify(r.data));
    r = await call('POST', '/api/chat', { to_id: inviteeId, body: 'whatsapp এ আসুন' }, inviterToken);
    check('whatsapp mention blocked in chat', r.status === 422);
    r = await call('GET', '/api/chat?with=' + inviterId, null, inviteeToken);
    check('chat history readable by other side', r.data.messages && r.data.messages.length === 1, JSON.stringify(r));

    // Report + block
    r = await call('POST', '/api/report', { reported_id: inviterId, reason: 'পরীক্ষা report' }, inviteeToken);
    check('report accepted', r.status === 201);
    r = await call('POST', '/api/block', { blocked_id: inviterId }, inviteeToken);
    check('block accepted', r.status === 200);
    r = await call('GET', '/api/chat?with=' + inviterId, null, inviteeToken);
    check('chat blocked after block', r.status === 403);

    // Premium stub must not fake payment
    r = await call('GET', '/api/premium', null, freeToken);
    check('premium page data BD prices, stars disabled', r.data.stars_enabled === false && r.data.price_stars === 250 && r.data.weekly_price_stars === 75 && r.data.boost_price_stars === 50 && r.data.verified_price_stars === 100);
    r = await call('POST', '/api/premium/invoice', {}, freeToken);
    check('stars invoice stub returns 501 without token', r.status === 501);
    r = await call('POST', '/api/boost', {}, freeToken);
    check('boost invoice 501 without stars enabled', r.status === 501);

    // Webhook stub without token
    r = await call('POST', '/webhook', { message: { text: '/start', chat: { id: 1 } } });
    check('webhook inactive without BOT_TOKEN', r.status === 501);
    r = await call('POST', '/api/auth/telegram', { initData: 'x' });
    check('telegram auth inactive without BOT_TOKEN', r.status === 501);


    // ---------- Admin automation ----------
    const adminH = { 'x-admin-password': 'test-admin-pass' };
    const { DatabaseSync } = require('node:sqlite');
    const directDb = new DatabaseSync(tmpDb);
    const directRun = (sql, ...params) => {
      for (let i = 0; i < 20; i++) {
        try { return directDb.prepare(sql).run(...params); }
        catch (e) { if (!/locked|busy/i.test(e.message)) throw e; }
      }
      throw new Error('db locked');
    };

    // Clear scam profile: payment app + number + money ask -> auto-ban
    r = await call('POST', '/api/auth/register', { username: 'scammer_m', password: 'secret1' });
    const scammerToken = r.data.token, scammerId = r.data.user_id;
    await call('POST', '/api/profile', {
      name: 'প্রতারক', gender: 'male', dob: '1994-01-01', district: 'ঢাকা',
      about: 'বিয়ের আগে বিকাশে টাকা পাঠান 01712345678, registration fee লাগবে',
    }, scammerToken);
    // Borderline profile: one weak signal only -> flag, never auto-ban
    r = await call('POST', '/api/auth/register', { username: 'borderline_f', password: 'secret1' });
    const borderlineToken = r.data.token, borderlineId = r.data.user_id;
    await call('POST', '/api/profile', {
      name: 'সীমান্ত পাত্রী', gender: 'female', dob: '2000-01-01', district: 'ঢাকা',
      profession: 'ট্রাভেল এজেন্সি', education: 'অনার্স', about: 'আমি visa সংক্রান্ত কাজ করি, পরিবার নিয়ে থাকি।',
    }, borderlineToken);

    r = await call('POST', '/api/admin/automation/run', { job: 'moderation' }, null, adminH);
    check('automation moderation run ok', r.status === 200 && r.data.ok === true, JSON.stringify(r.data));
    check('clear scam auto-banned', r.data.result.auto_banned >= 1, JSON.stringify(r.data.result));
    r = await call('GET', '/api/me', null, scammerToken);
    check('scammer session killed after auto-ban', r.status === 401);
    r = await call('GET', '/api/me', null, borderlineToken);
    check('borderline user NOT banned on weak signal', r.status === 200);
    r = await call('GET', '/api/admin/automation', null, null, adminH);
    check('automation status has jobs and log', !!r.data.jobs.moderation && r.data.log.length > 0);
    const borderlineFlag = r.data.flags.find((f) => f.user_id === borderlineId && f.status === 'pending');
    check('borderline queued in flag list with reason', !!borderlineFlag && !!borderlineFlag.reason, JSON.stringify(r.data.flags));
    const scamFlag = r.data.flags.find((f) => f.user_id === scammerId && f.status === 'auto_banned');
    check('auto-ban logged as reversible flag', !!scamFlag);
    // Reverse the auto-ban from admin panel, then ban again via flag action
    r = await call('POST', '/api/admin/automation/flag', { flag_id: scamFlag.id, action: 'unban' }, null, adminH);
    check('admin can reverse auto-ban', r.data.ok === true);
    r = await call('POST', '/api/auth/login', { username: 'scammer_m', password: 'secret1' });
    check('unbanned user can login again', r.status === 200);
    r = await call('POST', '/api/admin/automation/flag', { flag_id: borderlineFlag.id, action: 'approve' }, null, adminH);
    check('admin approves borderline flag', r.data.ok === true);

    // Dormant: inactive 30+ days hidden from browse until return
    r = await call('POST', '/api/auth/register', { username: 'dormant_f', password: 'secret1' });
    const dormantId = r.data.user_id;
    await call('POST', '/api/profile', { name: 'ঘুমন্ত পাত্রী', gender: 'female', dob: '2000-01-01', district: 'সিলেট' }, r.data.token);
    r = await call('POST', '/api/auth/register', { username: 'active_f', password: 'secret1' });
    const activeId = r.data.user_id;
    await call('POST', '/api/profile', { name: 'সক্রিয় পাত্রী', gender: 'female', dob: '2000-01-01', district: 'সিলেট', profession: 'শিক্ষক', education: 'অনার্স', about: 'পরিবার নিয়ে থাকি' }, r.data.token);
    directRun("UPDATE users SET last_active_at = datetime('now', '-40 day') WHERE id = ?", dormantId);
    r = await call('POST', '/api/admin/automation/run', { job: 'quality' }, null, adminH);
    check('quality job marks dormant', r.data.result.marked_dormant >= 1, JSON.stringify(r.data.result));
    r = await call('POST', '/api/auth/register', { username: 'sylhet_m', password: 'secret1' });
    const sylhetToken = r.data.token;
    await call('POST', '/api/profile', { name: 'সিলেটি পাত্র', gender: 'male', dob: '1995-01-01', district: 'সিলেট', pref_district: 'সিলেট' }, sylhetToken);
    r = await call('GET', '/api/browse', null, sylhetToken);
    const browseIds = r.data.profiles.map((p) => p.user_id);
    check('dormant profile hidden from browse', !browseIds.includes(dormantId) && browseIds.includes(activeId), JSON.stringify(browseIds));

    // Premium expiry: reminder 2 days before, downgrade after expiry
    r = await call('POST', '/api/auth/register', { username: 'expiring_m', password: 'secret1' });
    const expiringToken = r.data.token, expiringId = r.data.user_id;
    await call('POST', '/api/profile', { name: 'মেয়াদ পাত্র', gender: 'male', dob: '1995-01-01', district: 'ঢাকা' }, expiringToken);
    directRun("UPDATE users SET premium_until = datetime('now', '+1 day') WHERE id = ?", expiringId);
    r = await call('POST', '/api/admin/automation/run', { job: 'engagement' }, null, adminH);
    check('engagement job sends premium expiry reminder', r.data.result.premium_expiry_reminders >= 1, JSON.stringify(r.data.result));
    r = await call('GET', '/api/notifications', null, expiringToken);
    check('expiry reminder in notifications', r.data.notifications.some((n) => n.kind === 'premium_expiry'));
    r = await call('POST', '/api/notifications/opt-out', { opt_out: true }, expiringToken);
    check('notification opt-out works', r.data.notify_opt_out === true);
    directRun("UPDATE users SET premium_until = datetime('now', '-1 day') WHERE id = ?", expiringId);
    r = await call('POST', '/api/admin/automation/run', { job: 'cleanup' }, null, adminH);
    check('cleanup downgrades expired premium', r.data.result.premium_downgraded >= 1, JSON.stringify(r.data.result));
    r = await call('GET', '/api/me', null, expiringToken);
    check('expired premium no longer premium', r.data.is_premium === false);

    // Daily report generation + storage + log
    r = await call('POST', '/api/admin/automation/run', { job: 'daily_report' }, null, adminH);
    check('daily report generated with stats', r.data.ok === true && r.data.result.stats.total_users >= 10, JSON.stringify(r.data));
    r = await call('GET', '/api/admin/automation', null, null, adminH);
    check('daily report stored for admin panel', r.data.daily_reports.length >= 1 && r.data.daily_reports[0].body.includes('daily report'));
    check('automation log records runs', r.data.log.some((l) => l.action === 'run_completed'));
    // Toggle + banned words editor
    r = await call('POST', '/api/admin/automation/toggle', { job: 'engagement', enabled: false }, null, adminH);
    check('automation toggle off', r.data.enabled === false);
    r = await call('POST', '/api/admin/automation/toggle', { job: 'engagement', enabled: true }, null, adminH);
    check('automation toggle on', r.data.enabled === true);
    r = await call('POST', '/api/admin/automation/banned-words', { words: ['bkash', 'টাকা পাঠান', 'পরীক্ষা শব্দ'] }, null, adminH);
    check('banned words editor saves', r.data.banned_words.includes('পরীক্ষা শব্দ'));
    directDb.close();

    // Admin: auth, profiles, reports, stats, ban
    r = await call('GET', '/api/admin/profiles', null, null, { 'x-admin-password': 'wrong' });
    check('admin rejects wrong password', r.status === 401);
    r = await call('GET', '/api/admin/profiles', null, null, { 'x-admin-password': 'test-admin-pass' });
    check('admin lists profiles', r.status === 200 && r.data.profiles.length >= 9, 'count ' + (r.data.profiles || []).length);
    r = await call('GET', '/api/admin/reports', null, null, { 'x-admin-password': 'test-admin-pass' });
    check('admin sees report', r.data.reports.length === 1);
    r = await call('GET', '/api/admin/stats', null, null, { 'x-admin-password': 'test-admin-pass' });
    check('admin stats with funnel', r.status === 200 && r.data.users >= 10 && r.data.funnel.profile_completed >= 2 && r.data.funnel.first_match >= 1, JSON.stringify(r.data));
    r = await call('POST', '/api/admin/notify-daily', {}, null, { 'x-admin-password': 'test-admin-pass' });
    check('daily notify hook dry run', r.data.dry_run === true);
    r = await call('POST', '/api/admin/setup-bot', {}, null, { 'x-admin-password': 'test-admin-pass' });
    check('setup-bot without BOT_TOKEN returns 400 Bangla error', r.status === 400
      && typeof r.data.error === 'string' && r.data.error.includes('BOT_TOKEN set করা নেই'), JSON.stringify(r.data));
    r = await call('POST', '/api/admin/setup-bot-photo', {}, null, { 'x-admin-password': 'test-admin-pass' });
    check('setup-bot-photo without BOT_TOKEN returns 400 Bangla error', r.status === 400
      && r.data.ok === false
      && typeof r.data.error === 'string' && r.data.error.includes('BOT_TOKEN set করা নেই'), JSON.stringify(r.data));
    r = await call('POST', '/api/admin/ban', { user_id: inviterId }, null, { 'x-admin-password': 'test-admin-pass' });
    check('admin ban works', r.data.banned === true);
    r = await call('GET', '/api/me', null, inviterToken);
    check('banned user session killed', r.status === 401);

  } finally {
    server.kill();
    try { fs.unlinkSync(tmpDb); } catch {}
  }
  await starsPaymentTests();
  await netlifyFunctionTests();
  console.log(`\nResult: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
