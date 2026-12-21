#!/usr/bin/env bash
# Spec 049: comprueba, sin credenciales, que el VPS llega a los servidores del SIRE de SUNAT (la IP de un datacenter puede estar bloqueada).
# Corre en un contenedor aparte con salida a internet; no toca ContApp ni AquaGestión. Uso: bash probar-sunat.sh
set -uo pipefail
source "$(dirname "$0")/comun.sh"
docker image inspect "contapp-app:$CONTAPP_VERSION" >/dev/null 2>&1 || falla "carga primero las imágenes (cargar-imagenes.sh)"
# HOSTS_SUNAT y HOSTS_INFORMATIVOS (si están definidas) cambian qué servidores se prueban.
docker run --rm --cap-drop ALL --security-opt no-new-privileges --memory 128m \
  ${HOSTS_SUNAT+-e HOSTS_SUNAT} ${HOSTS_INFORMATIVOS+-e HOSTS_INFORMATIVOS} \
  -v "$DIR/scripts/probar-sunat.mjs:/tmp/probar-sunat.mjs:ro" \
  "contapp-app:$CONTAPP_VERSION" node /tmp/probar-sunat.mjs
