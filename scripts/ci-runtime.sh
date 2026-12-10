#!/usr/bin/env bash
set -euo pipefail
export MSYS_NO_PATHCONV=1

name="ci-spacedrive-$$"
volume="${name}-data"
port="${RUNTIME_PORT:-$(node -e 'const net=require("node:net");const server=net.createServer();server.listen(0,"0.0.0.0",()=>{console.log(server.address().port);server.close();});')}"
evidence=".acde/evidence/runtime-e2e-${name}.log"
mkdir -p .acde/evidence
: > "$evidence"

cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then
    docker logs "$name" >> "$evidence" 2>&1 || true
  fi
  docker rm -f "$name" >/dev/null 2>&1 || true
  docker volume rm "$volume" >/dev/null 2>&1 || true
  exit "$status"
}
trap cleanup EXIT

docker run --rm -v "$volume:/data" node:22-bookworm chown -R node:node /data
docker run -d --name "$name" --user node -p "${port}:${port}" \
  -v "$PWD/.acde/backend:/app:ro" -v "$volume:/data" \
  -e ACDE_APP_DATA=/data -e ACDE_APP_SOCKETS=/tmp/sockets -e ACDE_APP_ID=spacedrive -e PORT=3000 \
  node:22-bookworm node --require /app/acde-listen.js /app/server.js
docker cp scripts/ci-health.cjs "$name:/tmp/ci-health.cjs"
docker exec "$name" node /tmp/ci-health.cjs
docker exec "$name" sh -lc "mkdir -p /tmp/dopame-ci && printf 'dopame ci searchable\n' > /tmp/dopame-ci/dopame-ci.txt"

start_proxy() {
  docker exec -d "$name" node -e "const net=require('net');net.createServer(c=>{const u=net.createConnection('/tmp/sockets/3000.sock');c.pipe(u);u.pipe(c);c.on('error',()=>u.destroy());u.on('error',()=>c.destroy());}).listen(${port},'0.0.0.0');"
  sleep 1
}

start_proxy
MSYS_NO_PATHCONV=1 E2E_PATH=/tmp/dopame-ci E2E_QUERY=dopame BASE_URL="http://127.0.0.1:${port}" node scripts/e2e.mjs | tee -a "$evidence"

docker exec "$name" sh -lc "pid=\$(pgrep -f '/data/runtime/spacedrive/bin/sd-server' | head -1); kill -9 \$pid"
sleep 12
docker exec "$name" node /tmp/ci-health.cjs

docker exec "$name" sh -lc "mkdir -p /data/libraries && : > /data/libraries/stale-ci.sdlibrary.lock"
docker exec "$name" sh -lc "mv /data/runtime/spacedrive/bin/sd-server /data/runtime/spacedrive/bin/sd-server.removed"
docker restart "$name"
docker exec "$name" node /tmp/ci-health.cjs
docker exec "$name" test ! -e /data/libraries/stale-ci.sdlibrary.lock
docker exec "$name" test -x /data/runtime/spacedrive/bin/sd-server
start_proxy
MSYS_NO_PATHCONV=1 E2E_PATH=/tmp/dopame-ci E2E_QUERY=dopame BASE_URL="http://127.0.0.1:${port}" node scripts/e2e.mjs | tee -a "$evidence"
