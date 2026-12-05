#!/usr/bin/env bash
# One-time server setup for Aurora: Docker, the app, HTTPS, and automatic updates from GitHub.
#
#   curl -fsSL https://raw.githubusercontent.com/rudolfho/aurora/main/scripts/install.sh | sudo bash
#   curl -fsSL https://raw.githubusercontent.com/rudolfho/aurora/main/scripts/install.sh | sudo bash -s -- aurora.example.am
#
# With no domain given, Aurora answers on <server-ip-with-dashes>.sslip.io.
# Safe to run again: it keeps the data, the settings and the accounts.
set -euo pipefail
REPO=rudolfho/aurora
DIR=/opt/aurora
KEY=/root/.ssh/aurora_deploy

[ "$(id -u)" -eq 0 ] || { echo "Run it as root: ... | sudo bash"; exit 1; }
say() { printf '\n\033[1m%s\033[0m\n' "$*"; }

say "1/5  Packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq && apt-get install -y -qq git curl ca-certificates openssh-client >/dev/null
if ! command -v docker >/dev/null 2>&1; then curl -fsSL https://get.docker.com | sh >/dev/null; fi
systemctl enable --now docker >/dev/null 2>&1 || true

say "2/5  Code from github.com/$REPO"
if [ ! -d "$DIR/.git" ]; then
  if git ls-remote "https://github.com/$REPO.git" >/dev/null 2>&1; then
    git clone -q "https://github.com/$REPO.git" "$DIR"
  else
    # private repository: this server reads it with its own read-only deploy key
    mkdir -p /root/.ssh && chmod 700 /root/.ssh
    [ -f "$KEY" ] || ssh-keygen -q -t ed25519 -N "" -f "$KEY" -C "aurora-server"
    export GIT_SSH_COMMAND="ssh -i $KEY -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new"
    if ! git ls-remote "git@github.com:$REPO.git" >/dev/null 2>&1; then
      echo
      echo "The repository is private. Add this key as a read-only deploy key:"
      echo "  https://github.com/$REPO/settings/keys/new   (Title: aurora-server, leave 'Allow write access' off)"
      echo
      cat "$KEY.pub"
      echo
      echo "Then run the same install command again."
      exit 2
    fi
    git clone -q "git@github.com:$REPO.git" "$DIR"
    git -C "$DIR" config core.sshCommand "$GIT_SSH_COMMAND"
  fi
fi
cd "$DIR"

say "3/5  Settings"
DOMAIN_ARG="${1:-}"
if [ ! -f .env ]; then
  if [ -z "$DOMAIN_ARG" ]; then
    IP=$(curl -fsS4 --max-time 10 https://api.ipify.org || hostname -I | awk '{print $1}')
    DOMAIN_ARG="${IP//./-}.sslip.io"
  fi
  TOKEN=$(tr -dc 'A-Za-z0-9' </dev/urandom | head -c 12 || true)
  printf 'DOMAIN=%s\nSETUP_TOKEN=%s\n' "$DOMAIN_ARG" "$TOKEN" > .env
elif [ -n "$DOMAIN_ARG" ]; then
  sed -i "s|^DOMAIN=.*|DOMAIN=$DOMAIN_ARG|" .env
fi
chmod 600 .env
DOMAIN=$(grep '^DOMAIN=' .env | cut -d= -f2)

say "4/5  Automatic updates (every 2 minutes)"
chmod +x scripts/*.sh
cat > /etc/systemd/system/aurora-update.service <<UNIT
[Unit]
Description=Update Aurora from GitHub
After=network-online.target docker.service
[Service]
Type=oneshot
ExecStart=$DIR/scripts/update.sh
UNIT
cat > /etc/systemd/system/aurora-update.timer <<UNIT
[Unit]
Description=Check GitHub for Aurora updates
[Timer]
OnBootSec=2min
OnUnitActiveSec=2min
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now aurora-update.timer >/dev/null

say "5/5  Starting Aurora (the first build takes a few minutes)"
"$DIR/scripts/update.sh" --force

if command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; fi

echo
echo "=============================================================="
echo " Aurora:      https://$DOMAIN"
echo " Setup code:  $(grep '^SETUP_TOKEN=' .env | cut -d= -f2)"
echo " Open the address, enter the setup code, create the owner account."
echo "=============================================================="
