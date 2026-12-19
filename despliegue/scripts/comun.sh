#!/usr/bin/env bash
# Spec 048: variables y funciones comunes. Se carga con `source`, no se ejecuta.
# Estructura en el servidor: /opt/contapp/despliegue/{compose.produccion.yml,env/,secretos/,caddy/,scripts/}
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$DIR"
export CONTAPP_VERSION="${CONTAPP_VERSION:-0.1.0}"
COMPOSE=(docker compose -f "$DIR/compose.produccion.yml")
# Spec 049: con la marca `.sire-real` (la crea activar-sire-real.sh) el worker se une a la red con salida a internet.
if [ -f "$DIR/.sire-real" ]; then COMPOSE+=(-f "$DIR/compose.sire-real.yml"); fi
# Spec 050: con la marca `.sol-real` (la crea activar-sol-real.sh) se suma el worker de SOL (Chromium + Xvfb).
if [ -f "$DIR/.sol-real" ]; then COMPOSE+=(-f "$DIR/compose.sol-real.yml"); fi
RESPALDOS="${RESPALDOS:-/var/backups/contapp}"
# Salud de AquaGestión (otro sistema del mismo servidor): se comprueba antes y después de tocar algo compartido.
# `${AQUA_URL-…}` (sin dos puntos): una AQUA_URL vacía desactiva la comprobación (pruebas locales).
AQUA_URL="${AQUA_URL-https://189-11-179-9.sslip.io/api/salud}"

info() { printf '\033[1;34m[contapp]\033[0m %s\n' "$*"; }
falla() { printf '\033[1;31m[contapp] ERROR:\033[0m %s\n' "$*" >&2; exit 1; }

exigir_root() { [ "$(id -u)" -eq 0 ] || falla "ejecuta como root (o con sudo)"; }

# 200 en AquaGestión; sin AQUA_URL (prueba local) no comprueba nada.
salud_aquagestion() {
  [ -n "$AQUA_URL" ] || return 0
  local codigo
  codigo="$(curl -s -o /dev/null -m 10 -w '%{http_code}' "$AQUA_URL" || true)"
  [ "$codigo" = "200" ]
}
exigir_aquagestion() {
  if salud_aquagestion; then info "AquaGestión responde 200 ✔"; else falla "AquaGestión NO responde 200 en $AQUA_URL"; fi
}
