#!/usr/bin/env bash
# Spec 050: prueba, sin salir a internet, que el navegador de la imagen contapp-app-sol arranca con ventana dentro de Xvfb.
# Uso: bash probar-navegador.sh
set -uo pipefail
source "$(dirname "$0")/comun.sh"
docker image inspect "contapp-app-sol:$CONTAPP_VERSION" >/dev/null 2>&1 || falla "carga primero las imágenes (la imagen contapp-app-sol)"
# --init: sin un init como PID 1, `xvfb-run` se queda esperando para siempre la señal de «listo» de Xvfb (colgaba 42 min en el CI).
# El `timeout` evita que una falla del navegador deje colgado el script.
timeout 120 docker run --rm --init --network none --cap-drop ALL --security-opt no-new-privileges --read-only --tmpfs /tmp:exec,size=512m --shm-size 512m -e HOME=/tmp \
  -v "$DIR/scripts/probar-navegador.mjs:/tmp/probar-navegador.mjs:ro" \
  "contapp-app-sol:$CONTAPP_VERSION" xvfb-run -a --server-args="-screen 0 1280x800x24 -nolisten tcp" node /tmp/probar-navegador.mjs
