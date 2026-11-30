// Calls another service and forwards the x-request-id header.
//
// Forwarding the ID is what lets you follow ONE user request through api-gateway,
// orders-service and inventory-service in Kibana: filter on http.request.id.
const { downstreamDuration } = require('./metrics');
const { HttpError } = require('./errors');

async function callService(req, url, { method = 'GET', body, timeoutMs = 2000 } = {}) {
  const target = new URL(url).host;
  const stopTimer = downstreamDuration.startTimer({ target });
  const started = performance.now();
  const downstream = { target, method, url };

  try {
    const resp = await fetch(url, {
      method,
      headers: { 'content-type': 'application/json', 'x-request-id': req.id },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = await resp.json().catch(() => ({}));
    const durationMs = Math.round(performance.now() - started);
    stopTimer({ status_code: String(resp.status) });
    req.log.info(
      { downstream: { ...downstream, statusCode: resp.status, durationMs } },
      `called ${target} -> ${resp.status} in ${durationMs}ms`,
    );
    return { status: resp.status, data };
  } catch (err) {
    const durationMs = Math.round(performance.now() - started);
    stopTimer({ status_code: 'error' });
    req.log.error(
      { err, downstream: { ...downstream, statusCode: 0, durationMs } },
      `call to ${target} failed: ${err.message}`,
    );
    throw new HttpError(502, `${target} is unavailable`);
  }
}

module.exports = { callService };
