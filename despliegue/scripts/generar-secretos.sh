#!/usr/bin/env bash
# Spec 048 (T4): crea env/*.env a partir de los .example con contraseñas aleatorias y el par de llaves de cifrado.
# No pisa lo existente y no imprime ningún secreto. Requiere las imágenes cargadas (la llave se genera con `kek:generar`).
# Uso: bash generar-secretos.sh [dominio]      p. ej. contapp.189-11-179-9.sslip.io
set -euo pipefail
source "$(dirname "$0")/comun.sh"
dominio="${1:-contapp.189-11-179-9.sslip.io}"
[[ "$dominio" =~ ^[a-z0-9.-]+$ ]] || falla "dominio inválido"
umask 077

alea() { openssl rand -hex 24; }
if [ -e env/backend.env ] || [ -e env/worker.env ]; then
  info "Ya existen archivos en env/: no se reescriben (borra a mano los que quieras regenerar)."
else
  PG="$(alea)"; APP="$(alea)"; RD="$(alea)"; TOTP="1:$(openssl rand -base64 32)"
  for f in postgres redis backend worker herramientas; do
    sed -e "s|__CLAVE_POSTGRES__|$PG|g" -e "s|__CLAVE_APP__|$APP|g" -e "s|__CLAVE_REDIS__|$RD|g" \
        -e "s|__TOTP_CLAVE__|$TOTP|g" -e "s|contapp.189-11-179-9.sslip.io|$dominio|g" \
        "env/$f.env.example" > "env/$f.env"
    chmod 600 "env/$f.env"
  done
  info "env/*.env creados (permisos 600)."
fi

mkdir -p secretos
if [ -e secretos/kek-private.pem ]; then
  info "Las llaves ya existen: no se tocan."
else
  # Como `node` (uid 1000) para que el worker las lea; la privada queda 600.
  chown 1000:1000 secretos; chmod 700 secretos
  docker run --rm --network none -v "$DIR/secretos:/secretos" "contapp-app:$CONTAPP_VERSION" \
    node packages/crypto/dist/cli/kek-generar.js --salida /secretos
fi
chmod 700 secretos; chmod 600 secretos/kek-private.pem
info "Listo. GUARDA una copia de secretos/ y env/ fuera del servidor (sin la llave privada las credenciales cifradas no se recuperan)."
