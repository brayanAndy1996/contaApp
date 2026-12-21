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

## Primera ejecución de `activar-caddy.sh` en el VPS real (2026-12-19)
Falló la primera vez y la reversión funcionó: `caddy validate` pasó, pero `systemctl reload caddy` respondió `open /var/log/caddy/contapp.log: permission denied`. Causa: el validate se corrió como **root** y creó `/var/log/caddy/contapp.log` (0 bytes) con dueño root; el Caddy del servicio corre como `caddy` y no pudo abrirlo (por el bloque `log` de `caddy/contapp.caddy`). AquaGestión no se afectó: el script restauró el Caddyfile y siguió en 200. Arreglo manual aplicado en el servidor: `chown caddy:caddy /var/log/caddy/contapp.log`; con eso el script terminó bien.

Arreglo de fondo (`scripts/activar-caddy.sh`):
- `preparar_log` deja `contapp.log` existente, con dueño `caddy:caddy` y permisos 600 **antes** de validar y otra vez **después** (corrige también lo que haya dejado root; solo toca `contapp*`, nunca los logs de AquaGestión).
- `validar_caddy` valida como el usuario del servicio (`runuser`, con su `HOME`); si eso falla por permisos, reintenta como root y los dueños se corrigen después. La configuración solo se da por inválida si fallan las dos.
- El usuario sale de `systemctl show -p User caddy` (por defecto `caddy`); las rutas y el usuario se pueden cambiar con `CADDYFILE`, `SITIOS`, `LOG_CONTAPP` y `CADDY_USUARIO` solo para pruebas.

Prueba con stubs de `caddy` y `systemctl` (el reload abre el log como el usuario del servicio): control del bug original (log de root → reload `permission denied`) reproducido; con el arreglo, A (log preexistente de root, el caso del VPS), B (sin log), C (validate como usuario falla → reintento como root) y F (segunda corrida sin duplicar el `import`) terminan con el log en `usuario:usuario` modo 600 y salida 0; D (el reload falla) revierte y deja el Caddyfile idéntico. No se probó con el Caddy real del VPS: lo confirma la próxima ejecución del script allí.

## Spec 050 · evidencia local (2026-12-19)
`docker build --check` del `Dockerfile` (target `app-sol`) sin avisos; `docker compose config` con los tres archivos (`worker-sol` en `datos` y `salida`, `WORKER_COLAS=sol` y `SOL_PORTAL=playwright` pisando al worker principal); scripts `activar-sol-real.sh`, `activar-envio.sh` y `activar-sire-real.sh` con `docker` simulado (activar, idempotencia, `--desactivar`, negativa por poca memoria, negativa del envío sin SIRE real, confirmación `ENVIAR`). **No se pudo** construir la imagen `app-sol` ni abrir Chromium en el sandbox (no alcanza los servidores de descarga de Playwright ni de apt): lo verifica el workflow «Imágenes» (CA-3 de la 050).

## Corrida de «Imágenes» con la spec 050 (2026-12-19): el navegador se colgó
La imagen `app-sol` construyó bien (Chromium incluido, 77 s), pero el paso «Prueba del navegador» **no imprimió nada durante 42 minutos** hasta que el límite del job lo canceló. Causa, reproducida con espacios de nombres de Linux (raíz de solo lectura, `/tmp` y `/dev/shm` nuevos, sin red, uid 1000, sin capacidades): **`xvfb-run` como PID 1 se queda esperando para siempre la señal de «listo» de Xvfb**; con un proceso init delante (`sh` o `tini`) arranca al instante, y Chromium abre la página con ventana en 0,9 s. Arreglo: `docker run --init` en `probar-navegador.sh`, `init: true` en `worker-sol` y una nota en el Dockerfile; además `timeout` en el script y `timeout-minutes` en los pasos del workflow para que un cuelgue falle rápido.
