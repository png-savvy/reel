#!/bin/sh
# Container start-up: make sure the data folder is writable, build the catalog the first time, then run Reel.
set -e

# A folder mounted from the host is often owned by root. Hand it to the unprivileged "node" user and drop to it.
if [ "$(id -u)" = "0" ]; then
  if [ "$(stat -c %u /app/data)" != "$(id -u node)" ]; then
    chown -R node:node /app/data
  fi
  exec setpriv --reuid=node --regid=node --init-groups "$0" "$@"
fi

# First run: download IMDb's open datasets and build the local catalog (a few minutes, ~700 MB download).
# --clean deletes the raw downloads afterwards so the volume only keeps the finished database.
if [ ! -f /app/data/catalog.db ]; then
  echo "[reel] No catalog yet. Building it now; this takes a few minutes and only happens once."
  node server/build-catalog.mjs --clean
fi

exec "$@"
