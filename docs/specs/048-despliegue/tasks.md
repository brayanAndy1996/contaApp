# Tareas 048 · Despliegue de la v0.1 en el VPS compartido

Leyenda: rol `arquitecto` · `backend` · `tester` · `devops` | modelo `opus` · `sonnet` · `haiku` | `TDD` pruebas primero | `ADV` ronda adversarial | estado `[ ]` pendiente · `[~]` en curso · `[x]` hecha

| # | Tarea | Rol | Modelo | Depende de | TDD | ADV | Estado |
|---|---|---|---|---|---|---|---|
| T1 | `GET /salud` público sin BD (prueba primero) | backend | sonnet | aprobación (2026-12-19) | ✓ | — | [x] |
| T2 | Dockerfile multi-etapa y `.dockerignore` | devops | sonnet | T1 | — | — | [x] |
| T3 | Compose de producción y `env/*.example` | devops | sonnet | T2 | — | — | [x] |
| T4 | Scripts (`instalar-docker`, `generar-secretos`, `cargar-imagenes`, `activar-caddy`, `migrar`, `respaldar`, `actualizar`, `verificar`) y `.gitattributes` | devops | sonnet | T3 | — | — | [x] |
| T5 | Workflow `imagenes.yml` con prueba de humo (compose up + curl) | devops | sonnet | T2, T3 | — | — | [x] |
| T6 | Guía `docs/guia/21-desplegar-en-vps.md` (WinSCP, modo binario, comprobaciones) | devops | haiku | T4 | — | — | [x] |
| T7 | Verificar CA-1, CA-2, CA-3, CA-5, CA-7 y CA-9 en el CI y en una BD de prueba | tester | sonnet | T5 | — | — | [x] |
| T8 | Revisión de seguridad: secretos, llaves, puertos, Caddy y reversión | arquitecto | opus | T7 | — | — | [~] |
| T9 | Instalación guiada en el VPS (la ejecuta el usuario; CA-4, CA-6, CA-8) | devops | sonnet | T8, aprobación de Bryan | — | — | [ ] |
| T10 | Cerrar: `cierre.md`, `ESTADO.md` | devops | haiku | T9 | — | — | [ ] |

Escalamientos: ninguno. T7 `[~]`: evidencia local en `resultados.md`; falta la corrida del workflow en GitHub (la lanza el usuario).

## T1 · Ruta de salud
- **Contexto**: `apps/backend/src/app.ts`, `apps/backend/src/modules/` (un controlador público existente como modelo).
- **Hacer**: `GET /salud` con `@Publico()`, `200 {"estado":"ok"}`, sin BD ni Redis; fuera de auditoría y de límites de tasa.
- **Hecho cuando**: la prueba pasa y no aparece en el listado de permisos.

## T2 · Imágenes
- **Contexto**: `pnpm-workspace.yaml`, `.nvmrc` (24), `apps/*/package.json`, `plan.md#contratos`.
- **Hacer**: etapas con `pnpm install --frozen-lockfile`, `pnpm build` y `pnpm deploy --prod`; `BACKEND_URL` como `ARG` del frontend; usuario no root.
- **Hecho cuando**: las 4 imágenes construyen y arrancan sin secretos adentro.

## T3 · Compose
- **Contexto**: `docker-compose.yml`, `.env.example`, `plan.md#contratos`.
- **Hacer**: servicios, red interna, puertos solo `127.0.0.1:3100`, límites, healthchecks, `restart: unless-stopped`, logs con `max-size`.
- **Hecho cuando**: `docker compose config` valida y CA-1 a CA-3 se cumplen.

## T4 · Scripts
- **Contexto**: `plan.md#contratos` (Caddy), informe del VPS (secciones 7 a 9).
- **Hacer**: scripts idempotentes con `set -euo pipefail`, sin imprimir secretos; `activar-caddy.sh` con reversión; `verificar.sh` mide salud de AquaGestión, `ss -tlnp` y memoria.
- **Hecho cuando**: `bash -n` y `shellcheck` sin errores.

## T5 · Imágenes en CI
- **Contexto**: `.github/workflows/ci.yml`.
- **Hacer**: `workflow_dispatch`, construye, levanta Compose con valores falsos, `curl /login` y `/api/…`, y publica `contapp-imagenes.tar.gz` como artefacto.
- **Hecho cuando**: el artefacto carga con `docker load` y la humo pasa.

## T9 · En el VPS (lo hace el usuario)
- **Hacer**: seguir la guía; tras cada paso, `curl -i https://189-11-179-9.sslip.io/api/salud` debe dar 200.
- **Hecho cuando**: CA-4, CA-6 y CA-8 cumplidos y el amigo entra a `https://contapp.189-11-179-9.sslip.io`.
