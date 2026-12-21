#!/usr/bin/env bash
# Spec 048 (T4, CA-2/CA-3/CA-8): solo lectura. Estado de ContApp, puertos expuestos, memoria y salud de AquaGestión.
set -uo pipefail
source "$(dirname "$0")/comun.sh"
fallos=0
ok() { printf '  ✔ %s\n' "$*"; }
mal() { printf '  ✘ %s\n' "$*"; fallos=$((fallos+1)); }

info "Contenedores de ContApp"
"${COMPOSE[@]}" ps --format '  {{.Service}}: {{.State}} {{.Health}}' || mal "docker compose ps falló"
# El worker no expone HTTP: su Health va vacío y solo se exige que esté en `running` (un bucle de reinicios sale como `restarting`).
malos="$("${COMPOSE[@]}" ps --format '{{.Service}} {{.State}} {{.Health}}' | awk '$1 != "herramientas" && ($2 != "running" || $3 == "unhealthy" || $3 == "starting")')"
if [ -n "$malos" ]; then mal "servicios que no están en ejecución o sanos: $malos"; else ok "servicios en ejecución"; fi

info "Puertos publicados (solo deben ser 127.0.0.1)"
expuestos="$(docker ps --filter "label=com.docker.compose.project=contapp" --format '{{.Ports}}' | tr ',' '\n' | grep -E '(0\.0\.0\.0|\[::\]):[0-9]+->' || true)"
if [ -n "$expuestos" ]; then mal "puertos expuestos fuera de 127.0.0.1: $expuestos"; else ok "ningún puerto de ContApp escucha fuera de 127.0.0.1"; fi
if command -v ss >/dev/null; then
  for p in 3000 5432 6379; do
    if ss -tln 2>/dev/null | awk '{print $4}' | grep -qE "^(0\.0\.0\.0|\*|\[::\]):$p$" && docker ps --format '{{.Ports}}' | grep -q ":$p->"; then mal "ContApp publicó el puerto $p"; fi
  done
fi

info "Memoria"
docker stats --no-stream --format '  {{.Name}}: {{.MemUsage}} ({{.CPUPerc}})' $("${COMPOSE[@]}" ps -q 2>/dev/null) 2>/dev/null || true
command -v free >/dev/null && free -h | sed 's/^/  /'

info "AquaGestión"
if [ -z "$AQUA_URL" ]; then ok "no se comprueba (AQUA_URL vacía)"; elif salud_aquagestion; then ok "responde 200"; else mal "NO responde 200 en $AQUA_URL"; fi

[ "$fallos" -eq 0 ] && info "Todo en orden ✔" || { printf '\033[1;31m[contapp] %s comprobación(es) fallaron\033[0m\n' "$fallos" >&2; exit 1; }
