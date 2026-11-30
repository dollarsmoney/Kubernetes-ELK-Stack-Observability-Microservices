# ELK Stack lab runbook. `make help` lists the targets.
# Bring everything up in order:  make cluster operator elk build app setup
# Or all at once:                make all

SHELL := /bin/bash
SERVICES      := api-gateway orders-service inventory-service traffic-generator
ECK_VERSION   := 3.5.0
MINIKUBE_CPUS ?= 4
MINIKUBE_MEM  ?= 7000mb
ES_NS         := observability
APP_NS        := shop

.PHONY: help all cluster operator elk build app setup kibana password status logs es-indices restart-app down destroy

help: ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN{FS=":.*?## "}{printf "  \033[36m%-12s\033[0m %s\n", $$1, $$2}'

all: cluster operator elk build app setup ## Do everything from zero
	@echo; echo "All up. Run 'make kibana' and open http://localhost:5601 (user: elastic, password: 'make password')"

cluster: ## 1. Start minikube
	minikube start --cpus=$(MINIKUBE_CPUS) --memory=$(MINIKUBE_MEM) --disk-size=30g --driver=docker

operator: ## 2. Install the ECK operator with Helm
	helm repo add elastic https://helm.elastic.co >/dev/null 2>&1 || true
	helm repo update elastic
	helm upgrade --install elastic-operator elastic/eck-operator \
	  --version $(ECK_VERSION) -n elastic-system --create-namespace --wait

elk: ## 3. Deploy Elasticsearch, Kibana, Logstash, Filebeat, Metricbeat
	kubectl apply -f k8s/elk/00-namespace.yaml
	kubectl apply -f k8s/elk/10-elasticsearch.yaml -f k8s/elk/20-kibana.yaml
	@echo "Waiting for Elasticsearch (first start pulls ~1GB of images, give it a few minutes)..."
	@until kubectl -n $(ES_NS) get elasticsearch elasticsearch -o jsonpath='{.status.phase}' 2>/dev/null | grep -q Ready; do sleep 5; printf .; done; echo
	./scripts/es-setup.sh
	kubectl apply -f k8s/elk/30-logstash.yaml -f k8s/elk/40-filebeat.yaml -f k8s/elk/50-metricbeat.yaml
	@echo "Waiting for Kibana..."
	@until kubectl -n $(ES_NS) get kibana kibana -o jsonpath='{.status.health}' 2>/dev/null | grep -q green; do sleep 5; printf .; done; echo
	kubectl -n $(ES_NS) get elasticsearch,kibana,logstash,beat

build: ## 4. Build service images with local Docker and load them into minikube (no registry needed)
	@for s in $(SERVICES); do \
	  echo "-> building shop/$$s:dev"; \
	  docker build -q --build-arg SERVICE=$$s -t shop/$$s:dev services/ >/dev/null || exit 1; \
	  echo "   loading into minikube"; \
	  minikube image load --overwrite=true shop/$$s:dev || exit 1; \
	done
	@minikube image ls | grep shop/

app: ## 5. Deploy the shop with Helm
	helm upgrade --install shop helm/shop -n $(APP_NS) --create-namespace --wait

setup: ## 6. Create Kibana data views
	./scripts/kibana-setup.sh

kibana: ## Port-forward Kibana to http://localhost:5601
	@echo "Kibana -> http://localhost:5601  user: elastic  password: $$($(MAKE) -s password)"
	@if lsof -nP -iTCP:5601 -sTCP:LISTEN >/dev/null 2>&1; then \
	  echo "Port 5601 is already forwarded, so just open http://localhost:5601"; \
	  echo "(To restart the forward: kill $$(lsof -t -iTCP:5601 -sTCP:LISTEN | head -1) && make kibana)"; \
	else \
	  kubectl -n $(ES_NS) port-forward svc/kibana-kb-http 5601:5601; \
	fi

password: ## Print the 'elastic' user's password
	@kubectl -n $(ES_NS) get secret elasticsearch-es-elastic-user -o go-template='{{.data.elastic | base64decode}}'; echo

status: ## Show what's running
	kubectl -n $(ES_NS) get elasticsearch,kibana,logstash,beat
	kubectl -n $(ES_NS) get pods
	kubectl -n $(APP_NS) get pods

logs: ## Tail Logstash (where parse errors show up)
	kubectl -n $(ES_NS) logs -f statefulset/logstash-ls -c logstash --tail=50

es-indices: ## List indices and document counts
	@kubectl -n $(ES_NS) exec elasticsearch-es-default-0 -c elasticsearch -- \
	  curl -sk -u "elastic:$$($(MAKE) -s password)" "https://localhost:9200/_cat/indices/logstash-shop-*,.ds-metricbeat-*?v&s=index"

restart-app: build ## Rebuild images and restart the app pods
	kubectl -n $(APP_NS) rollout restart deployment

down: ## Remove the app and the ELK stack (keeps minikube)
	-helm uninstall shop -n $(APP_NS)
	-kubectl delete -f k8s/elk/ --ignore-not-found
	-helm uninstall elastic-operator -n elastic-system

destroy: ## Delete the whole minikube cluster
	minikube delete
