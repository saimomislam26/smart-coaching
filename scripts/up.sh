#!/usr/bin/env bash
# One command to run EVERYTHING in Docker (no local Node/pnpm/Postgres needed — only Docker).
#   scripts/up.sh          build + start all services and both frontends
#   scripts/up.sh down     stop everything (data volumes kept; add -v to wipe: scripts/up.sh down -v)
#   scripts/up.sh ps       show what is running
set -e
cd "$(dirname "$0")/.."
cmd="${1:-up}"; shift || true
SERVICES="auth core billing notify gateway"
FRONTENDS="web-app admin-panel"

case "$cmd" in
  up)
    for s in $SERVICES; do echo "== service: $s"; (cd services/$s && docker compose --profile app up -d --build); done
    for f in $FRONTENDS; do echo "== frontend: $f"; (cd frontends/$f && docker compose up -d --build); done
    cat <<MSG

Ready:
  Website      http://localhost:3200
  Admin panel  http://localhost:3100   (dev login: admin@smartcoaching.local / Admin12345 — wired in the next step)
  Gateway      http://localhost:4100   Auth http://localhost:4101   Core :4102   Billing :4103   Notify :4104
  Mail (dev)   http://localhost:8025   (Mailpit, notify service)
MSG
    ;;
  down) for d in $(for f in $FRONTENDS; do echo frontends/$f; done) $(for s in $SERVICES; do echo services/$s; done); do (cd $d && docker compose --profile app down "$@"); done ;;
  ps)   docker ps --filter name=sc- --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}' ;;
  *) echo "usage: $0 [up|down|ps]"; exit 1 ;;
esac
