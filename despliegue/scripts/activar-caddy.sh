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
# Las rutas y el usuario se pueden cambiar por variable solo para probar el script fuera del servidor.
CADDYFILE="${CADDYFILE:-/etc/caddy/Caddyfile}"
SITIOS="${SITIOS:-/etc/caddy/sitios}"
IMPORT="import $SITIOS/*.caddy"
[ -f "$CADDYFILE" ] || falla "no existe $CADDYFILE"
exigir_aquagestion

copia="$CADDYFILE.antes-de-contapp.$(date -u +%Y%m%d-%H%M%S)"
cp -p "$CADDYFILE" "$copia"
mkdir -p "$SITIOS"
nuevo=0; [ -f "$SITIOS/contapp.caddy" ] || nuevo=1
if [ "$nuevo" -eq 0 ]; then cp -p "$SITIOS/contapp.caddy" "$copia.sitio"; fi

# Usuario con el que corre el Caddy REAL (el del servicio systemd; por defecto `caddy`). Un `caddy validate` hecho como root crea los
# archivos de log del sitio con dueño root y el servicio no puede abrirlos después (visto en el VPS: «permission denied» en el reload).
usuario_caddy="${CADDY_USUARIO:-$(systemctl show -p User --value caddy 2>/dev/null || true)}"; usuario_caddy="${usuario_caddy:-caddy}"
grupo_caddy="$(id -gn "$usuario_caddy" 2>/dev/null || true)"
[ -n "$grupo_caddy" ] || falla "no existe el usuario del servicio Caddy ($usuario_caddy)"
LOG_CONTAPP="${LOG_CONTAPP:-/var/log/caddy/contapp.log}"

# Deja el log de ContApp listo para el servicio: existe, es de caddy y tiene permisos 600. También corrige lo que un validate como
# root haya dejado con otro dueño. No toca los demás archivos de /var/log/caddy (los de AquaGestión).
preparar_log() {
  if [ ! -d "$(dirname "$LOG_CONTAPP")" ]; then install -d -o "$usuario_caddy" -g "$grupo_caddy" -m 755 "$(dirname "$LOG_CONTAPP")"; fi
  if [ ! -e "$LOG_CONTAPP" ]; then install -o "$usuario_caddy" -g "$grupo_caddy" -m 600 /dev/null "$LOG_CONTAPP"; fi
  chown "$usuario_caddy:$grupo_caddy" "$LOG_CONTAPP"
  chmod 600 "$LOG_CONTAPP"
  # Archivos rotados o temporales de este sitio que hubiera creado root.
  find "$(dirname "$LOG_CONTAPP")" -maxdepth 1 -name 'contapp*' -user root -exec chown "$usuario_caddy:$grupo_caddy" {} + 2>/dev/null || true
}

# `caddy validate` primero como el usuario del servicio: así no puede crear archivos con dueño root. Si eso falla por el cambio de
# usuario (permisos, HOME), reintenta como root y corrige los dueños después: solo se da por inválida la configuración si fallan los dos.
validar_caddy() {
  local home_caddy rc=1
  home_caddy="$(getent passwd "$usuario_caddy" | cut -d: -f6)"
  preparar_log
  if command -v runuser >/dev/null 2>&1 && [ -n "$home_caddy" ] &&
     runuser -u "$usuario_caddy" -- env HOME="$home_caddy" caddy validate --config "$CADDYFILE" >/dev/null 2>&1; then
    rc=0
  elif caddy validate --config "$CADDYFILE" >/dev/null 2>&1; then
    rc=0
  fi
  preparar_log
  return "$rc"
}

revertir() {
  info "Revirtiendo: restaurando $CADDYFILE"
  cp -p "$copia" "$CADDYFILE"
  if [ "$nuevo" -eq 1 ]; then rm -f "$SITIOS/contapp.caddy"; else cp -p "$copia.sitio" "$SITIOS/contapp.caddy"; fi
  if validar_caddy; then systemctl reload caddy || true; fi
  falla "no se activó ContApp; Caddy quedó como estaba (copia: $copia)"
}
# Ctrl-C o cierre de la terminal a mitad de camino también restauran.
trap revertir INT TERM HUP

anadir_import() { grep -qxF "$IMPORT" "$CADDYFILE" || printf '\n# ContApp (spec 048): sitios adicionales\n%s\n' "$IMPORT" >> "$CADDYFILE"; }
escribir_sitio() { sed "s|contapp.189-11-179-9.sslip.io|$dominio|g" "$DIR/caddy/contapp.caddy" > "$SITIOS/contapp.caddy" && chmod 644 "$SITIOS/contapp.caddy"; }

# Cadena con && / ||: set -e no corta a medias y siempre se llega a la reversión si algo falla.
listo=0
{ anadir_import && escribir_sitio && validar_caddy && systemctl reload caddy && sleep 3 && salud_aquagestion; } && listo=1 || listo=0
if [ "$listo" -ne 1 ]; then
  caddy validate --config "$CADDYFILE" 2>&1 | tail -5 || true
  preparar_log
  revertir
fi
trap - INT TERM HUP
info "Caddy recargado y AquaGestión responde 200 ✔"
info "ContApp: https://$dominio (el certificado puede tardar unos segundos en emitirse; si falla, mira: journalctl -u caddy -n 30)"
