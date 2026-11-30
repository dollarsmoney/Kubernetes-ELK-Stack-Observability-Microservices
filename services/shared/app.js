// Express app bootstrap shared by every HTTP service.
//
//   createApp()   -> app with /healthz, /metrics, request logging and metrics middleware
//   start(app)    -> adds 404 and error handlers, listens, and shuts down cleanly on SIGTERM
const express = require('express');
const pinoHttp = require('pino-http');
const { randomUUID } = require('node:crypto');
const { logger, SERVICE_NAME } = require('./logger');
const { register, metricsMiddleware } = require('./metrics');
const { HttpError } = require('./errors');

function createApp() {
  const app = express();
  app.disable('x-powered-by');

  // These are registered BEFORE the request logger, so probes and scrapes
  // don't flood the logs with a line every few seconds.
  app.get('/healthz', (req, res) => res.json({ status: 'ok', service: SERVICE_NAME }));
  app.get('/metrics', async (req, res) => {
    res.set('Content-Type', register.contentType);
    res.end(await register.metrics());
  });

  // pino-http writes one "request completed" log line per request and adds req.log,
  // a child logger that stamps every line with the request ID.
  app.use(
    pinoHttp({
      logger,
      // Reuse the caller's x-request-id (or create one) and echo it back.
      genReqId(req, res) {
        const id = req.headers['x-request-id'] || randomUUID();
        res.setHeader('x-request-id', id);
        return id;
      },
      quietReqLogger: true, // req.log lines carry just { reqId } instead of the whole request
      customAttributeKeys: { reqId: 'reqId' },
      customLogLevel(req, res, err) {
        if (err || res.statusCode >= 500) return 'error';
        if (res.statusCode >= 400) return 'warn';
        return 'info';
      },
      customSuccessMessage: (req, res, ms) => `${req.method} ${req.originalUrl} -> ${res.statusCode} (${Math.round(ms)}ms)`,
      customErrorMessage: (req, res, err) => `${req.method} ${req.originalUrl} -> ${res.statusCode} failed: ${err.message}`,
      serializers: {
        req: (r) => ({ id: r.id, method: r.method, url: r.url, userAgent: r.headers['user-agent'] }),
        res: (r) => ({ statusCode: r.statusCode }),
      },
    }),
  );
  app.use(metricsMiddleware);
  app.use(express.json());
  return app;
}

function start(app, defaultPort) {
  app.use((req, res, next) => next(new HttpError(404, `route ${req.method} ${req.path} not found`)));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status || err.statusCode || 500;
    // Setting res.err makes pino-http include the error (with stack) in its "request completed" line.
    if (status >= 500) res.err = err;
    res.status(status).json({
      error: status >= 500 && !(err instanceof HttpError) ? 'internal server error' : err.message,
      requestId: req.id,
    });
  });

  const port = Number(process.env.PORT || defaultPort);
  const server = app.listen(port, () => logger.info({ port }, `${SERVICE_NAME} listening on :${port}`));

  const shutdown = (signal) => {
    logger.info({ signal }, 'shutting down');
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  process.on('unhandledRejection', (err) => logger.error({ err }, 'unhandled promise rejection'));
  return server;
}

module.exports = { createApp, start, logger, HttpError };
