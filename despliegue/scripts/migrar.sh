#!/usr/bin/env bash
# Spec 048 (T4): levanta PostgreSQL y Redis y aplica las migraciones (superusuario solo dentro de `herramientas`). Idempotente.
set -euo pipefail
source "$(dirname "$0")/comun.sh"
"${COMPOSE[@]}" up -d --wait postgres redis
"${COMPOSE[@]}" --profile herramientas run --rm -T herramientas node packages/db/dist/cli/migrar.js
info "Migraciones aplicadas ✔"
