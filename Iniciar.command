#!/bin/bash
# Dê dois cliques neste arquivo no Finder para abrir o agendador.
cd "$(dirname "$0")"
if ! command -v node >/dev/null; then
  echo "Instale o Node.js em https://nodejs.org e abra de novo."; read -r; exit 1
fi
[ -d node_modules ] || npm install
npm start
