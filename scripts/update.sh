#!/usr/bin/env bash
# Pull the newest Aurora from GitHub and restart it if anything changed.
# Runs every 2 minutes from the aurora-update timer; "--force" rebuilds even with no change.
set -euo pipefail
cd /opt/aurora
git fetch -q origin main
if [ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ] && [ "${1:-}" != "--force" ]; then exit 0; fi
git reset -q --hard origin/main
docker compose up -d --build --remove-orphans
for i in $(seq 1 40); do
  if docker compose exec -T app node -e "fetch('http://127.0.0.1:8080/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1; then
    echo "Aurora is running version $(git rev-parse --short HEAD)"
    docker image prune -f >/dev/null 2>&1 || true
    exit 0
  fi
  sleep 3
done
docker compose logs --tail 80 app caddy
exit 1
