#!/bin/sh
# Sends a video close to the 10 GiB limit through the real API and worker.
#
# Runs on demand, outside the test suite, from any folder:
#   scripts/verify-large-upload.sh            # 10200 MiB
#   scripts/verify-large-upload.sh 500        # smaller, to try the script
#
# Needs free disk of about twice the size: the generated file plus the copy in
# MinIO. Everything it creates is removed at the end.
set -eu
cd "$(dirname "$0")/.."

if ! docker compose ps --status running --services | grep -qx video-worker; then
  echo "video-worker is not running: docker compose up -d" >&2
  exit 1
fi
exec docker compose exec -T nestjs-api npx ts-node -T -r tsconfig-paths/register \
  test/support/verify-large-upload.ts "${1:-10200}"
