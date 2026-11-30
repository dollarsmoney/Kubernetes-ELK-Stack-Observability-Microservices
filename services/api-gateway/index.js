// api-gateway: the public entry point. It routes /api/* to the internal services.
//   GET  /api/products  -> inventory-service GET /products
//   GET  /api/orders    -> orders-service    GET /orders
//   POST /api/orders    -> orders-service    POST /orders (userId comes from the x-user-id header)
const { createApp, start, HttpError } = require('../shared/app');
const { callService } = require('../shared/http-client');

const ORDERS_URL = process.env.ORDERS_URL || 'http://localhost:3001';
const INVENTORY_URL = process.env.INVENTORY_URL || 'http://localhost:3002';

// Pass the downstream response through. A 5xx becomes a real error so it gets logged with context.
function relay(res, r) {
  if (r.status >= 500) throw new HttpError(r.status, `upstream error: ${r.data.error || 'unknown'}`);
  res.status(r.status).json(r.data);
}

const app = createApp();

app.get('/', (req, res) =>
  res.json({ service: 'api-gateway', routes: ['GET /api/products', 'GET /api/orders', 'POST /api/orders'] }),
);

app.get('/api/products', async (req, res) => {
  const r = await callService(req, `${INVENTORY_URL}/products`);
  relay(res, r);
});

app.get('/api/orders', async (req, res) => {
  const r = await callService(req, `${ORDERS_URL}/orders`);
  relay(res, r);
});

app.post('/api/orders', async (req, res) => {
  const userId = req.get('x-user-id') || 'anonymous';
  if (!req.body?.productId) throw new HttpError(400, 'productId is required');
  const r = await callService(req, `${ORDERS_URL}/orders`, {
    method: 'POST',
    body: { ...req.body, userId },
    timeoutMs: 3000,
  });
  relay(res, r);
});

start(app, 3000);
