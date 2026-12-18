# ContApp — Arquitectura y estructura de carpetas (v0.1)

Fecha: 2026-10-24 · Base: [01-definiciones-base.md](01-definiciones-base.md), [02-requerimientos.md](02-requerimientos.md)

## 1. Vista general

```mermaid
flowchart LR
    U[Navegador<br/>contador / asistente] -->|HTTPS| FE[apps/frontend<br/>Next.js]
    FE -->|/api/* proxy<br/>cookie de sesión| BE[apps/backend<br/>NestJS HTTP]
    BE -->|SQL + RLS| PG[(PostgreSQL 17)]
    BE -->|encola jobs<br/>pub/sub estado| R[(Redis)]
    R --> WK[apps/worker<br/>NestJS + BullMQ]
    WK -->|SQL + RLS| PG
    WK --> ST[(Storage<br/>XML · TXT · ZIP)]
    BE --> ST
    WK -->|API REST| SIRE[SUNAT API SIRE]
    WK -->|Playwright| SOL[Portal SOL<br/>buzones · declaraciones]
    WK -->|XmlProvider| XML[Fuente XML<br/>mock ahora / real después]
    BE -. SSE estado de jobs .-> FE
    WK --> MAIL[SMTP / Mailpit]
```

**Tres procesos desplegables**, un solo repositorio:

| Proceso | Responsabilidad | Nunca hace |
|---|---|---|
| **frontend** (Next.js) | UI, render, navegación. Llama al backend a través de un proxy `/api/*` del mismo origen. | No toca la BD, ni Redis, ni SUNAT. No tiene lógica de negocio. |
| **backend** (NestJS) | Autenticación, autorización (rol + permiso + cliente visible), CRUD, lectura de grillas, aplicar correcciones, encolar trabajos, emitir estado de trabajos por SSE. | No llama a SUNAT. No puede **descifrar** credenciales. |
| **worker** (NestJS standalone) | Ejecuta los trabajos: SIRE, SOL, XML, generación de archivos, buzones programados, notificaciones. | No expone HTTP público. |

Los tres comparten código de `packages/*`. La lógica de negocio pura (reglas, montos, prorrata) vive en `packages/domain` y no depende de BD, HTTP ni SUNAT, para poder probarse sola.

## 2. Capas

```
┌──────────────────────────────────────────────────────────────┐
│ apps/frontend   UI (Next.js) ── usa ──► packages/shared       │
├──────────────────────────────────────────────────────────────┤
│ apps/backend    Controllers → Services → Repositories         │
│ apps/worker     Processors  → Services → Repositories         │
├──────────────────────────────────────────────────────────────┤
│ packages/domain    Lógica pura (sin IO)                       │
│ packages/sunat     Adaptadores externos (puertos + adaptadores)│
│ packages/sire-archivo  Lector del archivo del SIRE (TXT/ZIP)  │
│ packages/sunat-sol Navegador (Playwright) para SOL, solo worker │
│ packages/crypto    Cifrado de credenciales                    │
│ packages/db        Esquema, migraciones, RLS, transacciones    │
│ packages/queue     Colas, payloads, despachador justo          │
│ packages/storage   Archivos (local / S3)                       │
│ packages/shared    Esquemas zod, tipos, permisos, enums        │
└──────────────────────────────────────────────────────────────┘
```

Regla de dependencias. Se valida con lint en `eslint.config.mjs`: `no-restricted-imports` bloquea nombres `@contapp/*` y rutas con `apps/`/`packages/`, y la regla local `limites/imports-relativos` resuelve cada import relativo contra la raíz del repo y aplica las mismas políticas. No se usa `eslint-plugin-boundaries`: resuelve contra el sistema de archivos y no detecta imports relativos a carpetas sin `index` (spec 001, T4).

| Paquete | Puede depender de |
|---|---|
| `shared` | nada (solo `zod`, `decimal.js`) |
| `domain` | `shared` |
| `db`, `crypto`, `storage`, `queue` | `shared` |
| `sire-archivo` | `shared`, `domain` (para `Money`). Lo importan `sunat`, `apps/backend` y `apps/worker`; nunca `domain` ni `apps/frontend` (spec 044) |
| `sunat` | `shared`, `domain` (para formatos y montos), `sire-archivo` (lector del archivo del SIRE) |
| `sunat-sol` | `sunat` (puertos y errores), `playwright`. Único paquete con Playwright; solo lo importa `apps/worker` (spec 045) |
| `apps/backend` | `packages/*` excepto `sunat` y `sunat-sol` (el backend no habla con SUNAT); de `crypto` solo cifra (ADR-06). Ninguna otra app |
| `apps/worker` | todos los `packages/*`, incluido `sunat-sol`. Ninguna otra app |
| `apps/frontend` | solo `shared` |

Ninguna app importa código de otra app (ni por nombre `@contapp/<app>` ni por ruta relativa). Lo que deban compartir va a un `packages/*`; backend y worker se comunican solo por colas, BD y Redis.

