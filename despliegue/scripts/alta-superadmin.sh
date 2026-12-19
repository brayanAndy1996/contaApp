#!/usr/bin/env bash
# Spec 048 (T4): crea el super-admin de la plataforma (no usa el seed). La contraseña se pide sin eco y viaja por tubería.
# Uso: bash alta-superadmin.sh correo@dominio "Nombre"
set -euo pipefail
source "$(dirname "$0")/comun.sh"
correo="${1:-}"; nombre="${2:-Administrador}"
[ -n "$correo" ] || falla 'uso: alta-superadmin.sh correo@dominio "Nombre"'
read -r -s -p "Contraseña (12+ caracteres, no común): " c1; echo
read -r -s -p "Repite la contraseña: " c2; echo
[ "$c1" = "$c2" ] || falla "no coinciden"
printf '%s' "$c1" | "${COMPOSE[@]}" --profile herramientas run --rm -T herramientas \
  node packages/db/dist/cli/plataforma-alta.js --correo "$correo" --nombre "$nombre"
info "Super-admin creado. Al entrar por primera vez deberás activar la verificación en dos pasos."
