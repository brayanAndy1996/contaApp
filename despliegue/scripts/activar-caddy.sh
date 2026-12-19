#!/usr/bin/env bash
# Spec 048 (T4, CA-4): agrega ContApp al Caddy existente SIN reemplazar el Caddyfile ni reiniciar Caddy.
# Hace: copia fechada del Caddyfile → agrega UNA línea `import /etc/caddy/sitios/*.caddy` si falta → copia caddy/contapp.caddy →
# `caddy validate` → `systemctl reload caddy` → comprueba AquaGestión y ContApp. Si algo falla, restaura y recarga.
# Uso: sudo bash activar-caddy.sh [dominio]
set -euo pipefail
source "$(dirname "$0")/comun.sh"
exigir_root
dominio="${1:-contapp.189-11-179-9.sslip.io}"
[[ "$dominio" =~ ^[a-z0-9.-]+$ ]] || falla "dominio inválido"
CADDYFILE=/etc/caddy/Caddyfile
SITIOS=/etc/caddy/sitios
IMPORT='import /etc/caddy/sitios/*.caddy'
[ -f "$CADDYFILE" ] || falla "no existe $CADDYFILE"
exigir_aquagestion

copia="$CADDYFILE.antes-de-contapp.$(date -u +%Y%m%d-%H%M%S)"
cp -p "$CADDYFILE" "$copia"
mkdir -p "$SITIOS"
nuevo=0; [ -f "$SITIOS/contapp.caddy" ] || nuevo=1
if [ "$nuevo" -eq 0 ]; then cp -p "$SITIOS/contapp.caddy" "$copia.sitio"; fi

revertir() {
  info "Revirtiendo: restaurando $CADDYFILE"
  cp -p "$copia" "$CADDYFILE"
  if [ "$nuevo" -eq 1 ]; then rm -f "$SITIOS/contapp.caddy"; else cp -p "$copia.sitio" "$SITIOS/contapp.caddy"; fi
  if caddy validate --config "$CADDYFILE" >/dev/null 2>&1; then systemctl reload caddy || true; fi
  falla "no se activó ContApp; Caddy quedó como estaba (copia: $copia)"
}
# Ctrl-C o cierre de la terminal a mitad de camino también restauran.
trap revertir INT TERM HUP

anadir_import() { grep -qxF "$IMPORT" "$CADDYFILE" || printf '\n# ContApp (spec 048): sitios adicionales\n%s\n' "$IMPORT" >> "$CADDYFILE"; }
escribir_sitio() { sed "s|contapp.189-11-179-9.sslip.io|$dominio|g" "$DIR/caddy/contapp.caddy" > "$SITIOS/contapp.caddy" && chmod 644 "$SITIOS/contapp.caddy"; }
validar() { caddy validate --config "$CADDYFILE" >/dev/null 2>&1; }

# Cadena con && / ||: set -e no corta a medias y siempre se llega a la reversión si algo falla.
listo=0
{ anadir_import && escribir_sitio && validar && systemctl reload caddy && sleep 3 && salud_aquagestion; } && listo=1 || listo=0
if [ "$listo" -ne 1 ]; then
  caddy validate --config "$CADDYFILE" 2>&1 | tail -5 || true
  revertir
fi
trap - INT TERM HUP
info "Caddy recargado y AquaGestión responde 200 ✔"
info "ContApp: https://$dominio (el certificado puede tardar unos segundos en emitirse; si falla, mira: journalctl -u caddy -n 30)"