## 3. Puertos y adaptadores (todo lo externo es intercambiable)

| Puerto (interfaz) | Adaptador local / pruebas | Adaptador real | Usado por |
|---|---|---|---|
| `SireAuth` (variable `SIRE_CLIENT`) | `MockSireAuth` | `HttpSireAuth` (OAuth de SUNAT; spec 041) | worker |
| `SireApiClient` (variable `SIRE_CLIENT`) | `MockSireApiClient` (propuestas desde fixtures) | `HttpSireApiClient` (spec 041) | worker |
| `SolAuth` (variable `SOL_PORTAL`; verificar la clave SOL, R1) | `MockSolAuth` | `PlaywrightSolAuth` (`packages/sunat-sol`: login, pantallas intermedias y salida en SOL; spec 045) | worker |
| `SolPortal` | `MockSolPortal` (buzón con fixtures) | `PlaywrightSolPortal` (`packages/sunat-sol`: buzón electrónico, solo lectura; 046). En producción, el buzón exige la puerta `SOL_PUERTA_BUZON`; sin ella, `ErrorPortal` `no_disponible`. Declaraciones PDT 621: `no_disponible` | worker |
| `ConsultaRuc` (variable `RUC_CLIENT`) | `MockConsultaRuc` | consulta RUC real (razón social, estado, condición; spec propia) | worker |
| `XmlProvider` (variable `XML_PROVIDER`) | **`MockXmlProvider`** (fixtures o UBL sintético, errores y latencia configurables) | `RealXmlProvider` (fuente/API que entregará el equipo) | worker |
| `KeyProvider` | `LocalKeyProvider` (par de llaves en archivos fuera del repo) | `AwsKmsKeyProvider` / `VaultKeyProvider` | backend (solo cifrar), worker (descifrar) |
| `StorageProvider` | `LocalFsStorage` (`./storage`) | `S3Storage` | backend, worker |
| `Mailer` | `SmtpMailer` → Mailpit | `SmtpMailer` / SES | worker |

Selección por variables de entorno: `SIRE_CLIENT=mock|http`, `SOL_PORTAL=mock|playwright` (con `SOL_NAVEGADOR=con_ventana|sin_ventana`, 045 P-7), `RUC_CLIENT=mock|http`, `XML_PROVIDER=mock|real`, `KEY_PROVIDER=mock|local|aws|vault`, `STORAGE=mock|local|s3` (por defecto `mock`, ver spec 001).
Con todo en `mock` el sistema funciona de punta a punta **sin conectarse a SUNAT**, lo que permite desarrollar y demostrar sin claves reales.

Prueba de contrato del SIRE (041, CA-15); no es un adaptador: `pnpm --filter @contapp/sunat test:contrato` corre `*.contrato.spec.ts` solo con `SIRE_CONTRATO=1`; `test` y `test:int` la excluyen.
Prueba de contrato de SOL (045, CA-10): `pnpm --filter @contapp/sunat-sol test:contrato` corre `sol.contrato.spec.ts` solo con `SOL_CONTRATO=1`; las credenciales van en variables de la sesión o en `packages/sunat-sol/.env.contrato` (local, ignorado por git, solo se lee en `--mode contrato`; nunca el `.env` general); `test`, `test:int` y CI la excluyen. Ver `packages/sunat-sol/README.md`.

Buzón SOL real (046): `PlaywrightSolPortal` abre **una sesión por trabajo** (un login y un «Salir»; el procesador llama `cerrarSesion` en `finally`, y una sesión sin uso se cierra sola a los 60 s). El listado sale de la respuesta JSON de `listNotiMenPag` que el visor del buzón (`iframe#iframeApplication`) ya pide, nunca del DOM ni de pedidos propios; las dos bandejas (notificaciones `tipoMsj` 2 y mensajes `tipoMsj` 1, confirmadas en SOL real) se mezclan por fecha y el cursor es opaco (HMAC con clave del proceso). Dentro del visor rige una **lista blanca exacta** de rutas (solo GET: `visor/master`, `listNotiMenPag`, `ajax/listarCarpetas` y, del SOL falso, `estaticos/visor.js|css`): cualquier otro pedido se aborta, también el detalle automático del primer mensaje, que SOL marcaría como leído (RF-126). `obtenerMensaje` (P-1 b) solo abre un mensaje que el JSON de esa misma sesión da por leído, con un permiso de una sola lectura por `codMensaje` (detalle y contenido; **nunca** `bajarArchivo`: los adjuntos salen solo como metadatos en 046); un no leído falla con `no_leido` sin pedir nada, y un detalle con `updateLeido: true` da `marcado_por_sunat` (alerta). Todo documento se entrega con una CSP `sandbox` sin descargas (las descargas no pasan por los interceptores de red) y la lectura propia corre en un mundo aislado del frame del visor. Puerta (P-5): con `NODE_ENV=production` y `SOL_PORTAL=playwright`, el buzón solo se abre con `SOL_PUERTA_BUZON=AAAA-MM-DD` (fecha del acta de la prueba de contrato `puerta`); sin ella el buzón responde `no_disponible` y `SolAuth` real sigue activo. La ventana de captura (por omisión 00:00–06:00 de Lima) son las columnas `ventana_inicio_min` y `ventana_duracion_min` de `buzon_programacion`, no una variable de entorno. La prueba de contrato del buzón es `SOL_CONTRATO_BUZON=listar|puerta|leer` (ver `packages/sunat-sol/README.md`); nunca corre en `test`, `test:int` ni CI.

