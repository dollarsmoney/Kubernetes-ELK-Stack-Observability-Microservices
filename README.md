# Kubernetes ELK Stack Observability: Microservices Logging & Monitoring

**End-to-end observability for a Node.js microservice system on Kubernetes.** Three services write structured JSON logs
and Prometheus metrics. They run as containers deployed with Helm, and the full **ELK stack** (Elasticsearch, Logstash, Kibana,
plus Filebeat and Metricbeat) collects, parses, stores and visualizes everything. ELK runs on the **ECK operator**.

![Kubernetes](https://img.shields.io/badge/Kubernetes-326CE5?logo=kubernetes&logoColor=white)
![Helm](https://img.shields.io/badge/Helm-0F1689?logo=helm&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-2496ED?logo=docker&logoColor=white)
![Elasticsearch](https://img.shields.io/badge/Elasticsearch_9.5-005571?logo=elasticsearch&logoColor=white)
![Logstash](https://img.shields.io/badge/Logstash-005571?logo=logstash&logoColor=white)
![Kibana](https://img.shields.io/badge/Kibana-005571?logo=kibana&logoColor=white)
![Beats](https://img.shields.io/badge/Filebeat_%26_Metricbeat-005571?logo=elastic&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-339933?logo=nodedotjs&logoColor=white)
![Prometheus](https://img.shields.io/badge/Prometheus_metrics-E6522C?logo=prometheus&logoColor=white)

![Kibana Discover showing live logs from the microservices](docs/screenshots/01-discover-logs.png)
<sub>Kibana Discover on the live cluster: 9,814 parsed log events from the services in 15 minutes.</sub>

## What this project demonstrates

- **Structured logging done right:** every service logs JSON with [pino](https://getpino.io). A request ID is created at the gateway and forwarded on every hop, so **one user request can be traced across all 3 services** in Kibana.
- **Log pipeline (Filebeat → Logstash → Elasticsearch):** Filebeat autodiscovers pods and adds Kubernetes metadata. Logstash parses the JSON, maps log levels, sets event time and normalizes fields to ECS. An index template controls the mappings.
- **Metrics pipeline (Prometheus → Metricbeat → Elasticsearch):** services expose `/metrics` with request rate, latency histograms and business counters. Metricbeat scrapes them through label-based autodiscovery and also collects pod and node CPU and memory from the kubelet.
- **Kubernetes operators:** Elasticsearch, Kibana, Logstash and the Beats are declared as ECK custom resources. The operator handles TLS, credentials, StatefulSets and service wiring.
- **Helm packaging:** one chart deploys every service from a list in `values.yaml`, with probes, resource limits and hardened containers (non-root, read-only root filesystem, all Linux capabilities dropped).
- **Built-in failure injection:** the inventory service fails 5% of requests and runs slow another 5% on purpose, so there are real errors and latency spikes to investigate.
- **Real debugging:** RBAC, ECK user permissions (HTTP 403), Beats permissions, Kibana memory pressure and more were all hit and fixed. See [Troubleshooting](#7-troubleshooting-all-of-these-happened-while-building-this-lab).

## Architecture

```mermaid
flowchart LR
  subgraph shop["namespace: shop (Helm chart)"]
    TG[traffic-generator] --> GW[api-gateway]
    GW --> OR[orders-service]
    OR --> INV[inventory-service]
  end
  subgraph obs["namespace: observability (ECK operator)"]
    FB[Filebeat<br/>DaemonSet] -->|beats :5044| LS[Logstash<br/>parse + enrich]
    LS --> ES[(Elasticsearch)]
    MB[Metricbeat<br/>DaemonSet] --> ES
    ES --> KB[Kibana]
  end
  shop -. "stdout JSON logs<br/>/var/log/containers" .-> FB
  shop -. "GET /metrics<br/>(Prometheus)" .-> MB
  KUBELET[kubelet] -. "pod/node CPU & memory" .-> MB
```

## Screenshots (running on minikube)

| | |
|---|---|
| ![Discover](docs/screenshots/01-discover-logs.png) | ![Lens log volume](docs/screenshots/02-lens-log-volume.png) |
| **Discover:** live, parsed log events with Kubernetes metadata | **Lens:** log volume over time from `@timestamp` |
| ![Lens stacked](docs/screenshots/03-lens-log-volume-stacked.png) | ![Kibana home](docs/screenshots/04-kibana-home.png) |
| **Lens:** log volume plus the traffic generator's running count of HTTP 200s | **Kibana 9.5** served from the cluster via `kubectl port-forward` |

## Quick start

```bash
make all       # minikube → ECK operator → ELK → build images → helm install → Kibana data views
make kibana    # http://localhost:5601  (user: elastic, password: make password)
```

**Tech stack:** Kubernetes 1.37 (minikube) · Helm 4 · ECK 3.5 · Elasticsearch / Logstash / Kibana / Filebeat / Metricbeat 9.5 · Node.js 24 · Express 5 · pino · prom-client · Docker

---

The rest of this README is a hands-on walkthrough: every hop a log line and a metric take, from `logger.info()` to a chart in Kibana.

---

## 1. The big picture

```
 namespace: shop                                         namespace: observability
 ───────────────                                         ────────────────────────
 traffic-generator                                       
       │ HTTP (≈2 req/s)                                 
       ▼                                                 
 api-gateway ──► orders-service ──► inventory-service    
   │      (x-request-id forwarded on every hop)          
   │                                                     
   ├─ stdout: pino JSON ──► /var/log/containers/*.log ──► Filebeat ──► Logstash ──► Elasticsearch ──► Kibana
   │                                                    (DaemonSet)   (parse,      logstash-shop-*    (Discover,
   │                                                                   enrich)                         Lens,
   └─ GET :8080/metrics (prom-client) ◄──── scrape ──── Metricbeat ───────────────► Elasticsearch      Dashboards)
                                                       (DaemonSet)                  metricbeat-*
                                     kubelet :10250 ◄─┘ (pod/node CPU & memory)
```

| Piece | What it is | Where it's defined |
|---|---|---|
| **api-gateway** `:3000` | Public entry point, routes `/api/*` | [services/api-gateway/index.js](services/api-gateway/index.js) |
| **orders-service** `:3001` | Creates orders, calls inventory to reserve stock | [services/orders-service/index.js](services/orders-service/index.js) |
| **inventory-service** `:3002` | Owns stock. Fails 5% and runs slow 5% **on purpose** | [services/inventory-service/index.js](services/inventory-service/index.js) |
| **traffic-generator** | Sends a steady mix of good and bad requests | [services/traffic-generator/index.js](services/traffic-generator/index.js) |
| **ECK operator** | Turns `kind: Elasticsearch` (and Kibana, Logstash, Beat) YAML into real pods, Secrets and TLS | installed by `make operator` (Helm) |
| **Elasticsearch** | Stores and indexes documents | [k8s/elk/10-elasticsearch.yaml](k8s/elk/10-elasticsearch.yaml) |
| **Kibana** | The UI | [k8s/elk/20-kibana.yaml](k8s/elk/20-kibana.yaml) |
| **Logstash** | Parses raw log lines into clean fields | [k8s/elk/30-logstash.yaml](k8s/elk/30-logstash.yaml) |
| **Filebeat** | Tails container log files on the node | [k8s/elk/40-filebeat.yaml](k8s/elk/40-filebeat.yaml) |
| **Metricbeat** | Scrapes `/metrics` and the kubelet | [k8s/elk/50-metricbeat.yaml](k8s/elk/50-metricbeat.yaml) |

---

## 2. Run it

**Prerequisites:** Docker Desktop (≥ 7 GB RAM in *Settings → Resources*), minikube, kubectl, helm, and Node ≥ 20 if you want to run the services locally.

```bash
make all          # everything below, in order (~10-15 min the first time, mostly image pulls)
```
or step by step, so you see each layer appear:

```bash
make cluster      # 1. minikube start (4 CPU, 7 GB)
make operator     # 2. helm install the ECK operator
make elk          # 3. Elasticsearch + Kibana -> index template -> Logstash + Filebeat + Metricbeat
make build        # 4. docker build the 4 images and load them into minikube
make app          # 5. helm install the shop chart
make setup        # 6. create Kibana data views
make kibana       # open http://localhost:5601   user: elastic   password: printed (or `make password`)
```

Other useful targets: `make status`, `make es-indices`, `make logs` (Logstash), `make restart-app` (after code changes), `make down`, `make destroy`.

Talk to the app yourself:
```bash
kubectl -n shop port-forward svc/api-gateway 3000:3000
curl -s localhost:3000/api/products
curl -si -X POST localhost:3000/api/orders \
  -H 'content-type: application/json' -H 'x-user-id: me' -H 'x-request-id: my-first-order' \
  -d '{"productId":"p1","quantity":1}'
# then search  http.request.id : "my-first-order"  in Kibana Discover
```

Run the services without Kubernetes (pretty logs):
```bash
cd services && npm install
npm run inventory | npx pino-pretty   # in 3 terminals: inventory, orders, gateway
npm run traffic                       # optional
```

---

## 3. How a log line travels, hop by hop

### Hop 1: the app writes JSON to stdout
[services/shared/logger.js](services/shared/logger.js) creates a pino logger, and [services/shared/app.js](services/shared/app.js) adds `pino-http`, which logs one line per request.
```json
{"level":50,"time":"2026-11-30T17:19:27.872Z","service":"inventory-service","reqId":"5abb…",
 "req":{"method":"POST","url":"/reserve"},"res":{"statusCode":500},"responseTime":77,
 "err":{"type":"Error","message":"inventory database timeout (simulated)","stack":"…"},
 "msg":"POST /reserve -> 500 failed: inventory database timeout (simulated)"}
```
Key ideas:
* **Structured, not text.** Every field is a key, so nothing needs regex parsing later.
* **Request ID propagation.** The gateway creates `x-request-id` (or reuses yours). [http-client.js](services/shared/http-client.js) forwards it, and every service logs it as `reqId`. That's how you follow one click across 3 services.
* **Never write to a file.** In containers you log to stdout and the platform collects it.

### Hop 2: the container runtime writes a file on the node
Kubernetes (containerd in minikube) saves each container's stdout to
`/var/log/pods/<ns>_<pod>_<uid>/<container>/0.log` and symlinks it as `/var/log/containers/<pod>_<ns>_<container>-<id>.log`.
Each line is wrapped in the runtime's own format: `2026-11-30T17:19:27.872Z stdout F {"level":50,…}`.

### Hop 3: Filebeat picks it up ([40-filebeat.yaml](k8s/elk/40-filebeat.yaml))
* Runs as a **DaemonSet**, one per node, with the node's `/var/log` mounted.
* **Autodiscover** watches the Kubernetes API. When a pod appears in namespace `shop`, it starts a `filestream` input for that container's file.
* The `container` parser strips the runtime wrapper, so `message` = the app's original JSON string.
* It adds `kubernetes.*` metadata: pod name, namespace, labels, node, deployment.
* `output.logstash` sends the line to Logstash's Service on port 5044 (the "beats" protocol).

> Filebeat **doesn't** parse the JSON here. We leave that to Logstash so you can see that step.
> (In production you'd often decode JSON in Filebeat and skip Logstash entirely.)

### Hop 4: Logstash transforms it ([30-logstash.yaml](k8s/elk/30-logstash.yaml))
A pipeline is always `input → filter → output`:
1. `json` parses `message` into an `app.*` object.
2. Conditionals map pino's numeric `level` (30/40/50) to `log.level` (info/warn/error).
3. `date` sets `@timestamp` to the **app's** time, not the shipping time.
4. `mutate.copy` promotes fields to ECS-style names: `service.name`, `http.request.id`, `http.response.status_code`, `http.response.time_ms`, `error.message`, and so on.
5. `elasticsearch` output writes to the daily index `logstash-shop-YYYY.MM.dd`.

### Hop 5: Elasticsearch stores and indexes it
* [scripts/es-setup.sh](scripts/es-setup.sh) creates an **index template** before any data arrives. Every new `logstash-shop-*` index gets 1 shard, 0 replicas and explicit field types: `keyword` for exact filters and aggregations, `float` for latency, `text` for full-text search.
* Each daily index is made of shards. Documents are searchable about 1s after indexing.
* `make es-indices` shows the indices and document counts growing.

### Hop 6: Kibana queries it
Kibana is only a UI. Every chart and search becomes an Elasticsearch query against a **data view** (`logstash-shop-*`), which [kibana-setup.sh](scripts/kibana-setup.sh) creates.

---

## 4. How a metric travels

1. **App:** [services/shared/metrics.js](services/shared/metrics.js) uses `prom-client` to keep counters and histograms in memory: `http_requests_total`, `http_request_duration_seconds`, `orders_created_total`, `inventory_stock_level`, plus Node runtime metrics. `GET /metrics` prints them in Prometheus text format.
2. **Pull, not push:** the app never sends metrics anywhere. **Metricbeat** ([50-metricbeat.yaml](k8s/elk/50-metricbeat.yaml)) finds pods labelled `metrics-scrape: "true"` (set in the [Helm deployment template](helm/shop/templates/deployment.yaml)) and scrapes `<podIP>:8080/metrics` every 10s.
3. `use_types` / `rate_counters` store each metric as a typed field, e.g. `prometheus.orders_created_total.counter` and `.rate` (the increase per 10s). Labels land in `prometheus.labels.*`.
4. The **kubernetes module** asks the kubelet for CPU, memory, network and filesystem usage of every pod, container and node, stored as `kubernetes.pod.*`, `kubernetes.container.*` and `kubernetes.node.*`.
5. Metrics skip Logstash (they're already structured). They go straight into the data stream `metricbeat-9.5.0`.

**Logs vs metrics:** a log is one event with full detail ("order 7f3… failed for alice"). A metric is a number sampled over time ("11 orders in the last 10s"). Metrics are cheap to store and great for dashboards and alerts. Logs tell you *why*.

---

## 5. What ECK does for you

You write about 30 lines of YAML (`kind: Elasticsearch`). The operator then:
* creates a **StatefulSet** with a PersistentVolumeClaim (`elasticsearch-es-default-0`),
* generates **TLS certificates** (ES only talks HTTPS) and the `elastic` superuser password (Secret `elasticsearch-es-elastic-user`),
* wires each `elasticsearchRef` by creating a dedicated ES user plus a Secret for Kibana, Logstash and Metricbeat, and mounting the CA,
* handles rolling upgrades when you change `version:`.

`kubectl -n observability get elasticsearch,kibana,logstash,beat` shows the health of all of them.

---

## 6. Things to do in Kibana

Open **http://localhost:5601** (run `make kibana`) and log in as `elastic`.

**Discover** (☰ → Discover → data view *Shop logs*). Add the columns `service.name`, `log.level`, `message`, `http.response.time_ms`. Try these KQL queries:

| KQL | What it shows |
|---|---|
| `log.level : "error"` | All failures (simulated DB timeouts and the 502s they cause upstream) |
| `service.name : "inventory-service" and message : "slow"` | The slow lookups |
| `http.response.time_ms > 500` | Slow requests in any service |
| `http.request.id : "<paste one>"` | **One request across all 3 services**, sorted by time |
| `app.reason : "out_of_stock"` | Business-level rejections |
| `kubernetes.pod.name : inventory*` | Filter by Kubernetes metadata Filebeat added |

**Build a "Shop Overview" dashboard** (☰ → Dashboards → Create → Create visualization, which opens Lens):
1. *Errors by service*: data view Shop logs, bar chart, X = `@timestamp`, breakdown = `service.name`, filter `log.level : "error"`.
2. *Latency*: line chart, Y = 95th percentile of `http.response.time_ms`, breakdown = `service.name`.
3. *Status codes*: donut chart of `http.response.status_code`.
4. *Request rate (from metrics)*: data view Shop metrics, filter `prometheus.http_requests_total.rate : *`, Y = sum of `prometheus.http_requests_total.rate`, breakdown = `prometheus.labels.service`.
5. *Orders created*: metric visualization, sum of `prometheus.orders_created_total.rate`.
6. *Stock level*: line chart, max of `prometheus.inventory_stock_level.value`, breakdown = `prometheus.labels.product_id`. Watch the restock jumps.
7. *Pod memory*: data view Shop metrics, filter `kubernetes.namespace : "shop"`, max of `kubernetes.pod.memory.usage.bytes`, breakdown = `kubernetes.pod.name`.

**Experiments that teach the most:**
* In [helm/shop/values.yaml](helm/shop/values.yaml) set inventory's `ERROR_RATE: "0.3"` and run `make app`. The error chart jumps, and the error logs show exactly why.
* `kubectl -n shop delete pod -l app=inventory-service`. You get a gap in metrics, 502s at the gateway, then recovery.
* Add a new log field in a service, run `make restart-app`, and find it in Discover under `app.<field>`.
* Edit the Logstash filter (e.g. tag orders over $500), `kubectl apply -f k8s/elk/30-logstash.yaml`, and watch the new field appear.

---

## 7. Troubleshooting (all of these happened while building this lab)

| Symptom | Cause / fix |
|---|---|
| App pod `CreateContainerConfigError: container has runAsNonRoot and image has non-numeric user` | The Dockerfile must use a numeric `USER 1000:1000`, not `USER node`. |
| Logstash logs `status: 403 … indices:admin/auto_create is unauthorized … eck_logstash_user_role` | The ES user ECK creates for Logstash may only write to `logstash-*`, `logs-*`, `metrics-*`, … That's why the index is called `logstash-shop-*`. |
| Logstash pod stuck **Terminating** after a config change | Logstash won't shut down while events are still failing to send. Fix the cause, then `kubectl -n observability delete pod logstash-ls-0 --force --grace-period=0`. |
| Filebeat: `no such parser` | ECK turned `- container: ~` into `null`. Give the parser explicit options (`format: auto`). |
| Metricbeat CrashLoop: `meta.json … permission denied` | The Beat data dir is a root-owned hostPath. Run the Beat with `runAsUser: 0`. |
| Elasticsearch health **yellow** | Some Kibana internal indices ask for 1 replica, and a 1-node cluster can't place replicas. Harmless in this lab. Our own indices use 0 replicas. |
| Kibana UI won't load, pod `0/1` Ready, high CPU in Docker Desktop | Kibana sat at its 1Gi memory limit and was stuck in garbage collection. It now gets 1.5Gi with `NODE_OPTIONS=--max-old-space-size=1024`. After any Kibana restart, also restart the port-forward (`make kibana`): a port-forward stays attached to the old pod. |
| Elasticsearch `OOMKilled` / pods `Pending` | Not enough RAM. Raise Docker Desktop memory, or lower heap sizes in `k8s/elk/*.yaml`. |
| No `logstash-shop-*` index | Work down the chain: `kubectl -n shop logs deploy/api-gateway` → Filebeat logs (`kubectl -n observability logs ds/filebeat-beat-filebeat`) → `make logs`. |

---

## 8. Layout

```
services/          Node.js code (one package, one Dockerfile, --build-arg SERVICE=<folder>)
  shared/          logger.js · metrics.js · app.js (express + pino-http) · http-client.js · errors.js
helm/shop/         Helm chart: one Deployment + Service per entry in values.yaml `services:`
k8s/elk/           ECK custom resources: Elasticsearch, Kibana, Logstash, Filebeat, Metricbeat (+RBAC)
scripts/           es-setup.sh (index template) · kibana-setup.sh (data views)
Makefile           the runbook
```

Versions used: ECK 3.5.0 · Elastic Stack 9.5.0 · Kubernetes 1.37 (minikube 1.39, containerd) · Node 24 (image) · Express 5 · pino 10 · prom-client 15.
