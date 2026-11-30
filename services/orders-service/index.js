// orders-service: creates orders. It reserves stock in inventory-service first.
//   POST /orders      { productId, quantity, userId }
//   GET  /orders      latest orders
//   GET  /orders/:id  one order
const { randomUUID } = require('node:crypto');
const { createApp, start, HttpError } = require('../shared/app');
const { client } = require('../shared/metrics');
const { callService } = require('../shared/http-client');

const INVENTORY_URL = process.env.INVENTORY_URL || 'http://localhost:3002';

const ordersCreated = new client.Counter({ name: 'orders_created_total', help: 'Orders successfully created' });
const ordersFailed = new client.Counter({
  name: 'orders_failed_total',
  help: 'Orders that could not be created',
  labelNames: ['reason'], // out_of_stock | unknown_product | inventory_error
});
const orderValue = new client.Histogram({
  name: 'order_value_dollars',
  help: 'Order totals in USD',
  buckets: [25, 50, 100, 250, 500, 1000],
});

const orders = []; // in-memory "database", newest first

const app = createApp();

app.post('/orders', async (req, res) => {
  const { productId, userId = 'anonymous' } = req.body ?? {};
  const quantity = Number(req.body?.quantity ?? 1);
  if (!productId) throw new HttpError(400, 'productId is required');

  const inv = await callService(req, `${INVENTORY_URL}/reserve`, {
    method: 'POST',
    body: { productId, quantity },
  });

  if (inv.status === 404 || inv.status === 409) {
    const reason = inv.status === 409 ? 'out_of_stock' : 'unknown_product';
    ordersFailed.inc({ reason });
    req.log.warn({ productId, quantity, userId, reason }, `order rejected: ${reason}`);
    return res.status(inv.status).json({ error: inv.data.error, requestId: req.id });
  }
  if (inv.status >= 400) {
    ordersFailed.inc({ reason: 'inventory_error' });
    throw new HttpError(502, `inventory-service returned ${inv.status}`);
  }

  const order = {
    id: randomUUID(),
    productId,
    quantity,
    userId,
    total: Number((inv.data.unitPrice * quantity).toFixed(2)),
    status: 'confirmed',
    createdAt: new Date().toISOString(),
  };
  orders.unshift(order);
  orders.length = Math.min(orders.length, 200);

  ordersCreated.inc();
  orderValue.observe(order.total);
  req.log.info({ orderId: order.id, productId, quantity, userId, total: order.total }, 'order created');
  res.status(201).json(order);
});

app.get('/orders', (req, res) => res.json(orders.slice(0, 50)));

app.get('/orders/:id', (req, res) => {
  const order = orders.find((o) => o.id === req.params.id);
  if (!order) throw new HttpError(404, `order ${req.params.id} not found`);
  res.json(order);
});

start(app, 3001);
