#!/usr/bin/env bash
# Creates two Kibana data views (how Kibana knows which indices to search):
#   "Shop logs"       -> logstash-shop-*  (written by Logstash)
#   "Shop metrics"    -> metricbeat-*  (written by Metricbeat)
set -euo pipefail
source "$(dirname "$0")/lib.sh"

PASS=$(es_password)
port_forward kibana-kb-http 5601:5601
KB="http://localhost:5601"

for _ in $(seq 1 60); do
  curl -s -u "elastic:$PASS" "$KB/api/status" | grep -q '"level":"available"' && break
  echo "waiting for Kibana to be available..."; sleep 5
done

create_data_view() { # id, name, pattern
  echo "-> data view $2 ($3)"
  curl -s -u "elastic:$PASS" -X POST "$KB/api/data_views/data_view" \
    -H 'kbn-xsrf: true' -H 'content-type: application/json' \
    -d "{\"override\": true, \"data_view\": {\"id\": \"$1\", \"name\": \"$2\", \"title\": \"$3\", \"timeFieldName\": \"@timestamp\"}}" \
    | grep -o '"title":"[^"]*"' || echo "   (failed, run again once data has arrived)"
}

create_data_view shop-logs "Shop logs" "logstash-shop-*"
create_data_view shop-metrics "Shop metrics" "metricbeat-*"

curl -s -u "elastic:$PASS" -X POST "$KB/api/data_views/default" \
  -H 'kbn-xsrf: true' -H 'content-type: application/json' \
  -d '{"data_view_id": "shop-logs", "force": true}' >/dev/null

echo
echo "Done. Open Kibana with: make kibana"
