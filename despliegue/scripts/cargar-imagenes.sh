#!/usr/bin/env bash
# Spec 048 (T4): carga las imágenes que entrega el workflow «Imágenes» (contapp-imagenes.tar.gz).
# Uso: bash cargar-imagenes.sh /opt/contapp/contapp-imagenes.tar.gz
set -euo pipefail
source "$(dirname "$0")/comun.sh"
archivo="${1:-}"
[ -f "$archivo" ] || falla "uso: cargar-imagenes.sh <contapp-imagenes.tar.gz>"
if [ -f "$archivo.sha256" ]; then
  info "Verificando SHA-256…"
  (cd "$(dirname "$archivo")" && sha256sum -c "$(basename "$archivo").sha256") || falla "el archivo llegó dañado: súbelo de nuevo en modo binario"
fi
gunzip -c "$archivo" | docker load
docker image inspect "contapp-app:$CONTAPP_VERSION" "contapp-web:$CONTAPP_VERSION" >/dev/null \
  || falla "el archivo no trae contapp-app:$CONTAPP_VERSION y contapp-web:$CONTAPP_VERSION"
info "Imágenes cargadas ✔"