Navegador de SOL (045, P-7): con `SOL_PORTAL=playwright` el worker `sol` abre Chromium **con ventana** por omisión (`SOL_NAVEGADOR=con_ventana|sin_ventana`; otro valor falla el arranque), porque SOL real corta la conexión al modo headless (`net::ERR_CONNECTION_RESET`). En el servidor eso exige una pantalla virtual (Xvfb, `DISPLAY` definido) en el proceso que consume `sol`; la imagen y su arranque son de la spec de despliegue. No se altera el user agent. Las pruebas contra el SOL falso corren sin ventana (`PoolNavegador` sin `conVentana`).

## 4. Multitenancy

### 4.1 Contexto de tenant
1. El backend autentica la cookie de sesión → obtiene `userId` y `tenantId` activo.
2. Un middleware guarda `{ tenantId, userId, permisos, alcance }` en `AsyncLocalStorage`.
3. Toda operación de BD pasa por `withTenant(tx => …)` de `packages/db`, que abre una transacción y ejecuta
   `SELECT set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true)`.
4. En el worker, cada payload de trabajo lleva `tenantId`, y el procesador usa el mismo `withTenant`.

### 4.2 Row Level Security
```sql
ALTER TABLE compra ENABLE ROW LEVEL SECURITY;
ALTER TABLE compra FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON compra
  USING (tenant_id = current_setting('app.tenant_id', true)::uuid)
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true)::uuid);
```
- Si `app.tenant_id` no está fijado, `current_setting(..., true)` devuelve NULL y **no se ve ninguna fila** (falla cerrado).
- Las políticas viven en las migraciones (`packages/db/migrations`), una por tabla de negocio.

### 4.3 Roles de base de datos
| Rol PG | Uso | RLS | Notas |
|---|---|---|---|
| `contapp_migrator` | Migraciones y seeds | dueño de tablas | Solo en CI/despliegue |
| `contapp_backend` | Proceso backend | **forzado** | Sobre `credencial`: `INSERT`/`UPDATE` del cifrado y `SELECT` **solo** de columnas de estado (sin `ciphertext`) |
| `contapp_worker` | Proceso worker | **forzado** | Puede leer `ciphertext` |
| `contapp_platform` | Panel super-admin | `BYPASSRLS` | Solo tablas de plataforma (tenant, plan, suscripción); sin permiso sobre tablas contables |

### 4.4 Visibilidad por cliente (asignación)
RLS separa **estudios**. La visibilidad **dentro** del estudio (cliente asignado o no) la aplica el backend:
- `ClientScopeGuard` en toda ruta con `:clienteId` → si el rol es de alcance "asignado" y no existe `asignacion(usuario, cliente)`, responde 404.
- Los repositorios de listados reciben `scope` y agregan `JOIN asignacion` cuando corresponde.
- Prueba automática por endpoint que verifica que un asistente no ve clientes no asignados.

## 5. Credenciales: flujo de cifrado

Refinamiento del esquema de 01-definiciones-base §5: se usa **cifrado híbrido** para que el backend pueda cifrar pero **no descifrar**.

```
Backend (al guardar)                                Worker (al usar)
────────────────                                   ─────────────────
secreto ─► DEK aleatoria (AES-256-GCM)             lee ciphertext + dek_envuelta
        ─► ciphertext (AAD = tenant|cliente|tipo)  KeyProvider.unwrap(dek_envuelta) ─► DEK
DEK ─► KeyProvider.wrap (llave pública / KMS       DEK + AAD ─► secreto (solo en memoria)
       Encrypt) ─► dek_envuelta                    registra auditoría "descifrado"
guarda {ciphertext, nonce, dek_envuelta,           usa y descarta
        kek_id, version}
```

- **Local**: `LocalKeyProvider` con un par RSA-OAEP 4096. El backend solo monta la **llave pública**; el worker monta la **privada** (`./secrets/kek-private.pem`, fuera de git).
- **Nube**: KMS con política: rol backend = `kms:Encrypt`; rol worker = `kms:Decrypt`. Mismo código.
- `kek_id` + `version` permiten rotar la llave maestra y re-envolver DEKs con un job sin tocar los secretos.
- El token SIRE se guarda solo en Redis, cifrado con una llave efímera del worker y con TTL igual a su expiración.

## 6. Colas y trabajos

