#!/bin/sh
# Container start. On the very first start (no database in /data yet) it adds
# starting content, then hands over to the command (normally the server).
#   SEED_DEMO=true       sample accounts (demo/demo1234 is an admin) and decks: for trying it out only
#   IMPORT_KOREAN=false  start empty instead of with the Korean 2000 library
set -eu

DB="${DATA_DIR:-/data}/vocab.db"

case " $* " in
  *" dist/server/index.js "*)
    if [ ! -f "$DB" ]; then
      if [ "${SEED_DEMO:-false}" = "true" ]; then
        echo "First start: adding sample accounts and decks (SEED_DEMO=true). Do not use these accounts on a public server."
        node dist/server/seed.js
      elif [ "${IMPORT_KOREAN:-true}" = "true" ]; then
        echo "First start: adding the Korean 2000 library."
        node dist/server/importKorean.js
      fi
    fi
    ;;
esac

exec "$@"
