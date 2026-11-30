// Structured JSON logger shared by every service.
//
// Every line pino writes to stdout is ONE JSON object, e.g.
//   {"level":30,"time":"2026-11-30T17:00:00.000Z","service":"orders-service","reqId":"…","msg":"order created",...}
//
// In Kubernetes, the container runtime writes stdout to /var/log/containers/<pod>_<ns>_<container>-<id>.log.
// Filebeat tails those files and ships each line to Logstash, which parses this JSON.
// So: never console.log() in these services. Always log through this logger.
const pino = require('pino');
const os = require('node:os');

const SERVICE_NAME = process.env.SERVICE_NAME || 'unknown-service';

const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  // "base" fields are added to every single log line.
  base: { service: SERVICE_NAME, hostname: os.hostname(), pid: process.pid },
  // ISO timestamps are easier for Logstash's date filter than epoch millis.
  timestamp: pino.stdTimeFunctions.isoTime,
  // Note: pino keeps numeric levels (30 = info, 40 = warn, 50 = error).
  // Logstash maps them to words. That's deliberate so you can see the parsing step.
});

module.exports = { logger, SERVICE_NAME };