### 6.1 Colas (BullMQ)
`WORKER_COLAS` (spec 045): lista de nombres de cola separados por coma que consume cada proceso worker; ausente = todas; un nombre desconocido falla el arranque. Permite desplegar el mismo código como dos procesos (p. ej. `WORKER_COLAS=sire,xml,archivos,programados,notificaciones` y otro solo con `sol`). El navegador solo se abre si el proceso consume `sol` y `SOL_PORTAL=playwright`.

| Cola | Trabajos | Concurrencia por defecto |
|---|---|---|
| `sire` | `sire.propuesta.descargar`, `sire.reemplazo.enviar`, `sire.ticket.consultar`, `sire.periodos.listar` | 4 |
| `sol` | `sol.credencial.verificar`, `sol.buzon.revisar`, `sol.declaraciones.descargar`, `sol.ventas.cruzar` | 2 (navegadores son pesados) |
| `xml` | `xml.obtener` | 8 |
| `archivos` | `archivo.generar` | 4 |
| `programados` | `buzon.programar` (repetible por tenant según plan), `kek.rotar` | 1 |
| `notificaciones` | `notificacion.enviar` | 4 |

### 6.2 Reparto justo y límites SUNAT
BullMQ abierto no reparte por tenant, así que se agrega un **despachador** en `packages/queue`:
1. El backend no encola directo en la cola de ejecución: agrega el trabajo a una lista **por tenant** en Redis (`pend:{cola}:{tenantId}`) con prioridad.
2. El despachador recorre los tenants en **round-robin** y pasa trabajos a la cola de ejecución mientras se cumplan:
   - concurrencia global de la cola,
   - concurrencia máxima por tenant (`max_jobs_tenant`),
   - espera mínima por RUC (`lock:ruc:{ruc}` en Redis con TTL = espera configurada).
3. Prioridad: `interactivo` (usuario esperando) > `programado` (buzones nocturnos).
4. Todos los límites están en la tabla `config_sistema` y se recargan sin reiniciar.

### 6.3 Estado en tiempo real
- El worker publica el progreso en Redis (`jobs:{tenantId}`).
- La API expone `GET /api/jobs/stream` (SSE) filtrado por tenant y clientes visibles.
- El frontend muestra la cola, la posición y el progreso; al terminar refresca la grilla.

### 6.4 Errores
| Tipo | Ejemplo | Acción |
|---|---|---|
| Transitorio | timeout, 5xx, SOL lento | 3 reintentos con backoff exponencial |
| Credencial | login inválido | sin reintento, `credencial.estado = invalida`, notificación |
| Datos | XML de otro comprobante | sin reintento, error visible en la fila |
| Portal cambió | selector no encontrado en SOL | sin reintento, alerta a operación (RNF-044) |

## 7. Flujos principales

### 7.1 Descargar y revisar la propuesta de compras
```mermaid
sequenceDiagram
    participant W as frontend
    participant A as backend
    participant Q as Redis/cola
    participant K as worker
    participant S as SUNAT SIRE
    W->>A: POST /clientes/:id/periodos/202610/compras/descargar
    A->>A: guard permiso sire.descargar + cliente visible
    A->>Q: encola sire.propuesta.descargar (interactivo)
    A-->>W: 202 { jobId }
    K->>K: descifra client_id/secret (auditoría)
    K->>S: token + descarga propuesta
    K->>K: guarda propuesta ORIGINAL (inmutable)
    K->>K: domain.evaluarReglas() → hallazgos y sugerencias
    K->>Q: encola xml.obtener (filas con alertas primero)
    K-->>W: SSE "completado"
    W->>A: GET /…/compras (grilla con hallazgos)
```

### 7.2 Lupa (modal de detalle)
Rutas bajo `/clientes/:clienteId/periodos/:periodo/compras/:compraId` (spec 016, D-8). Por ahora solo compras; la lupa de ventas reutiliza el modal en una spec posterior.
1. `GET …/detalle` → cabecera, ítems del XML, comparación SIRE vs XML por columna, hallazgos vigentes, historial del proveedor y estado del XML (`disponible | pendiente | no_disponible | sin_solicitar`). **Solo lectura**: no encola y no re-parsea, porque lee el `DetalleXml` guardado en `documento_xml`.
2. Sin XML, la lupa ofrece «Obtener XML» o «Reintentar» (`POST …/xml/obtener` encola `xml.obtener` interactivo; idempotente) y «Subir XML» (`POST …/xml`, cuerpo crudo de 1 MiB como máximo). El modal sigue el trabajo por SSE. Tras la descarga de la propuesta, el worker encola los lotes que faltan (`encolar_xml_obtener`). `GET …/xml` descarga el XML guardado como adjunto.
3. Acciones → las rutas de compras de 014 (aceptar, clasificar, excluir y restaurar). «Editar» abre la fila en edición en la grilla. Cada una crea una **versión nueva** de la fila (la original nunca cambia). Guardar o cambiar el XML **no** crea versión: inserta una evaluación numerada (`compra_evaluacion`). «Recordar para este proveedor» es R2.

