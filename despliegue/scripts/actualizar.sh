#!/usr/bin/env bash
# Spec 048 (T4, CA-8): actualiza ContApp con un contapp-imagenes.tar.gz nuevo. Solo reinicia contenedores de ContApp.
# Uso: sudo bash actualizar.sh /opt/contapp/contapp-imagenes.tar.gz
set -euo pipefail
source "$(dirname "$0")/comun.sh"
exigir_root
exigir_aquagestion
bash "$DIR/scripts/cargar-imagenes.sh" "${1:-}"
bash "$DIR/scripts/respaldar.sh"
bash "$DIR/scripts/migrar.sh"
"${COMPOSE[@]}" up -d --wait
exigir_aquagestion
bash "$DIR/scripts/verificar.sh"
