#!/bin/bash
cd "$(dirname "$0")"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. Download the LTS version from https://nodejs.org then run this file again."
  (open https://nodejs.org 2>/dev/null || xdg-open https://nodejs.org 2>/dev/null) &
  read -p "Press Enter to close"; exit 1
fi
if [ ! -d node_modules ]; then
  echo "First run: installing the studio parts, this takes a few minutes..."
  npm install || { echo "Install failed. Check your internet and try again."; read; exit 1; }
  npx playwright install chromium
fi
(sleep 2; open http://localhost:4747 2>/dev/null || xdg-open http://localhost:4747 2>/dev/null) &
node server.js