### 7.3 Generar archivo de reemplazo
1. `GET …/{compras|ventas}/archivos/previo` arma en una foto de solo lectura, con `prepararArchivo` de `domain` (la misma composición que el worker), errores, avisos, resumen, formato, estado y la **huella** (`sha256` del canon de las filas; no incluye estado, avisos ni motivos).
2. `POST …/archivos` `{estadoVisto, huella}` comprueba cliente, estado, formato, huella (409 `resumen_cambiado`) y prevalidación (422) y encola `archivo.generar` (cola `archivos`, sin credenciales).
3. El worker, en UNA `withTenant`: advisory del libro → compare-and-set del estado a `generado` → filas → huella y prevalidación otra vez → `generarTxt` (si el TXT es idéntico a la última versión, la devuelve, P-5) → `empaquetar` → storage `archivos/{tenant}/{cliente}/{id}.zip` → `INSERT` en `archivo_generado` (inmutable, versión = máx + 1). Si falla, el estado vuelve atrás y el ZIP se borra solo si la versión no se confirmó.
4. Las versiones se listan y descargan con el SHA-256 verificado; reabrir no borra versiones.
5. (R2) `sire.reemplazo.enviar` → ticket → `sire.ticket.consultar` cada N minutos hasta el estado final.

Los formatos viven en `domain` porque el backend los necesita para prevalidar y no puede importar `sunat` (spec 012, D2).

## 8. Modelo de datos (resumen)

Detalle completo en el próximo documento (04-modelo-datos). Agrupación:

| Grupo | Tablas | tenant_id / RLS |
|---|---|---|
| Plataforma | `plan`, `tenant`, `suscripcion`, `usuario`, `sesion`, `config_sistema`, `proveedor_global`, `diccionario_global` | no |
| Acceso | `membresia` (usuario↔tenant↔rol), `rol`, `rol_permiso`, `asignacion` | sí |
| Clientes | `cliente`, `cliente_perfil_fiscal`, `credencial` | sí |
| SIRE | `periodo`, `propuesta` (original, inmutable), `comprobante`, `comprobante_version`, `hallazgo` | sí |
| XML | `documento_xml` (metadatos + ruta en storage) | sí |
| Archivos | `archivo_generado`, `ticket_sunat` | sí |
| Aprendizaje | `regla_cliente`, `diccionario_tenant` | sí |
| Buzón | `buzon_mensaje`, `buzon_adjunto` | sí |
| Prorrata | `declaracion_mensual`, `prorrata_calculo` | sí |
| Ajustes | `ajuste`, `ajuste_detalle` | sí |
| Transversal | `auditoria` (solo inserción), `notificacion`, `job_registro` | sí |

Convenciones: PK `uuid` v7, montos `NUMERIC(14,2)`, `created_at`/`updated_at` con zona horaria, nombres en español y `snake_case`, borrado lógico solo donde aplica (`archivado_at`).

## 9. Frontend (Next.js)

- **App Router**, server components para layout y datos iniciales; client components para la grilla y el modal.
- **Datos**: TanStack Query contra la API vía `/api/*` (proxy por `rewrites` de Next en local → mismo origen, la cookie de sesión es de primera parte).
- **Grilla**: TanStack Table + virtualización (TanStack Virtual) para 5,000 filas, edición por celda y teclado.
- **Formularios**: React Hook Form + resolvers zod con los esquemas de `packages/shared`.
- **UI**: HTML semántico + Tailwind 4 con los tokens del estilo A (`app/globals.css`) y componentes de shadcn/ui copiados en `components/ui/` (spec 038, decisión del usuario 2026-11-15, que reemplaza la de 2026-11-04).
- **Permisos en UI**: hook `usePuede('sire.aprobar_generar')` que solo oculta; el backend vuelve a validar.
- **Organización por feature** (no por tipo de archivo): cada carpeta de `features/` tiene sus componentes, hooks y llamadas al backend.

## 10. Entorno local

| Servicio | Cómo corre | Puerto |
|---|---|---|
| frontend | `pnpm dev` | 3000 |
| backend | `pnpm dev` | 4000 |
| worker | `pnpm dev` | — |
| PostgreSQL 17 | Docker (`postgres:17`, `docker-compose.yml`) | `POSTGRES_PORT` (5432) |
| Redis | Docker (`redis:7`, `docker-compose.yml`) | `REDIS_PORT` (6379) |
| Mailpit | Docker (`axllent/mailpit`, `docker-compose.yml`) | `MAILPIT_SMTP_PORT` (1025) SMTP / `MAILPIT_UI_PORT` (8025) UI |

