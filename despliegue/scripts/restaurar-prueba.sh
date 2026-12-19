#!/usr/bin/env bash
# Spec 048 (T4, CA-7): prueba de restauración en una base APARTE (contapp_restaurada); no toca la base de producción.
# Uso: sudo bash restaurar-prueba.sh /var/backups/contapp/pg-AAAAMMDD-HHMM.dump
set -euo pipefail
source "$(dirname "$0")/comun.sh"
exigir_root
dump="${1:-}"; [ -s "$dump" ] || falla "uso: restaurar-prueba.sh <pg-….dump>"
"${COMPOSE[@]}" exec -T postgres sh -c 'dropdb -U "$POSTGRES_USER" --if-exists contapp_restaurada && createdb -U "$POSTGRES_USER" contapp_restaurada'
"${COMPOSE[@]}" exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d contapp_restaurada --no-owner --role="$POSTGRES_USER"' < "$dump"
n="$("${COMPOSE[@]}" exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d contapp_restaurada -Atc "select count(*) from information_schema.tables where table_schema = '"'"'public'"'"'"')"
info "Restauración de prueba: $n tablas en contapp_restaurada"
"${COMPOSE[@]}" exec -T postgres sh -c 'dropdb -U "$POSTGRES_USER" contapp_restaurada'
[ "$n" -gt 10 ] || falla "la base restaurada tiene muy pocas tablas"
info "Prueba de restauración OK ✔ (la base de prueba se borró)"
