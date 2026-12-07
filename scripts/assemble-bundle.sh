#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
IMAGE="${1:-spacedrive-server}"
WORK="$(mktemp -d)"
WORK_WIN="$(cygpath -w "$WORK")"
OUT="$ROOT/assets"
CID="$(docker create "$IMAGE")"
cleanup() {
  docker rm -f "$CID" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

mkdir -p "$WORK/bin" "$WORK/lib" "$OUT"
docker cp "$CID:/usr/bin/sd-server" "$WORK_WIN/bin/sd-server"
chmod 755 "$WORK/bin/sd-server"

docker run --rm --entrypoint ldd "$IMAGE" /usr/bin/sd-server > "$WORK/ldd.txt"
while IFS= read -r line; do
  lib="$(printf '%s\n' "$line" | awk '{for(i=1;i<=NF;i++) if($i ~ /^\//) print $i}')"
  if [[ -z "$lib" || "$lib" == *linux-vdso* || "$lib" == *ld-linux* || "$lib" == */libc.so.6 || "$lib" == */libm.so.6 || "$lib" == */libgcc_s.so.1 ]]; then
    continue
  fi
  docker cp "$CID:$lib" "$WORK_WIN/lib/$(basename "$lib")"
done < "$WORK/ldd.txt"

cp "$ROOT/LICENSE" "$WORK/LICENSE"
rm -f "$OUT"/spacedrive-bundle.tar.gz.part*
tar --mode=0755 -czf "$WORK/spacedrive-bundle.tar.gz" -C "$WORK" bin lib LICENSE
split -d -a 3 -b 80M "$WORK/spacedrive-bundle.tar.gz" "$OUT/spacedrive-bundle.tar.gz.part"
ls -lh "$OUT"/spacedrive-bundle.tar.gz.part*