- Servicios de Docker con las mismas imágenes que el CI (spec 019): `pnpm servicios:up` espera a los healthchecks; `pnpm servicios:down` conserva los datos; `docker compose down -v` borra la BD y los volúmenes. Las apps no van en Docker: corren con `pnpm dev`.
- Primera vez: copiar `.env.example` a `.env` → `pnpm install` → `pnpm servicios:up` → `pnpm build` (los comandos de BD usan `dist/`) → `pnpm db:migrate` → `pnpm db:seed` → `pnpm dev`.
- `DATABASE_URL` debe llevar contraseña para `contapp_app`: `db:migrate` la fija en el rol desde esa URL. `POSTGRES_PASSWORD` solo se aplica al crear el volumen de PostgreSQL; para cambiarla, `docker compose down -v` y volver a migrar.
- `pnpm setup:local` (planeado: crear `.env`, generar llaves en `./secrets/`, crear roles y BD, migrar y sembrar) todavía no existe en `package.json`; usa los pasos de arriba.
- Seed: 1 plataforma admin, 2 tenants (para probar aislamiento), usuarios de cada rol, 10 clientes con credenciales falsas, 2 periodos con los casos reales (San Juan ISC, mixta 21.48/1.61, redondeo USD, boleta 291 faltante, compra "zapatilla").
- Todo con adaptadores `mock` por defecto.

## 11. Estructura de carpetas

