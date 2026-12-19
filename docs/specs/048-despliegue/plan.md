# Plan 048 · Despliegue de la v0.1 en el VPS compartido

## Archivos
| Acción | Ruta | Para qué |
|---|---|---|
| crear | `despliegue/Dockerfile` | Dos imágenes: `app` (backend, worker y herramientas) y `web` (frontend); Node 24, `pnpm install --prod --filter` por destino para conservar la estructura del repo (fixtures y migraciones por ruta relativa) |
| crear | `despliegue/compose.produccion.yml` | 5 servicios, red interna, volúmenes, límites, healthchecks |
| crear | `despliegue/env/{postgres,backend,worker,frontend}.env.example` | Un archivo por proceso; sin valores reales |
| crear | `despliegue/caddy/contapp.caddy` | Bloque del sitio (un solo `reverse_proxy` a `127.0.0.1:3100`) |
| crear | `despliegue/scripts/*.sh` | `instalar-docker`, `generar-secretos`, `cargar-imagenes`, `activar-caddy`, `migrar`, `respaldar`, `actualizar`, `verificar` |
| crear | `.github/workflows/imagenes.yml` | `workflow_dispatch`: construye y entrega `contapp-imagenes.tar.gz` (P-1 a) |
| crear | `docs/guia/21-desplegar-en-vps.md` | Guía para Windows con WinSCP y comprobaciones |
| modificar | `apps/backend/src/…` | `GET /salud` público y sin BD |
| modificar | `.gitattributes`, `.dockerignore` | LF en `*.sh`, `*.yml`, `*.caddy`; excluir `.env`, `secrets/`, `storage/` |

## Contratos
- **Red:** `datos` (interna, sin salida a internet: postgres, redis, mailpit, backend, worker) y `web` (frontend, backend y Mailpit para su puerto 8025). Se publican `127.0.0.1:3100` (frontend) y `127.0.0.1:8025` (Mailpit). El backend escucha `4000` dentro de la red; el frontend lo alcanza con `BACKEND_URL=http://backend:4000`.
- **Next y rewrites:** `rewrites()` se resuelve en `next build`; `BACKEND_URL` va como `ARG` de la imagen del frontend, no solo como variable de ejecución.
- **Salud:** `GET /salud` → `200 {"estado":"ok"}` sin tocar la BD. Healthchecks: postgres (`pg_isready`), redis (`redis-cli ping`), backend (`/salud`), frontend (`/login`). El worker no expone HTTP: `restart: unless-stopped` y `verificar.sh` detecta si reinicia en bucle.
- **Variables clave:** `NODE_ENV=production`, `APP_ORIGIN=https://contapp.189-11-179-9.sslip.io`, `TRUST_PROXY=1` (solo el contenedor del frontend), `STORAGE=local`, `STORAGE_DIR=/datos/storage`, `KEY_PROVIDER=local`, `KEK_ID`, `TOTP_CLAVE` propia, `CORREO_PROVIDER=smtp` hacia Mailpit (`consola` no se admite en producción), `SIRE_CLIENT=mock`, `SOL_PORTAL=mock`, `RUC_CLIENT=mock`, `XML_PROVIDER=mock`, `SIRE_ESCRITURA=off`, `PERMITIR_ADAPTADORES_MOCK=1` (solo worker), `XML_SIMULADO_EN_REGLAS=1` (de momento solo hay XML simulado).
- **Volúmenes:** `pgdata` (PostgreSQL 17), `redisdata` (AOF), `storage` (XML/ZIP/archivos, rw en backend y worker), `./secretos` (solo lectura: pública al backend, privada solo al worker).
- **Límites:** postgres 1 GB; redis 256 MB (`maxmemory 200mb`, `noeviction`, AOF); frontend, backend y worker 768 MB cada uno; `cpus` total ≈ 1,5.
- **Herramientas:** servicio `herramientas` con `profiles: ["herramientas"]`, imagen con todo el workspace compilado (los CLI de `packages/db` leen archivos de `apps/backend`). Es el único que recibe `MIGRATIONS_DATABASE_URL` (superusuario).
- **Caddy:** `activar-caddy.sh`: copia de `/etc/caddy/Caddyfile` con fecha, agrega `import /etc/caddy/sitios/*.caddy` solo si falta, `caddy validate`, `systemctl reload caddy`, comprueba `https://189-11-179-9.sslip.io/api/salud` (200) y la URL de ContApp; si algo falla, restaura y recarga. Incluye `flush_interval -1` para el SSE de `/api/jobs/stream`.

## Decisiones
- Docker y no instalación nativa — PostgreSQL 17 no convive con el 16 del servidor y no se toca el Node 22 de AquaGestión.
- Compilar fuera del VPS — `next build` agota la RAM compartida; el VPS solo carga imágenes.
- Backend y worker con `.env` separados — el backend se niega a arrancar si ve la llave privada (009 D10, H-007b-3).
- Sin `db:seed` en el servidor — trae usuarios con contraseña pública de desarrollo.
- Caddy solo con `import` — `primera-instalacion.sh` de AquaGestión sobrescribe el Caddyfile; ContApp no depende de él.
- Mocks explícitos — el worker en producción solo arranca con `PERMITIR_ADAPTADORES_MOCK=1` y deja un aviso en el log.

## Riesgos
- **Docker/UFW:** `-p` saltaría el firewall; se verifica con `ss -tlnp` que nada de ContApp escuche fuera de `127.0.0.1` (CA-2).
- **RAM/CPU compartidas:** límites + `verificar.sh` mide antes y después; si AquaGestión se degrada, se baja el worker primero.
- **Paquete `resolute` de Docker:** puede no existir aún; T9 prueba el repositorio oficial y cae a `docker.io`.
- **WinSCP:** modo texto convierte fin de línea; la guía exige modo binario y `scripts` valida con `bash -n`.
- **Pérdida de la llave privada:** las credenciales cifradas quedarían irrecuperables; el respaldo incluye `secretos/` y P-5 lo recuerda.
- **Registro público abierto (P-3)** y **correo por consola (P-2)** como exposición/usabilidad de la prueba.
