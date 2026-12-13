'use strict';
const crypto = require('crypto');
const { app } = require('../lib/adapter');
function isScheduledInvocation(event) {
  if (!event || !event.body) return false;
  try {
    const body = JSON.parse(event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body);
    return typeof body.next_run === 'string' && !isNaN(Date.parse(body.next_run));
  } catch { return false; }
}
function hasCronSecret(event) {
  const secret = process.env.CRON_SECRET || process.env.WEBHOOK_SECRET || '';
  if (!secret) return false;
  const headers = {};
  for (const [key, value] of Object.entries((event && event.headers) || {})) headers[key.toLowerCase()] = value;
  const presented = headers.authorization === 'Bearer ' + secret ? secret : (headers['x-cron-secret'] || '');
  if (!presented || presented.length !== secret.length) return false;
  return crypto.timingSafeEqual(Buffer.from(presented), Buffer.from(secret));
}
exports.handler = async (event) => {
  if (!isScheduledInvocation(event) && !hasCronSecret(event)) {
    return { statusCode: 401, headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify({ error: 'unauthorized' }) };
  }
  await app.initDb();
  const results = await app.runCronJobs('daily');
  return { statusCode: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify({ ok: true, mode: 'daily', ran: results.map((r) => ({ job: r.job, ok: !!r.ok, skipped: r.skipped || null })) }) };
};
exports.isScheduledInvocation = isScheduledInvocation;
exports.hasCronSecret = hasCronSecret;
