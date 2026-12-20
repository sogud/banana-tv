#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
exec node apps/server/main.mjs
