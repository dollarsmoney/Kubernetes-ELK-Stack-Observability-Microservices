#!/usr/bin/env bash
# Creates the "shop-logs" index template BEFORE Logstash writes anything.
#
# An index template tells Elasticsearch how to build every new index whose name matches a pattern
# (here logstash-shop-*): shard and replica counts, plus the field mappings (types).
# Without it Elasticsearch guesses the types (dynamic mapping), which mostly works but is less precise.
set -euo pipefail
source "$(dirname "$0")/lib.sh"

PASS=$(es_password)
port_forward elasticsearch-es-http 9200:9200
ES="https://localhost:9200"

echo "-> PUT _index_template/shop-logs"
curl -sk -u "elastic:$PASS" -X PUT "$ES/_index_template/shop-logs" -H 'content-type: application/json' -d '{
  "index_patterns": ["logstash-shop-*"],
  "priority": 200,
  "template": {
    "settings": {
      "number_of_shards": 1,
      "number_of_replicas": 0
    },
    "mappings": {
      "properties": {
        "@timestamp":   { "type": "date" },
        "message":      { "type": "text" },
        "log":          { "properties": { "level": { "type": "keyword" } } },
        "service":      { "properties": { "name":  { "type": "keyword" } } },
        "url":          { "properties": { "path":  { "type": "keyword" } } },
        "http": {
          "properties": {
            "request":  { "properties": { "id": { "type": "keyword" }, "method": { "type": "keyword" } } },
            "response": { "properties": { "status_code": { "type": "integer" }, "time_ms": { "type": "float" } } }
          }
        },
        "error": {
          "properties": {
            "type":        { "type": "keyword" },
            "message":     { "type": "text" },
            "stack_trace": { "type": "text", "index": false }
          }
        },
        "event": { "properties": { "original": { "type": "keyword", "index": false, "doc_values": false } } },
        "app": {
          "properties": {
            "level":        { "type": "integer" },
            "responseTime": { "type": "float" },
            "total":        { "type": "float" },
            "productId":    { "type": "keyword" },
            "orderId":      { "type": "keyword" },
            "userId":       { "type": "keyword" }
          }
        }
      }
    }
  }
}'
echo
echo "-> cluster health"
curl -sk -u "elastic:$PASS" "$ES/_cluster/health?pretty" | grep -E '"(status|number_of_nodes)"'
