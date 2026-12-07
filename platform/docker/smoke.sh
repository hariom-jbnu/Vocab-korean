#!/usr/bin/env bash
# Smoke test for the Docker image, the way it runs for real (read-only root,
# no capabilities, data in a volume): first start, health check, sign-up,
# admin command, backup, metrics, restart, clean stop and restore.
#
#   platform/docker/smoke.sh [image]        default image: vocab-platform:local
set -euo pipefail

IMAGE="${1:-vocab-platform:local}"
NAME="vocab-smoke-$$"
VOLUME="vocab-smoke-$$"
VOLUME2="vocab-smoke-new-$$"
PORT="${SMOKE_PORT:-8795}"
BASE="http://127.0.0.1:$PORT"
JAR="$(mktemp)"
METRICS_TOKEN="smoke-metrics-token-$$-0123456789"
COPY_DIR="$(mktemp -d)"

cleanup() {
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  docker volume rm "$VOLUME" "$VOLUME2" >/dev/null 2>&1 || true
  rm -rf "$JAR" "$COPY_DIR"
}
trap cleanup EXIT

step() { printf '\n== %s\n' "$*"; }
fail() {
  echo "FAIL: $*" >&2
  docker logs "$NAME" 2>&1 | tail -40 >&2 || true
  exit 1
}
run_app() {
  docker run -d --name "$NAME" -p "127.0.0.1:$PORT:8787" -v "$VOLUME:/data" \
    --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges:true --init "$@" "$IMAGE" >/dev/null
}
wait_ready() {
  for _ in $(seq 1 60); do
    curl -fsS "$BASE/api/ready" >/dev/null 2>&1 && return 0
    [ "$(docker inspect -f '{{.State.Running}}' "$NAME")" = true ] || fail "container exited"
    sleep 1
  done
  fail "not ready after 60 s"
}
wait_healthy() {
  for _ in $(seq 1 30); do
    [ "$(docker inspect -f '{{.State.Health.Status}}' "$NAME")" = healthy ] && return 0
    sleep 1
  done
  fail "health check never passed"
}
api() { curl -fsS -b "$JAR" -c "$JAR" -H 'Content-Type: application/json' -H "Origin: $BASE" "$@"; }
# Match on captured output, never "cmd | grep -q": with pipefail, grep quitting
# early can kill the writer with SIGPIPE and fail a check that passed.
has() { grep -q -- "$2" <<<"$1"; }

step "first start: database created, Korean library imported"
run_app -e METRICS_TOKEN="$METRICS_TOKEN"
wait_ready
has "$(docker logs "$NAME" 2>&1)" "Imported 2000 Korean words" || fail "Korean library was not imported"
wait_healthy
echo "healthy"

step "website, offline service worker, API document and library"
has "$(curl -fsS "$BASE/")" '<div id="root">' || fail "home page is not the app"
has "$(curl -fsS "$BASE/api/openapi.json")" '"openapi":"3.1.0"' || fail "no OpenAPI document"
has "$(curl -fsS "$BASE/manifest.webmanifest")" '"display":"standalone"' || fail "no web app manifest"
has "$(curl -fsSI "$BASE/sw.js")" 'no-cache' || fail "service worker missing or cached too long"
has "$(curl -fsS "$BASE/api/decks/code/KR2K")" 'Korean 2000' || fail "KR2K deck missing"

step "sign up, then promote to admin from the command line"
api -d '{"username":"smoke_admin","password":"smoke-pass-123"}' "$BASE/api/auth/register" >/dev/null || fail "sign-up failed"
has "$(docker exec "$NAME" node dist/server/admin.js promote smoke_admin)" "now an admin" || fail "promote failed"
has "$(api "$BASE/api/me")" '"role":"admin"' || fail "account is not an admin"

step "backup while running (with an uploaded file)"
docker exec "$NAME" sh -c 'mkdir -p /data/media && echo smoke > /data/media/smoke-upload.bin'
BACKUP_OUT="$(docker exec "$NAME" node dist/server/backup.js)"
echo "$BACKUP_OUT"
BACKUP_FILE="$(echo "$BACKUP_OUT" | sed -n 's/^Backup written: \(.*\) (.*/\1/p')"
[ -n "$BACKUP_FILE" ] || fail "no backup file"

step "metrics: token required; requests, backup time and process metrics present"
[ "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/metrics")" = 401 ] || fail "metrics answered without the token"
METRICS="$(curl -fsS -H "Authorization: Bearer $METRICS_TOKEN" "$BASE/metrics")" || fail "metrics with the token failed"
has "$METRICS" '^vocab_build_info{' || fail "no build info in metrics"
has "$METRICS" '^http_requests_total{method="POST",route="/api/auth/register",status="200"} 1' || fail "sign-up request not counted"
has "$METRICS" '^vocab_auth_events_total{event="sign_up"} 1' || fail "sign-up event not counted"
has "$METRICS" '^process_cpu_seconds_total ' || fail "no process metrics"
grep -Eq '^vocab_backup_last_success_timestamp_seconds [1-9]' <<<"$METRICS" || fail "backup time missing from metrics"

step "restart keeps data and does not import again"
docker restart "$NAME" >/dev/null
wait_ready
[ "$(docker logs "$NAME" 2>&1 | grep -c 'First start')" = 1 ] || fail "first-start setup ran twice"
api -d '{"username":"smoke_admin","password":"smoke-pass-123"}' "$BASE/api/auth/login" >/dev/null || fail "log-in after restart failed"

step "clean stop"
docker stop -t 15 "$NAME" >/dev/null
[ "$(docker inspect -f '{{.State.ExitCode}}' "$NAME")" = 0 ] || fail "exit code $(docker inspect -f '{{.State.ExitCode}}' "$NAME")"
has "$(docker logs "$NAME" 2>&1)" '"msg":"stopped"' || fail "no clean shutdown in the logs"

step "restore the backup with the server stopped"
RESTORE_OUT="$(docker run --rm -v "$VOLUME:/data" --read-only --tmpfs /tmp "$IMAGE" node dist/server/restore.js "$BACKUP_FILE")"
echo "$RESTORE_OUT"
has "$RESTORE_OUT" "^Restored" || fail "restore failed"
docker rm "$NAME" >/dev/null
run_app
wait_ready
api -d '{"username":"smoke_admin","password":"smoke-pass-123"}' "$BASE/api/auth/login" >/dev/null || fail "log-in after restore failed"

step "move to a new machine: restore from a read-only copy of the backups"
docker cp "$NAME:/data/backups/." "$COPY_DIR/"
chmod -R a+rX "$COPY_DIR"
docker rm -f "$NAME" >/dev/null
MOVE_OUT="$(docker run --rm -v "$VOLUME2:/data" -v "$COPY_DIR:/restore:ro" --read-only --tmpfs /tmp "$IMAGE" \
  node dist/server/restore.js "/restore/$(basename "$BACKUP_FILE")")"
has "$MOVE_OUT" "^Restored" || fail "restore from a read-only copy failed"
VOLUME="$VOLUME2" run_app
wait_ready
api -d '{"username":"smoke_admin","password":"smoke-pass-123"}' "$BASE/api/auth/login" >/dev/null || fail "log-in on the new machine failed"
has "$(docker exec "$NAME" cat /data/media/smoke-upload.bin)" smoke || fail "uploaded file did not move"
[ "$(docker logs "$NAME" 2>&1 | grep -c 'First start')" = 0 ] || fail "first-start setup ran over restored data"

printf '\nDocker smoke test passed.\n'
