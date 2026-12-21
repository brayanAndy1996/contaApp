# Spec 048 (T2): dos imágenes a partir del mismo repo.
#   --target app  → backend, worker y herramientas (migrar, alta del super-admin). Se elige el proceso con `command` en Compose.
#   --target app-sol → worker de SOL (spec 050): `app` + Chromium + Xvfb (más pesada; solo para el buzón y la clave SOL reales).
#   --target web  → frontend (Next.js). BACKEND_URL se fija AL CONSTRUIR: next.config.ts resuelve los rewrites en `next build`.
# Construir desde la raíz del repo:  docker build -f despliegue/Dockerfile --target app -t contapp-app:0.1.0 .
# Nada de secretos entra en las imágenes: las variables y las llaves se montan al ejecutar.
FROM node:24-bookworm-slim AS base
ENV CI=true COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /repo

# --- Compilación de todo el monorepo (con dependencias de desarrollo) ---
FROM base AS construccion
COPY . .
RUN pnpm install --frozen-lockfile
ARG BACKEND_URL=http://backend:4000
ENV BACKEND_URL=${BACKEND_URL} NEXT_TELEMETRY_DISABLED=1
RUN pnpm build

# --- Solo dependencias de producción, por destino (mantiene la estructura del repo: las fixtures y las migraciones
#     se resuelven por ruta relativa desde `dist`) ---
FROM construccion AS podado-app
RUN find . -name node_modules -prune -type d -exec rm -rf {} + \
 && pnpm install --frozen-lockfile --prod --filter "@contapp/backend..." --filter "@contapp/worker..." --filter "@contapp/db..." \
 && rm -rf apps/frontend tests

FROM construccion AS podado-web
RUN find . -name node_modules -prune -type d -exec rm -rf {} + \
 && pnpm install --frozen-lockfile --prod --filter "@contapp/frontend..." \
 && rm -rf apps/backend apps/worker packages/db packages/queue packages/storage packages/sunat packages/sunat-sol packages/sire-archivo packages/correo packages/crypto packages/domain tests fixtures

# --- Imagen de backend, worker y herramientas ---
FROM node:24-bookworm-slim AS app
ENV NODE_ENV=production
WORKDIR /repo
COPY --from=podado-app --chown=node:node /repo /repo
RUN mkdir -p /datos/storage && chown -R node:node /datos
USER node
# El proceso lo fija Compose: backend `node apps/backend/dist/main.js`, worker `node apps/worker/dist/main.js`.
CMD ["node", "apps/backend/dist/main.js"]

# --- Imagen del worker de SOL (spec 050): la misma que `app` más Chromium de Playwright y una pantalla virtual (Xvfb).
#     SOL real corta el navegador sin ventana (045 P-7): el navegador corre CON ventana dentro de Xvfb, sin pantalla real. ---
FROM podado-app AS app-sol
ENV NODE_ENV=production PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN apt-get update \
 && apt-get install -y --no-install-recommends xvfb xauth \
 && pnpm --filter @contapp/sunat-sol exec playwright install --with-deps chromium \
 && rm -rf /var/lib/apt/lists/* \
 && chmod -R a+rX /ms-playwright /repo \
 && mkdir -p /datos/storage && chown -R node:node /datos
USER node
# El proceso lo fija Compose: `xvfb-run … node apps/worker/dist/main.js` con WORKER_COLAS=sol. Ejecútala siempre con un init
# (`docker run --init` o `init: true` en Compose): como PID 1, `xvfb-run` se cuelga esperando la señal de Xvfb.
CMD ["xvfb-run", "-a", "--server-args=-screen 0 1280x800x24 -nolisten tcp", "node", "apps/worker/dist/main.js"]

# --- Imagen del frontend ---
FROM node:24-bookworm-slim AS web
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /repo/apps/frontend
COPY --from=podado-web --chown=node:node /repo /repo
USER node
EXPOSE 3000
CMD ["node", "node_modules/next/dist/bin/next", "start"]
