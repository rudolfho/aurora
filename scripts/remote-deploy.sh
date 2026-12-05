#!/usr/bin/env bash
# Runs on the server at every deploy (called by GitHub Actions). Safe to run by hand too.
set -euo pipefail
cd /opt/aurora
SUDO=""; [ "$(id -u)" -eq 0 ] || SUDO="sudo"

if ! command -v docker >/dev/null 2>&1; then
  echo "Installing Docker..."
  curl -fsSL https://get.docker.com | $SUDO sh
fi

touch .env && chmod 600 .env
set_kv() {
  local k="$1" v="$2"
  [ -z "$v" ] && return 0
  if grep -q "^$k=" .env; then $SUDO sed -i "s|^$k=.*|$k=$v|" .env; else echo "$k=$v" >> .env; fi
}
set_kv DOMAIN "${DOMAIN:-}"
set_kv SETUP_TOKEN "${SETUP_TOKEN:-}"
grep -q '^DOMAIN=' .env || { echo "DOMAIN is not set (add the DOMAIN secret in GitHub)"; exit 1; }

$SUDO docker compose up -d --build --remove-orphans
for i in $(seq 1 40); do
  if $SUDO docker compose exec -T app node -e "fetch('http://127.0.0.1:8080/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1; then
    echo "Aurora is up: https://$(grep '^DOMAIN=' .env | cut -d= -f2)"
    $SUDO docker image prune -f >/dev/null 2>&1 || true
    exit 0
  fi
  sleep 3
done
$SUDO docker compose logs --tail 80 app caddy
exit 1
