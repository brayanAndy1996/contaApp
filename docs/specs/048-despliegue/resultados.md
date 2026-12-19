# Resultados 048 · evidencia (T1–T7)

Entorno: sandbox con Docker 29.9.3 (sin iptables), Node 22 fuera y Node 24 dentro de las imágenes. Imágenes construidas con `despliegue/Dockerfile` (más una capa solo de prueba para el proxy del sandbox).

| CA | Resultado | Evidencia |
|---|---|---|
| CA-1 | cumplido en local | `generar-secretos` → `migrar` → `alta-superadmin` → `up -d --wait`: 6 servicios sanos; `GET /login` 200, `GET /api/salud` 200 por `127.0.0.1:3100`; login del super-admin por `/api/auth/login` 200; Mailpit 200 en `127.0.0.1:8025`; el worker registra «Worker iniciado» y el aviso de mocks |
| CA-2 | cumplido en local | `verificar.sh`: ningún puerto de ContApp escucha fuera de `127.0.0.1` |
| CA-3 | cumplido en local | `docker stats` en reposo: backend 89 MB, frontend 53 MB, postgres 41 MB, redis 4 MB, mailpit 6 MB (límites 768 MB / 768 MB / 1 GB / 256 MB / 128 MB) |
| CA-4 | cumplido en simulación | Con `caddy` y `systemctl` simulados: caso feliz, segunda corrida sin duplicar el `import`, validación fallida → Caddyfile idéntico al original, AquaGestión caída → no modifica nada. Falta la prueba con el Caddy real (T9) |
| CA-5 | cumplido | `env/*.env` con permisos 600 e ignorados por git; el backend arranca sin `KEK_PRIVATE_KEY_PATH`; la privada solo se monta en el worker |
| CA-6 | cumplido en local | `migrar.sh` (incluye la 0059 como superusuario y la colación ICU) y `alta-superadmin.sh` sin seed |
| CA-7 | cumplido en local | `respaldar.sh` + `restaurar-prueba.sh`: 71 tablas en la base restaurada |
| CA-8 | pendiente de T9 | requiere el VPS |
| CA-9 | cumplido | `.gitattributes` fuerza LF en `despliegue/**`, `*.sh`, `*.caddy`; la guía exige modo binario y trae el comprobador de `\r` |

Pruebas del repo: `apps/backend` 145 archivos / 1823 pruebas en verde; `salud.spec.ts` (3) y `rutas.spec.ts` incluidas.

Defectos encontrados y corregidos durante la prueba: Redis con `cap_drop` no podía escribir el AOF (se arranca como `redis`); el CMD del frontend apuntaba a un `next` inexistente; `zod` faltaba en las dependencias de producción del worker; `tar` con opciones tras los argumentos (`respaldar.sh`); la reversión de `activar-caddy.sh` no se alcanzaba bajo `set -e`; Mailpit no se publicaba desde una red interna.

## Primera corrida del workflow «Imágenes» en GitHub (2026-12-19, sobre `main`)
Construcción de las dos imágenes y arranque del Compose: bien (los 6 servicios sanos, `/api/salud` 200). Falló solo `verificar.sh`: marcaba al worker como «no sano» porque no tiene healthcheck y su `Health` va vacío (la expresión exigía el texto exacto `running`). Corregido con una comprobación por estado (`restarting`, `unhealthy` o `starting` fallan; el worker solo debe estar en `running`).
