// Prometheus metrics exposed at GET /metrics.
//
// Metricbeat's "prometheus" module scrapes this endpoint every 10s (see k8s/elk/metricbeat.yaml)
// and stores each sample in Elasticsearch, e.g. prometheus.http_requests_total.rate.
const client = require('prom-client');
const { SERVICE_NAME } = require('./logger');

const register = client.register;

// Every metric gets a service="<name>" label. That makes filtering in Kibana easy.
register.setDefaultLabels({ service: SERVICE_NAME });

// Node.js runtime metrics: CPU, heap, event loop lag, GC, ...
client.collectDefaultMetrics({ register });

const httpRequestsTotal = new client.Counter({
  name: 'http_requests_total',
  help: 'Total HTTP requests handled',
  labelNames: ['method', 'route', 'status_code'],
});

const httpRequestDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request latency in seconds',
  labelNames: ['method', 'route', 'status_code'],
  buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
});

const downstreamDuration = new client.Histogram({
  name: 'downstream_request_duration_seconds',
  help: 'Latency of calls this service makes to other services',
  labelNames: ['target', 'status_code'],
  buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
});

// Express middleware that records the request count and latency.
function metricsMiddleware(req, res, next) {
  const end = httpRequestDuration.startTimer();
  res.on('finish', () => {
    // Use the route *pattern* (/orders/:id), not the raw URL, to keep label cardinality low.
    const route = req.route ? `${req.baseUrl || ''}${req.route.path}` : 'unmatched';
    const labels = { method: req.method, route, status_code: String(res.statusCode) };
    end(labels);
    httpRequestsTotal.inc(labels);
  });
  next();
}

module.exports = { client, register, metricsMiddleware, downstreamDuration };
