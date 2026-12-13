#!/usr/bin/env bash
# Review before running. Needs sudo. Run step by step; each step is idempotent.
set -euo pipefail
D="$(cd "$(dirname "$0")" && pwd)"
sudo apt-get install -y bubblewrap                       # 1. sandbox
[ -e /etc/kestrel.env ] || { sed "s#REPLACE_WITH_openssl_rand_-base64_32#$(openssl rand -base64 32)#" "$D/kestrel.env.example" | sudo tee /etc/kestrel.env >/dev/null; sudo chmod 600 /etc/kestrel.env; }  # 2. secrets
sudo install -m 644 "$D/kestrel-ptyd.service" /etc/systemd/system/kestrel-ptyd.service
sudo install -m 644 "$D/kestrel.service" /etc/systemd/system/kestrel.service            # 3. service
sudo install -m 644 "$D/kestrel-proxy.conf" /etc/nginx/kestrel-proxy.conf               # 4. nginx
sudo install -m 644 "$D/nginx-linger.sparktac.in.conf" /etc/nginx/sites-available/linger.sparktac.in
sudo ln -sf /etc/nginx/sites-available/linger.sparktac.in /etc/nginx/sites-enabled/linger.sparktac.in
sudo nginx -t && sudo systemctl reload nginx
sudo systemctl daemon-reload && sudo systemctl enable --now kestrel-ptyd kestrel
echo "Next: create the admin ->  set -a; . /etc/kestrel.env; set +a; (cd ~/kestrel/server && node src/cli.js create-admin you@example.com)"
