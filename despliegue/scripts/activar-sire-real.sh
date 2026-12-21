#!/usr/bin/env bash
# Spec 049: enciende (o apaga con --desactivar) la LECTURA real del SIRE en el worker. No enciende el envío a SUNAT (SIRE_ESCRITURA sigue `off`).
# Hace: comprueba que el VPS llega a SUNAT → copia fechada de env/ → SIRE_CLIENT=http en el worker y XML_SIMULADO_EN_REGLAS=0 en backend y worker
# → crea la marca `.sire-real` (comun.sh suma entonces compose.sire-real.yml: red con salida solo para el worker) → recrea backend y worker.
# Uso: sudo bash activar-sire-real.sh           (encender)      sudo bash activar-sire-real.sh --desactivar   (volver a mock)
set -euo pipefail
source "$(dirname "$0")/comun.sh"
exigir_root
accion="${1:-activar}"

# Fija CLAVE=valor en un env (reemplaza la línea o la agrega); no imprime el contenido del archivo.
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
    fijar env/worker.env SIRE_CLIENT mock
    rm -f "$DIR/.sire-real"
    source "$DIR/scripts/comun.sh"   # reevalúa COMPOSE sin la marca
    "${COMPOSE[@]}" up -d --wait --remove-orphans backend worker
    exigir_aquagestion
    info "SIRE en modo simulado (mock). El worker volvió a la red sin salida."
    ;;
  activar)
    info "Paso 1/3: ¿llega el VPS a los servidores del SIRE?"
    bash "$DIR/scripts/probar-sunat.sh" || falla "el VPS no llega a SUNAT; no se cambió nada. Un bloqueo de IP no se arregla con configuración."
    copia_env
    fijar env/worker.env SIRE_CLIENT http
    fijar env/worker.env XML_SIMULADO_EN_REGLAS 0
    fijar env/backend.env XML_SIMULADO_EN_REGLAS 0
    touch "$DIR/.sire-real"
    source "$DIR/scripts/comun.sh"   # reevalúa COMPOSE con la marca
    info "Paso 2/3: recreando backend y worker"
    "${COMPOSE[@]}" up -d --wait backend worker
    info "Paso 3/3: comprobaciones"
    exigir_aquagestion
    bash "$DIR/scripts/verificar.sh"
    info "SIRE real ENCENDIDO (solo lectura). El envío a SUNAT sigue apagado (SIRE_ESCRITURA=off)."
    ;;
  *) falla "uso: activar-sire-real.sh [--desactivar]" ;;
esac
