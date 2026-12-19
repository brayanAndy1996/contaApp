#!/usr/bin/env bash
# Spec 050: enciende (o apaga con --desactivar) la entrada REAL a SOL: verificación de la clave SOL y, cuando exista la «puerta», el buzón.
# Hace: comprueba memoria, navegador (Chromium + Xvfb) y que el VPS llega a SOL → copia fechada de env/ → SOL_PORTAL=playwright en backend y worker,
# el worker principal deja de consumir la cola `sol` (WORKER_COLAS) → crea env/worker-sol.env y la marca `.sol-real` → levanta `worker-sol`.
# NO abre el buzón real: eso exige SOL_PUERTA_BUZON (acta de la prueba «puerta»); sin ella el buzón responde `no_disponible`.
# Uso: sudo bash activar-sol-real.sh [--forzar]       (encender; --forzar omite el chequeo de memoria)
#      sudo bash activar-sol-real.sh --desactivar     (volver a mock)
set -euo pipefail
source "$(dirname "$0")/comun.sh"
exigir_root
accion="${1:-activar}"
COLAS_PRINCIPAL="sire,xml,archivos,programados,notificaciones"
MIN_MEMORIA_MB="${MIN_MEMORIA_MB:-2500}"

fijar() { # archivo clave valor
  if grep -q "^$2=" "$1"; then sed -i "s|^$2=.*|$2=$3|" "$1"; else printf '%s=%s\n' "$2" "$3" >> "$1"; fi
}
copia_env() {
  local sello; sello="$(date -u +%Y%m%d-%H%M%S)"
  umask 077
  mkdir -p "$DIR/env-copias" && chmod 700 "$DIR/env-copias"
  cp -p "$DIR/env/backend.env" "$DIR/env-copias/backend.env.$sello"
  cp -p "$DIR/env/worker.env" "$DIR/env-copias/worker.env.$sello"
  info "Copia de los env en env-copias/ ($sello)"
}

exigir_aquagestion
[ -f env/worker.env ] && [ -f env/backend.env ] || falla "no existen env/worker.env y env/backend.env (generar-secretos.sh primero)"

case "$accion" in
  --desactivar)
    copia_env
    fijar env/worker.env SOL_PORTAL mock
    fijar env/backend.env SOL_PORTAL mock
    sed -i '/^WORKER_COLAS=/d' env/worker.env
    rm -f "$DIR/.sol-real"
    source "$DIR/scripts/comun.sh"   # reevalúa COMPOSE sin la marca
    "${COMPOSE[@]}" up -d --wait --remove-orphans backend worker
    exigir_aquagestion
    info "SOL en modo simulado (mock). El worker de SOL se detuvo y se quitó."
    ;;
  activar|--forzar)
    disponible_mb="$(awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo 2>/dev/null || echo 0)"
    if [ "$accion" != "--forzar" ] && [ "${disponible_mb:-0}" -lt "$MIN_MEMORIA_MB" ]; then
      falla "solo hay ${disponible_mb} MB de memoria disponible (el worker de SOL necesita ~1,3 GB y el servidor se comparte con AquaGestión; mínimo recomendado ${MIN_MEMORIA_MB} MB). Si estás seguro: --forzar"
    fi
    docker image inspect "contapp-app-sol:$CONTAPP_VERSION" >/dev/null 2>&1 || falla "falta la imagen contapp-app-sol:$CONTAPP_VERSION (súbela con el paquete nuevo de «Imágenes» y cárgala con cargar-imagenes.sh)"

    info "Paso 1/4: ¿arranca el navegador con ventana en Xvfb?"
    bash "$DIR/scripts/probar-navegador.sh" || falla "el navegador de la imagen no arrancó; no se cambió nada"
    info "Paso 2/4: ¿llega el VPS al portal SOL?"
    HOSTS_SUNAT="https://e-menu.sunat.gob.pe/" HOSTS_INFORMATIVOS="" bash "$DIR/scripts/probar-sunat.sh" \
      || falla "el VPS no llega a SOL (¿bloqueo de IP o de región?); no se cambió nada"

    copia_env
    fijar env/worker.env SOL_PORTAL playwright
    fijar env/backend.env SOL_PORTAL playwright
    fijar env/worker.env WORKER_COLAS "$COLAS_PRINCIPAL"
    if [ ! -f env/worker-sol.env ]; then install -m 600 env/worker-sol.env.example env/worker-sol.env; fi
    touch "$DIR/.sol-real"
    source "$DIR/scripts/comun.sh"   # reevalúa COMPOSE con la marca

    info "Paso 3/4: recreando backend y worker, y levantando worker-sol"
    "${COMPOSE[@]}" up -d --wait backend worker
    "${COMPOSE[@]}" up -d worker-sol
    sleep 12
    "${COMPOSE[@]}" logs --no-color --tail 40 worker-sol | grep -q "Worker iniciado" || { "${COMPOSE[@]}" logs --no-color --tail 40 worker-sol | sed 's/^/  /'; falla "worker-sol no llegó a «Worker iniciado»"; }
    info "Paso 4/4: comprobaciones"
    exigir_aquagestion
    bash "$DIR/scripts/verificar.sh"
    info "SOL real ENCENDIDO: la clave SOL se verifica contra SOL. El buzón sigue en no_disponible hasta tener SOL_PUERTA_BUZON (guía 21, sección 13)."
    ;;
  *) falla "uso: activar-sol-real.sh [--forzar | --desactivar]" ;;
esac