```
contapp/
├── apps/
│   ├── frontend/                         # Next.js (UI)
│   │   ├── src/
│   │   │   ├── app/
│   │   │   │   ├── (publico)/            # login, registro, recuperar, invitación
│   │   │   │   │   ├── login/page.tsx
│   │   │   │   │   ├── registro/page.tsx
│   │   │   │   │   └── invitacion/[token]/page.tsx
│   │   │   │   ├── (app)/                # requiere sesión
│   │   │   │   │   ├── layout.tsx        # sidebar, selector de estudio, cola de jobs
│   │   │   │   │   ├── inicio/page.tsx   # onboarding / resumen
│   │   │   │   │   ├── clientes/
│   │   │   │   │   │   ├── page.tsx
│   │   │   │   │   │   ├── importar/page.tsx
│   │   │   │   │   │   └── [clienteId]/
│   │   │   │   │   │       ├── page.tsx              # ficha, credenciales, asignación
│   │   │   │   │   │       ├── reglas/page.tsx
│   │   │   │   │   │       ├── prorrata/page.tsx
│   │   │   │   │   │       └── periodos/[periodo]/
│   │   │   │   │   │           ├── compras/page.tsx
│   │   │   │   │   │           ├── ventas/page.tsx
│   │   │   │   │   │           ├── archivos/page.tsx
│   │   │   │   │   │           └── ajustes/page.tsx
│   │   │   │   │   ├── buzon/page.tsx
│   │   │   │   │   ├── configuracion/
│   │   │   │   │   │   ├── usuarios/page.tsx
│   │   │   │   │   │   ├── roles/page.tsx
│   │   │   │   │   │   ├── plan/page.tsx
│   │   │   │   │   │   ├── diccionario/page.tsx
│   │   │   │   │   │   └── auditoria/page.tsx
│   │   │   │   │   └── notificaciones/page.tsx
│   │   │   │   └── (plataforma)/admin/   # super-admin: planes, estudios
│   │   │   ├── features/
│   │   │   │   ├── compras/              # PurchasesGrid, ResumenCasilleros, AccionesMasivas
│   │   │   │   ├── ventas/               # SalesGrid, AlertaCorrelatividad
│   │   │   │   ├── comprobante-detalle/  # DetalleModal (lupa), ComparacionSireXml, ItemsXml
│   │   │   │   ├── clientes/
│   │   │   │   ├── credenciales/
│   │   │   │   ├── buzon/
│   │   │   │   ├── prorrata/
│   │   │   │   ├── jobs/                 # useJobStream (SSE), ColaTrabajos
│   │   │   │   ├── acceso/               # usePuede, roles, asignación
│   │   │   │   └── plan/
│   │   │   ├── components/               # componentes compartidos (HTML + Tailwind)
│   │   │   ├── lib/                      # api-client, query-client, formato de montos
│   │   │   └── styles/
│   │   ├── next.config.ts                # rewrites /api → API_URL
│   │   └── package.json
│   │
│   ├── backend/                          # NestJS HTTP
│   │   ├── src/
│   │   │   ├── main.ts
│   │   │   ├── app.module.ts
│   │   │   ├── common/
│   │   │   │   ├── contexto/             # TenantContext (AsyncLocalStorage), middleware
│   │   │   │   ├── guards/               # SesionGuard, PermisoGuard, ClienteScopeGuard
│   │   │   │   ├── decorators/           # @RequierePermiso(), @Publico(), @ClienteId()
│   │   │   │   ├── interceptors/         # AuditoriaInterceptor
│   │   │   │   ├── filters/              # errores → respuesta estándar
│   │   │   │   └── pipes/                # ZodValidationPipe
│   │   │   └── modules/
│   │   │       ├── auth/                 # login, sesión, 2FA, recuperación
│   │   │       ├── plataforma/           # planes, tenants (super-admin)
│   │   │       ├── suscripcion/          # límites de plan (RUCs, usuarios)
│   │   │       ├── usuarios/             # invitaciones, membresías
│   │   │       ├── roles/                # roles y permisos
│   │   │       ├── asignaciones/
│   │   │       ├── clientes/             # CRUD, importación Excel, perfil fiscal
│   │   │       ├── credenciales/         # guardar (cifrar) y estado; nunca leer
│   │   │       ├── periodos/
│   │   │       ├── ventas/
│   │   │       ├── compras/              # grilla, edición, clasificación, exclusión
│   │   │       ├── comprobantes/         # detalle (lupa), acciones, versiones
│   │   │       ├── reglas/               # reglas aprendidas, diccionario
│   │   │       ├── archivos/             # prevalidación, generar, descargar
│   │   │       ├── buzon/
│   │   │       ├── prorrata/
│   │   │       ├── ajustes/
│   │   │       ├── auditoria/
│   │   │       ├── notificaciones/
│   │   │       └── jobs/                 # encolar, estado, SSE
│   │   │           # cada módulo: *.controller.ts, *.service.ts, *.repository.ts, *.module.ts, *.spec.ts
│   │   └── package.json
│   │
│   └── worker/                           # NestJS standalone + BullMQ
│       ├── src/
│       │   ├── main.ts
│       │   ├── worker.module.ts
│       │   ├── despachador/              # round-robin por tenant, locks por RUC
│       │   ├── procesadores/
│       │   │   ├── sire/                 # descargar propuesta, enviar reemplazo, tickets
│       │   │   ├── sol/                  # verificar credencial, buzones, declaraciones, cruce ventas
│       │   │   ├── xml/                  # obtener XML (XmlProvider)
│       │   │   ├── archivos/             # generar TXT/ZIP
│       │   │   ├── programados/          # buzones por plan, rotación de llaves
│       │   │   └── notificaciones/
│       │   ├── servicios/                # descifrado de credenciales, evaluación de reglas
│       │   └── adaptadores.module.ts     # elige mock/real por variables de entorno
│       └── package.json
│
├── packages/
│   ├── shared/                           # usado por frontend, backend y worker
│   │   └── src/
│   │       ├── esquemas/                 # zod: cliente, comprobante, acciones, import…
│   │       ├── permisos.ts               # lista de permisos y roles de sistema
│   │       ├── enums.ts                  # destino (DG/DGNG/DNG), tipos de comprobante, estados
│   │       ├── jobs.ts                   # nombres y payloads de trabajos
│   │       └── errores.ts                # códigos de error compartidos
│   │
│   ├── domain/                           # lógica pura, 100 % testeable
│   │   └── src/
│   │       ├── dinero/                   # Money (decimal.js), redondeo SUNAT, tipo de cambio
│   │       ├── comprobante/              # mover montos entre columnas, recálculo, cuadre
│   │       ├── reglas/
│   │       │   ├── motor.ts              # evalúa reglas → hallazgos + sugerencias
│   │       │   ├── r-isc.ts
│   │       │   ├── r-mix.ts
│   │       │   ├── r-red.ts
│   │       │   ├── r-icb.ts
│   │       │   ├── r-new.ts
│   │       │   ├── r-his.ts
│   │       │   └── r-gasto-personal.ts   # puntaje de sospecha sin IA
│   │       ├── correlatividad/           # saltos de numeración
│   │       ├── prevalidacion/            # reglas de estructura y cuadre SUNAT, resumen de cambios
│   │       ├── formatos/                 # estructuras TXT versionadas (RCE; RVIE en 013) y serialización del TXT (012)
│   │       ├── prorrata/                 # coeficiente 12 meses, IGV estimado
│   │       ├── aprendizaje/              # derivar reglas desde historial
│   │       └── texto/                    # normalización de glosas
│   │       # tests/casos-reales/: San Juan ISC, mixta 21.48/1.61, redondeo USD, boleta 291, zapatilla
│   │
│   ├── sire-archivo/                     # lector puro del archivo del SIRE: TXT, ZIP seguro y mapeo a filas (044; salió de sunat/http)
│   │   └── src/                          # errores.ts, filas.ts, zip-seguro.ts, txt/ (encabezados, leer-txt, mapeo-ventas, mapeo-compras)
│   │
│   ├── sunat/                            # adaptadores externos
│   │   └── src/
│   │       ├── puertos.ts                # SireAuth, SireApiClient, SolAuth, ConsultaRuc, XmlProvider
│   │       ├── errores.ts                # ErrorTransitorio, ErrorCredencial, ErrorDatos, ErrorPortal
│   │       ├── mock/                     # hoy (009): todos los mocks, uno por puerto (*.mock.ts) + ruta-fixture.ts y ubl-sintetico.ts
│   │       │                             # (los adaptadores reales de abajo se agregan con la spec de cada uno, junto a su mock)
│   │       ├── sire/                     # (futuro) http
│   │       ├── sol/                      # (futuro) playwright; selectores en un solo archivo
│   │       ├── xml/
│   │       │   ├── real-xml-provider.ts  # (futuro) pendiente de la fuente del equipo
│   │       │   └── ubl/                  # (futuro, 016) parser UBL 2.1 → modelo legible (ítems, tributos)
│   │       ├── formatos/                 # ZIP y SHA-256 del TXT (empaquetar.ts, 012); las estructuras TXT viven en domain/formatos
│   │       └── ruc/                      # (futuro) consulta RUC real; el dígito verificador ya está en packages/shared
│   │
│   ├── crypto/                           # cifrado híbrido de credenciales
│   │   └── src/ (envelope.ts, key-providers/local.ts, key-providers/aws-kms.ts)
│   │
│   ├── db/
│   │   ├── src/
│   │   │   ├── schema/                   # tablas Drizzle por grupo (plataforma, acceso, sire…)
│   │   │   ├── with-tenant.ts            # transacción + set_config
│   │   │   └── client.ts
│   │   ├── migrations/                   # SQL generado + políticas RLS + roles y grants
│   │   └── seed/                         # datos locales con los casos reales
│   │
│   ├── queue/                            # definición de colas, despachador justo, locks
│   ├── storage/                          # LocalFsStorage, S3Storage
│   └── config/                           # tsconfig base, eslint (con reglas de límites), prettier
│
├── fixtures/
│   ├── xml/                              # XML sintéticos (UBL 2.1) para MockXmlProvider
│   ├── sire/                             # propuestas de ejemplo para MockSireApiClient
│   └── excel/                            # plantilla de importación de clientes
│
├── infra/
│   └── scripts/                          # setup-local, generar-llaves, crear-roles-db
│
├── tests/
│   ├── e2e/                              # Playwright sobre frontend (flujos de historias de usuario)
│   └── aislamiento/                      # pruebas RLS y visibilidad entre tenants/usuarios
│
├── docs/
│   ├── 01-definiciones-base.md
│   ├── 02-requerimientos.md
│   └── 03-arquitectura.md
│
├── secrets/                              # llaves locales (en .gitignore)
├── storage/                              # archivos locales (en .gitignore)
├── docker-compose.yml                    # servicios locales: postgres 17, redis 7, mailpit (spec 019)
├── .env.example
├── package.json
├── pnpm-workspace.yaml
└── turbo.json
```

