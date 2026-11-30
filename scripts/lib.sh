# Helpers shared by the setup scripts.
NS=observability

es_password() {
  kubectl -n "$NS" get secret elasticsearch-es-elastic-user -o go-template='{{.data.elastic | base64decode}}'
}

# port_forward <svc> <localPort>:<remotePort>. Runs kubectl port-forward in the background and kills it on exit.
port_forward() {
  kubectl -n "$NS" port-forward "svc/$1" "$2" >/dev/null 2>&1 &
  PF_PIDS="${PF_PIDS:-} $!"
  trap 'kill $PF_PIDS 2>/dev/null || true' EXIT
  local port="${2%%:*}"
  for _ in $(seq 1 30); do
    nc -z localhost "$port" 2>/dev/null && return 0
    sleep 1
  done
  echo "port-forward to $1 did not come up" >&2
  return 1
}
