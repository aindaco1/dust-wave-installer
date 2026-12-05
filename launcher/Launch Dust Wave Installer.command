#!/bin/sh
set -eu
cd "$(dirname "$0")"
if [ "$#" -eq 0 ]; then set -- --open; fi
exec ./runtime/node ./src/server.mjs "$@"
