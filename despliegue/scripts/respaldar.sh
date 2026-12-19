#!/usr/bin/env bash
# Spec 048 (T4): respaldo de ContApp en /var/backups/contapp (14 días): base de datos, archivos y llaves/env.
# NO toca los respaldos de AquaGestión. Uso: sudo bash respaldar.sh   (o desde cron)
set -euo pipefail
source "$(dirname "$0")/comun.sh"
exigir_root
umask 077
mkdir -p "$RESPALDOS"
sello="$(date -u +%Y%m%d-%H%M)"
"${COMPOSE[@]}" exec -T postgres sh -c 'pg_dump -Fc -U "$POSTGRES_USER" "$POSTGRES_DB"' > "$RESPALDOS/pg-$sello.dump"
docker run --rm --network none -v contapp_storage:/datos:ro "contapp-app:$CONTAPP_VERSION" tar czf - -C /datos . > "$RESPALDOS/archivos-$sello.tar.gz"
tar czf "$RESPALDOS/secretos-$sello.tar.gz" --exclude='*.example' -C "$DIR" secretos env
[ -s "$RESPALDOS/pg-$sello.dump" ] || falla "el volcado quedó vacío"
find "$RESPALDOS" -type f \( -name 'pg-*' -o -name 'archivos-*' -o -name 'secretos-*' \) -mtime +14 -delete
info "Respaldo $sello listo en $RESPALDOS ($(du -sh "$RESPALDOS" | cut -f1) en total)"
