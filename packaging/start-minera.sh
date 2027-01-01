#!/bin/sh
# Starts Minera and opens it in the browser. Another port: start-minera.sh 9000
cd "$(dirname "$0")" || exit 1
port="${1:-8484}"
(sleep 1; xdg-open "http://localhost:$port" >/dev/null 2>&1 || echo "Open http://localhost:$port in your browser.") &
exec ./minera_server --port "$port"
