#!/usr/bin/env bash
# Spec 050: enciende (o apaga con --desactivar) el ENVÍO del archivo de reemplazo a SUNAT (SIRE_ESCRITURA=http) en backend y worker.
# Es la única conexión que ESCRIBE: lo enviado reemplaza lo que SUNAT tiene y no se puede deshacer. Además de esto, el super-admin debe encender
# la bandera «Envío a SUNAT» del estudio en /admin (doble interruptor, 032) y quien envíe necesita el permiso `sire.enviar` y el segundo factor.
# Uso: sudo bash activar-envio.sh | sudo bash activar-envio.sh --desactivar
set -euo pipefail
source "$(dirname "$0")/comun.sh"
exigir_root
accion="${1:-activar}"

fijar() { if grep -q "^$2=" "$1"; then sed -i "s|^$2=.*|$2=$3|" "$1"; else printf '%s=%s\n' "$2" "$3" >> "$1"; fi; }
copia_env() {
  local sello; sello="$(date -u +%Y%m%d-%H%M%S)"
  umask 077
  mkdir -p "$DIR/env-copias" && chmod 700 "$DIR/env-copias"
  cp -p "$DIR/env/backend.env" "$DIR/env-copias/backend.env.$sello"
  cp -p "$DIR/env/worker.env" "$DIR/env-copias/worker.env.$sello"
}

[ -f env/worker.env ] && [ -f env/backend.env ] || falla "no existen env/worker.env y env/backend.env"
exigir_aquagestion

case "$accion" in
  --desactivar)
    copia_env
    fijar env/worker.env SIRE_ESCRITURA off
    fijar env/backend.env SIRE_ESCRITURA off
    "${COMPOSE[@]}" up -d --wait backend worker
    exigir_aquagestion
    info "Envío a SUNAT APAGADO (SIRE_ESCRITURA=off)."
    ;;
  activar)
    [ -f "$DIR/.sire-real" ] && grep -q "^SIRE_CLIENT=http" env/worker.env \
      || falla "primero enciende la lectura real del SIRE (activar-sire-real.sh): el envío usa el mismo token"
    cat <<'AVISO'

  ⚠  ENVÍO A SUNAT
     Lo que se envíe REEMPLAZA lo que SUNAT tiene para ese RUC y periodo, y no se puede deshacer.
     Úsalo solo con un RUC propio (o con autorización escrita del titular) y un periodo que controles.
     No enciende el envío para nadie por sí solo: falta la bandera del estudio en /admin.

AVISO
    read -r -p "Escribe ENVIAR para continuar: " r
    [ "$r" = "ENVIAR" ] || falla "cancelado"
    copia_env
    fijar env/worker.env SIRE_ESCRITURA http
    fijar env/backend.env SIRE_ESCRITURA http
    "${COMPOSE[@]}" up -d --wait backend worker
    exigir_aquagestion
    info "SIRE_ESCRITURA=http en backend y worker."
    info "Falta (desde la app): 1) /admin → estudios → encender «Envío a SUNAT» del estudio; 2) quien envía debe tener el permiso «sire.enviar» (Dueño y Administrador lo traen) y haber verificado el segundo factor."
    info "Para apagarlo: sudo bash scripts/activar-envio.sh --desactivar"
    ;;
  *) falla "uso: activar-envio.sh [--desactivar]" ;;
esac
