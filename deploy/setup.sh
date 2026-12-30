#!/usr/bin/env bash
# 새 Ubuntu 24.04 서버에 셀러픽을 올린다. 다시 실행하면 지금 받아 둔 코드로 바꾼다(.env 와 DB는 그대로).
#   sudo bash deploy/setup.sh [앱 주소]     예: sudo bash deploy/setup.sh app.sellerpick.kr
# 주소를 안 적으면 IP로 만든 임시 주소(1-2-3-4.sslip.io)를 쓴다.
set -euo pipefail
cd "$(dirname "$0")/.."
export DEBIAN_FRONTEND=noninteractive PATH=/usr/local/bin:$PATH

apt-get update -q
apt-get install -yq postgresql caddy cron curl xz-utils openssl
if ! node -v 2>/dev/null | grep -q '^v22\.'; then
  arch=$(dpkg --print-architecture); arch=${arch/amd64/x64}
  file=$(curl -fsS https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt | grep "linux-$arch.tar.xz")
  (cd /tmp && curl -fsSO "https://nodejs.org/dist/latest-v22.x/${file##* }" && echo "$file" | sha256sum -c - && tar -xJf "${file##* }" -C /usr/local --strip-components=1)
fi
# 2GB 서버에서 빌드하다 메모리가 모자라지 않게
[ -e /swapfile ] || { fallocate -l 2G /swapfile; chmod 600 /swapfile; mkswap /swapfile; swapon /swapfile; echo '/swapfile none swap sw 0 0' >> /etc/fstab; }

umask 077
get() { sed -n "s|^$1=||p" .env; }
put() { sed -i "/^$1=/d" .env; echo "$1=$2" >> .env; }
[ -e .env ] || sed '/^DATABASE_URL=/d' .env.example > .env
for k in APP_SECRET_KEY CRON_SECRET; do [ -n "$(get $k)" ] || put $k "$(openssl rand -hex 32)"; done
if [ -z "$(get DATABASE_URL)" ]; then
  pw=$(openssl rand -hex 24)
  su postgres -c "psql -v ON_ERROR_STOP=1" <<< "create role sellerpick login createrole password '$pw';" >/dev/null
  su postgres -c "createdb -O sellerpick sellerpick"
  put DATABASE_URL "postgres://sellerpick:$pw@127.0.0.1:5432/sellerpick"
fi
ip=$(curl -fsS https://checkip.amazonaws.com)
if [ -n "${1:-}" ]; then host=$1; else host=$(get APP_URL); host=${host#https://}; fi
# 처음 실행이면 .env.example 의 예시 주소가 들어 있다
if [ -z "${1:-}" ] && [ ! -e /etc/systemd/system/sellerpick.service ]; then host=${ip//./-}.sslip.io; fi
put APP_URL "https://$host"
put SERVER_IPS "$ip"

id sellerpick >/dev/null 2>&1 || useradd --system --home-dir "$PWD" sellerpick
(umask 022; npm ci; npm run build)
npm run db:migrate
chown -R sellerpick: .next .env
chmod 755 .; chmod -R go+rX node_modules public src package.json next.config.ts

cat > /etc/systemd/system/sellerpick.service <<UNIT
[Unit]
After=network-online.target postgresql.service
[Service]
User=sellerpick
WorkingDirectory=$PWD
Environment=NODE_ENV=production
ExecStart=/usr/local/bin/node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3000
Restart=always
[Install]
WantedBy=multi-user.target
UNIT
# caddy 가 인증서를 받아 https 로 연다. 들어온 X-Forwarded-For 는 버리고 실제 접속 IP를 넣으므로 로그인 시도 제한이 우회되지 않는다.
(umask 022; echo "$host {
	reverse_proxy 127.0.0.1:3000
}" > /etc/caddy/Caddyfile)

mkdir -p backups
# 비밀값이 프로세스 목록이나 cron 파일에 남지 않게 curl 설정 파일로 넘긴다.
printf 'silent\nshow-error\nfail\noutput = /dev/null\nrequest = POST\nheader = "Authorization: Bearer %s"\n' "$(get CRON_SECRET)" > .env.cron
cat > /etc/cron.d/sellerpick <<CRON
SHELL=/bin/bash
# 서버 시각은 UTC. 한국 시각 새벽 4시 정리, 3시 30분 백업
*/5 * * * * root curl -K $PWD/.env.cron http://127.0.0.1:3000/api/cron/sync-orders 2>&1 | logger -t sellerpick
0 19 * * * root curl -K $PWD/.env.cron http://127.0.0.1:3000/api/cron/daily 2>&1 | logger -t sellerpick
# shortcut: 백업이 같은 서버에 7일치만 있다. 셀러를 받기 전에 서버 자동 스냅숏도 켤 것.
30 18 * * * root umask 077; su postgres -c "pg_dump -Fc sellerpick" > $PWD/backups/new.dump 2> >(logger -t sellerpick) && mv $PWD/backups/new.dump $PWD/backups/\$(date +\%u).dump
CRON
chmod 644 /etc/cron.d/sellerpick /etc/systemd/system/sellerpick.service

systemctl daemon-reload
systemctl enable sellerpick caddy cron
systemctl restart sellerpick caddy
for _ in $(seq 30); do curl -fsS http://127.0.0.1:3000/api/health >/dev/null 2>&1 && break; sleep 2; done
curl -fsS http://127.0.0.1:3000/api/health; echo
echo "주소: https://$host"
echo "판매처에 등록할 IP: $ip"
