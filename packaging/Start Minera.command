#!/bin/sh
# Starts Minera and opens it in the browser. Minera stops when this window is closed.
cd "$(dirname "$0")" || exit 1
port="${1:-8484}"
(sleep 1; open "http://localhost:$port") &
exec ./minera_server --port "$port"
