#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
./node_modules/.bin/buf generate ../orunara-server/proto --template "{\"version\":\"v2\",\"plugins\":[{\"local\":\"./node_modules/.bin/protoc-gen-es\",\"out\":\"$out\",\"opt\":[\"target=ts\"]}]}"
if [ "${1:-}" = --check ]; then diff -ru src/generated "$out"; else mkdir -p src/generated; cp "$out"/* src/generated/; fi
