# Spec 048 · Despliegue de la v0.1 en el VPS compartido (Docker Compose)

Estado: en curso (aprobada por el usuario el 2026-12-19: tareas T1–T6 y P-1 a P-5 con la recomendación)
Nivel de riesgo: C — no toca montos ni lógica, pero maneja secretos y comparte servidor con otro sistema; se pide una revisión de seguridad del arquitecto (T8) en lugar de ronda adversarial completa
Cubre: RNF-006, RNF-060, RNF-061, RNF-081, RNF-085 · sin RF/HU (infraestructura)

## Objetivo
Subir la v0.1 de ContApp al VPS Hostinger (KVM 2: 2 vCPU, 8 GB, Ubuntu 26.04, IP 189.11.179.9) para que un tercero la pruebe, **sin interrumpir a AquaGestión**, que ya corre ahí. Las pruebas de contrato con SUNAT real quedan fuera: la v0.1 va con adaptadores `mock`.

## Decisiones ya tomadas por el usuario (2026-12-18)
- **Dominio:** `contapp.189-11-179-9.sslip.io` (suposición sobre sslip.io: se comprueba al emitir el certificado; si falla, T9 lo reporta).
- **Docker:** se autoriza instalar Docker Engine y el plugin Compose en el VPS.
- **Transferencia de archivos:** el usuario sube todo con WinSCP; no hay `git` en el flujo de ContApp.

## Alcance
- Carpeta `despliegue/` en el repo, lista para subir con WinSCP a `/opt/contapp`: `compose.produccion.yml`, Dockerfile multi-etapa (`frontend`, `backend`, `worker`, `herramientas`), `env/*.example` (un archivo por proceso), bloque de Caddy, scripts (`.sh`, fin de línea LF) y guía paso a paso para Windows.
- Servicios: PostgreSQL 17, Redis 7, Mailpit, backend, worker (sin cola `sol` real), frontend. Solo se publican `127.0.0.1:3100` (frontend) y `127.0.0.1:8025` (bandeja de Mailpit, por túnel SSH); el backend se alcanza por el proxy `/api/*` de Next dentro de la red de Compose.
- Límites de memoria y CPU por servicio (total ≤ 4 GB de RAM y ≤ 1,5 CPU).
- Integración con el Caddy existente **sin reemplazar el Caddyfile**: una línea `import` y un archivo `sitios/contapp.caddy`, con validación, `reload` y reversión automática.
- Migraciones y alta del super-admin con contenedor de herramientas. Sin `db:seed`.
- Llaves de cifrado (`kek:generar`): la pública solo en el backend, la privada solo en el worker.
- Respaldos diarios (`pg_dump`, almacenamiento de archivos y llaves) en `/var/backups/contapp`, 14 días.
- Ruta de salud `GET /salud` en el backend (público, sin BD) para el healthcheck.
- Flujo de actualización por script (cargar imágenes → respaldar → migrar → reiniciar solo ContApp).

## Fuera de alcance
- Chromium/Xvfb y `SOL_PORTAL=playwright`, `SIRE_CLIENT=http`, `SIRE_ESCRITURA=http` (otra spec tras probar la IP de Campinas contra SUNAT).
- Adaptadores S3 y KMS, CI/CD automático hacia el VPS, dominio propio, endurecimiento del SSH y copias externas del VPS (pendientes del servidor, no de ContApp).
- Tocar `/opt/aquagestion`, su base, su servicio o su Caddyfile más allá de la línea `import`.

## Criterios de aceptación
- [ ] CA-1: Con Docker, `docker compose -f despliegue/compose.produccion.yml up -d --wait` deja los 5 servicios sanos y `GET /login` y `GET /api/salud` responden 200 por el puerto 3100.
- [ ] CA-2: ContApp solo publica `127.0.0.1:3100` y `127.0.0.1:8025`. No usa 22, 80, 443, 3000, 5432 ni 6379 del host, y PostgreSQL 17 y Redis 7 no son alcanzables desde fuera de la red de Compose.
- [ ] CA-3: Cada servicio tiene límites de memoria y CPU; `docker stats` no los supera en el recorrido de humo.
- [ ] CA-4: `activar-caddy.sh` agrega el `import` una sola vez, valida, hace `reload` (nunca `restart`) y, si la validación o la salud de AquaGestión fallan, restaura la copia y recarga.
- [ ] CA-5: Los `.env` de producción son por proceso y con permisos 600; ningún secreto está en el repo ni en las imágenes; el backend arranca sin `KEK_PRIVATE_KEY_PATH` y el worker la tiene montada solo de lectura.
- [ ] CA-6: Tras `migrar` y `plataforma-alta` el super-admin entra a `/admin` (con 2FA). No se cargó ningún dato del seed.
- [ ] CA-7: `respaldar.sh` genera el volcado y se restaura en una base vacía de prueba (T7), con el resultado documentado.
- [ ] CA-8: `actualizar.sh` conserva datos y llaves; AquaGestión sigue respondiendo 200 en `https://189-11-179-9.sslip.io/api/salud` antes y después de cada paso de la guía.
- [ ] CA-9: Los scripts y archivos de texto llegan con LF tras WinSCP en modo binario (`.gitattributes` fuerza LF); la guía lo advierte.
- [ ] Casos reales aplicables: ninguno

## Dependencias
- Specs: 019 (imágenes `postgres:17` y `redis:7`), 002 (roles y migración 0059 como superusuario), 003 (`kek:generar`), 009 (flags de mocks en producción), 029 (`TOTP_CLAVE`).
- Externas: instalar Docker en Ubuntu 26.04 (comprobar que exista el repositorio para `resolute`; si no, `docker.io` de Ubuntu) y autorización de Bryan al servidor compartido.

## Decisiones del usuario (2026-12-19: «acepto T1 a T6 junto con todas las recomendaciones de P-1 a P-5»)
- **P-1:** las imágenes las construye GitHub Actions (`Imágenes`) y se suben como `.tar.gz` con WinSCP.
- **P-2:** correo recibido por Mailpit en vez de «consola». *Ajuste al implementar:* `CORREO_PROVIDER=consola` no se admite con `NODE_ENV=production` (backend y worker lo rechazan), así que la recomendación se cumple con Mailpit del Compose y un túnel SSH (PuTTY) al 8025.
- **P-3:** registro público abierto solo mientras dura la prueba; la URL se comparte solo con el amigo.
- **P-4:** se avisa a Bryan antes de instalar Docker y de recargar Caddy.
- **P-5:** respaldo externo manual: descargar por WinSCP `/var/backups/contapp` y `secretos/` tras cargar datos reales.

## Hallazgos al implementar
- `zod` estaba en `devDependencies` de `apps/worker` pero se importa en ejecución: con una instalación de producción el worker no arrancaba. Pasa a `dependencies` (lockfile actualizado).
- `TRUST_PROXY=1` (no 2): Next reenvía `X-Forwarded-For` sin agregar su propia IP (medido); el único salto de confianza es el contenedor del frontend.
- Docker no publica puertos de contenedores que solo están en una red `internal`: Mailpit también va en `web`.