## 12. Estrategia de pruebas

| Nivel | Herramienta | Qué cubre |
|---|---|---|
| Unitarias | Vitest | `packages/domain` completo (≥ 90 %), cifrado, formatos TXT, parser UBL |
| Casos reales | Vitest | Un test por caso documentado en los videos; si una regla cambia, estos tests lo detectan |
| Integración | Vitest + PostgreSQL local | Repositorios, migraciones, **políticas RLS**, guards de permisos y alcance |
| Aislamiento | Vitest | Con 2 tenants y usuarios de cada rol: ningún endpoint ni consulta cruza datos (bloquea el CI) |
| Workers | Vitest + adaptadores mock | Procesadores, reintentos, despachador justo, locks por RUC |
| E2E | Playwright | Historias de R1 sobre la app completa con todo en `mock` |

## 13. Decisiones de arquitectura (ADR)

| # | Decisión | Motivo | Alternativa descartada |
|---|---|---|---|
| ADR-01 | Monorepo pnpm + Turborepo | Tipos y esquemas compartidos; un PR cambia front y back juntos | Repos separados |
| ADR-02 | Backend separado de Next.js | Workers y backend escalan aparte; Next solo UI | API routes de Next |
| ADR-03 | NestJS | Módulos, guards y DI encajan con roles/permisos y adaptadores | Express/Fastify a mano |
| ADR-04 | Drizzle | Control de transacciones para `set_config` + RLS | Prisma (RLS incómodo) |
| ADR-05 | RLS + guard de alcance | Defensa en profundidad: BD aísla estudios, backend aísla asignaciones | Solo filtro en código |
| ADR-06 | Cifrado híbrido: backend cifra, worker descifra | Un compromiso del backend no expone claves SOL | DEK simétrica por tenant accesible por el backend |
| ADR-07 | Despachador round-robin sobre BullMQ | Reparto justo entre estudios y respeto a límites de SUNAT | BullMQ Pro (groups, pago) |
| ADR-08 | Puertos y adaptadores para todo lo externo | Desarrollar sin SUNAT (mocks) y reemplazar el XML real cuando llegue | Llamadas directas |
| ADR-09 | Propuesta original inmutable + versiones de fila | Auditoría, deshacer y comparación original vs corregido | Editar en sitio |
| ADR-10 | Lógica de negocio en `packages/domain` sin IO | Probar reglas contables aisladas y con casos reales | Lógica dentro de servicios Nest |
| ADR-11 | Sesión por cookie (no JWT en localStorage) | Revocable, sin exposición a XSS | JWT en el navegador |
| ADR-12 | Detección de gastos personales por reglas | Explicable, sin costo por uso, sin enviar datos a terceros | IA |
