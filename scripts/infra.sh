#!/usr/bin/env bash
# Start/stop every service's OWN infrastructure (each has its own docker-compose.yml). Usage: scripts/infra.sh up|down|ps
set -e
cd "$(dirname "$0")/../services"
for s in */; do s=${s%/}; echo "== $s"; (cd "$s" && docker compose "${1:-up}" ${1:+$( [ "$1" = up ] && echo -d )} 2>&1 | tail -3); done
