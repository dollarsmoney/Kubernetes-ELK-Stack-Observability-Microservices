// traffic-generator: sends a steady mix of realistic and bad requests to the gateway,
// so logs and metrics keep flowing without you running curl in a loop.
//   ~60% create order, ~25% list products, ~10% list orders,
//   ~3% unknown product (404), ~2% missing productId (400)
const { logger } = require('../shared/logger');

const TARGET = process.env.TARGET_URL || 'http://localhost:3000';
const INTERVAL_MS = Number(process.env.INTERVAL_MS || 500);
const USERS = ['alice', 'bob', 'carol', 'dave', 'erin'];
const PRODUCTS = ['p1', 'p2', 'p3', 'p4', 'p5'];
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

const stats = { sent: 0, byStatus: {} };

async function send(method, path, body) {
  try {
    const resp = await fetch(`${TARGET}${path}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-user-id': pick(USERS) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(5000),
    });
    await resp.arrayBuffer();
    stats.byStatus[resp.status] = (stats.byStatus[resp.status] || 0) + 1;
  } catch (err) {
    stats.byStatus.network_error = (stats.byStatus.network_error || 0) + 1;
    logger.warn({ err: { message: err.message }, path }, 'request to gateway failed');
  }
  stats.sent += 1;
}

function tick() {
  const r = Math.random();
  if (r < 0.6) return send('POST', '/api/orders', { productId: pick(PRODUCTS), quantity: 1 + Math.floor(Math.random() * 4) });
  if (r < 0.85) return send('GET', '/api/products');
  if (r < 0.95) return send('GET', '/api/orders');
  if (r < 0.98) return send('POST', '/api/orders', { productId: 'p999', quantity: 1 });
  return send('POST', '/api/orders', { quantity: 1 });
}

setInterval(tick, INTERVAL_MS);
setInterval(() => logger.info({ stats }, `traffic summary: ${stats.sent} requests sent`), 15_000);
logger.info({ target: TARGET, intervalMs: INTERVAL_MS }, 'traffic generator started');

process.on('SIGTERM', () => process.exit(0));
