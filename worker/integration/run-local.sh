#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."

case "${1:-all}" in
  all|failure-paths) suite="${1:-all}" ;;
  *) echo "Usage: bash worker/integration/run-local.sh [all|failure-paths]" >&2; exit 2 ;;
esac

command -v docker >/dev/null
command -v redis-server >/dev/null

run_id="$(bun --no-env-file -e 'console.log(crypto.randomUUID().replaceAll("-", "").slice(0, 12))')"
container="rce-test-$run_id"
database="rce_test_$run_id"
test_password="$(bun --no-env-file -e 'console.log(crypto.randomUUID())')"

docker run --rm -d --name "$container" \
  -p 127.0.0.1::5432 \
  -e POSTGRES_USER=rce_test \
  -e POSTGRES_PASSWORD="$test_password" \
  -e POSTGRES_DB="$database" \
  postgres:16 -c "cluster_name=$database" >/dev/null
trap 'docker stop "$container" >/dev/null 2>&1 || true' EXIT

for attempt in {1..30}; do
  if docker exec "$container" pg_isready -h 127.0.0.1 \
    -U rce_test -d "$database" >/dev/null 2>&1; then
    break
  fi
  if [ "$attempt" -eq 30 ]; then
    echo "Disposable PostgreSQL did not become ready" >&2
    exit 1
  fi
  sleep 1
done

port="$(docker port "$container" 5432/tcp | awk -F: 'NR == 1 {print $NF}')"
export TEST_DATABASE_URL="postgresql://rce_test:$test_password@127.0.0.1:$port/$database"
bun --no-env-file --bun backend/node_modules/prisma/build/index.js \
  migrate deploy --config worker/integration/prisma.config.ts
bun --no-env-file --bun backend/node_modules/prisma/build/index.js \
  migrate status --config worker/integration/prisma.config.ts

cd worker
(
  unset DOCKER_CONTEXT
  export DOCKER_HOST="unix:///tmp/rce-test-unavailable-$run_id.sock"
  export RCE_TEST_FAILURE_PATHS=1
  bun --no-env-file test integration/failure-paths.test.ts
)

if [ "$suite" = "all" ]; then
  RCE_TEST_DOCKER_VERDICTS=1 bun --no-env-file test \
    integration/submission-ownership.test.ts \
    integration/outbox-dispatcher.test.ts \
    integration/submission-verdicts.test.ts
  (
    cd ../backend
    RCE_TEST_BACKEND_E2E=1 bun --no-env-file test submission.test.ts
  )
fi
