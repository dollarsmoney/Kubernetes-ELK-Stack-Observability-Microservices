// inventory-service: owns product stock.
//   GET  /products       list products and stock
//   GET  /products/:id   one product
//   POST /reserve        { productId, quantity }, takes stock out (called by orders-service)
//
// It misbehaves on purpose so there's something to find in Kibana:
//   ERROR_RATE (default 5%) of reservations fail with a simulated DB timeout -> 500, logged as error
//   SLOW_RATE  (default 5%) of reservations take 0.8-1.5s                     -> warn log + latency spike
//   stock runs out                                                            -> 409, logged as warn
const { createApp, start, logger, HttpError } = require('../shared/app');
const { client } = require('../shared/metrics');

const ERROR_RATE = Number(process.env.ERROR_RATE ?? 0.05);
const SLOW_RATE = Number(process.env.SLOW_RATE ?? 0.05);

const products = new Map(
  [
    { id: 'p1', name: 'Mechanical Keyboard', price: 89.99, stock: 40 },
    { id: 'p2', name: 'Wireless Mouse', price: 29.99, stock: 60 },
    { id: 'p3', name: 'USB-C Hub', price: 45.5, stock: 25 },
    { id: 'p4', name: '27" Monitor', price: 249.0, stock: 10 },
    { id: 'p5', name: 'HD Webcam', price: 59.99, stock: 15 },
  ].map((p) => [p.id, p]),
);

// Business metrics
new client.Gauge({
  name: 'inventory_stock_level',
  help: 'Units in stock per product',
  labelNames: ['product_id'],
  collect() {
    for (const p of products.values()) this.set({ product_id: p.id }, p.stock);
  },
});
const reservations = new client.Counter({
  name: 'inventory_reservations_total',
  help: 'Stock reservation attempts by result',
  labelNames: ['result'], // success | out_of_stock | not_found | error
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const app = createApp();

app.get('/products', (req, res) => res.json([...products.values()]));

app.get('/products/:id', (req, res) => {
  const product = products.get(req.params.id);
  if (!product) throw new HttpError(404, `product ${req.params.id} not found`);
  res.json(product);
});

app.post('/reserve', async (req, res) => {
  const { productId } = req.body ?? {};
  const quantity = Number(req.body?.quantity ?? 1);
  if (!productId || !Number.isInteger(quantity) || quantity < 1) {
    throw new HttpError(400, 'productId and a positive integer quantity are required');
  }

  // Simulate database latency
  if (Math.random() < SLOW_RATE) {
    const delayMs = 800 + Math.floor(Math.random() * 700);
    req.log.warn({ productId, delayMs }, 'slow inventory lookup');
    await sleep(delayMs);
  } else {
    await sleep(10 + Math.floor(Math.random() * 90));
  }

  // Simulate a flaky dependency
  if (Math.random() < ERROR_RATE) {
    reservations.inc({ result: 'error' });
    throw new Error('inventory database timeout (simulated)');
  }

  const product = products.get(productId);
  if (!product) {
    reservations.inc({ result: 'not_found' });
    req.log.warn({ productId }, 'reservation for unknown product');
    throw new HttpError(404, `product ${productId} not found`);
  }
  if (product.stock < quantity) {
    reservations.inc({ result: 'out_of_stock' });
    req.log.warn({ productId, quantity, available: product.stock }, 'insufficient stock');
    throw new HttpError(409, `only ${product.stock} x ${product.name} left`);
  }

  product.stock -= quantity;
  reservations.inc({ result: 'success' });
  req.log.info({ productId, quantity, remaining: product.stock }, 'stock reserved');
  res.json({ productId, quantity, unitPrice: product.price, remaining: product.stock });
});

// A "warehouse" process that restocks low items every 30s. It logs without a request,
// so these lines have no reqId.
setInterval(() => {
  for (const p of products.values()) {
    if (p.stock < 10) {
      const added = 20 + Math.floor(Math.random() * 30);
      p.stock += added;
      logger.info({ productId: p.id, added, stock: p.stock }, `restocked ${p.name}`);
    }
  }
}, 30_000).unref();

start(app, 3002);
