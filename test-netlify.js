'use strict';
/*
  Netlify Functions simulation test. Run by test.js as a child process
  with NODE_ENV=test, a temp DB_PATH and CRON_SECRET set, so requiring
  the function entries does not disturb the main integration server.
  Events mimic what Netlify delivers after the /* rewrite in
  netlify.toml: event.path carries the /.netlify/functions/api prefix.
*/
let passed = 0, failed = 0;
function check(name, cond, extra = '') {
  if (cond) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.log(`  FAIL ${name} ${extra}`); }
}

(async () => {
  console.log('Netlify function simulation test');
  const api = require('./netlify/functions/api');
  const daily = require('./netlify/functions/daily');
  const { normalizePath } = require('./netlify/lib/adapter');

  check('normalizePath strips function prefix', normalizePath('/.netlify/functions/api/health') === '/health');
  check('normalizePath keeps /api routes intact',
    normalizePath('/.netlify/functions/api/api/cron/hourly') === '/api/cron/hourly');
  check('normalizePath root', normalizePath('/.netlify/functions/api') === '/'
    && normalizePath('/.netlify/functions/api/') === '/');

  const event = (method, path, body, headers = {}) => ({
    httpMethod: method,
    path,
    headers,
    queryStringParameters: null,
    body: body ? JSON.stringify(body) : null,
    isBase64Encoded: false,
  });

  // /health through the rewrite prefix
  let r = await api.handler(event('GET', '/.netlify/functions/api/health'));
  let data = JSON.parse(r.body);
  check('netlify /health 200 serverless', r.statusCode === 200 && data.ok === true && data.serverless === true, r.body);
  check('netlify /health uses local db in test', data.database === 'sqlite', r.body);

  // Home page served by the function (included_files public/**)
  r = await api.handler(event('GET', '/.netlify/functions/api/'));
  check('netlify / serves onboarding HTML', r.statusCode === 200 && r.body.includes('view-onboard'),
    'status ' + r.statusCode);

  // Binary asset comes back base64-encoded
  r = await api.handler(event('GET', '/.netlify/functions/api/assets/hero-couple.webp'));
  check('netlify asset is base64 binary', r.statusCode === 200 && r.isBase64Encoded === true
    && Buffer.from(r.body, 'base64').length > 1000, 'status ' + r.statusCode);

  // JSON POST body conversion (register flow)
  r = await api.handler(event('POST', '/.netlify/functions/api/api/auth/register',
    { username: 'netlify_m', password: 'secret1' }, { 'content-type': 'application/json' }));
  data = JSON.parse(r.body);
  check('netlify POST register works', r.statusCode === 201 && !!data.token, r.body);

  // Cron secret enforcement on the HTTP endpoints
  r = await api.handler(event('GET', '/.netlify/functions/api/api/cron/hourly'));
  check('netlify cron hourly rejects missing secret', r.statusCode === 401, 'status ' + r.statusCode);
  r = await api.handler(event('GET', '/.netlify/functions/api/api/cron/hourly', null,
    { authorization: 'Bearer wrong-secret' }));
  check('netlify cron hourly rejects wrong secret', r.statusCode === 401, 'status ' + r.statusCode);
  r = await api.handler(event('GET', '/.netlify/functions/api/api/cron/hourly', null,
    { authorization: 'Bearer test-cron-secret' }));
  data = JSON.parse(r.body);
  check('netlify cron hourly accepts secret', r.statusCode === 200 && data.ok === true && data.mode === 'hourly', r.body);

  // Scheduled daily function: next_run body is the platform invocation
  // context (scheduled functions have no public URL), secret bypassed.
  const nextRun = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
  r = await daily.handler(event('POST', '/.netlify/functions/daily', { next_run: nextRun }));
  data = JSON.parse(r.body);
  check('netlify scheduled daily runs without secret', r.statusCode === 200 && data.ok === true && data.mode === 'daily', r.body);

  // Non-scheduled call to daily still needs the secret.
  r = await daily.handler(event('POST', '/.netlify/functions/daily', { hello: 'world' }));
  check('netlify daily rejects non-scheduled call without secret', r.statusCode === 401, 'status ' + r.statusCode);
  r = await daily.handler(event('POST', '/.netlify/functions/daily', null,
    { 'x-cron-secret': 'test-cron-secret' }));
  data = JSON.parse(r.body);
  check('netlify daily accepts cron secret header', r.statusCode === 200 && data.mode === 'daily', r.body);

  console.log(`Netlify simulation: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((err) => { console.error(err); process.exit(1); });
