# Pruebas de carga con k6 (`@contapp/tests-carga`)

Spec 048. Sirve para **elegir el servidor**: se corre la misma prueba contra cada servidor candidato (VPS) y se
comparan los resultados. Mide la API (backend + worker + PostgreSQL + Redis), no el render del frontend.

## Qué mide

| Escenario | Qué hace una persona virtual (VU) | Umbral (falla la corrida) |
|---|---|---|
| `navegacion` | Sesión, permisos, clientes, notificaciones, resúmenes de compras y ventas, con pausas de lectura | p95 < 300 ms en el API (RNF-034) |
| `grilla` | Abre el periodo de 5.000 compras (bloques de 1.000 por cursor) y de 5.000 ventas, edita una celda y abre la lupa | Periodo completo p95 < 2 s (RNF-031), lupa p95 < 500 ms (RNF-032), API p95 < 300 ms |
| `generar` | Previo y TXT/ZIP de 5.000 filas (compras y ventas alternadas); reabre el periodo si ya estaba generado | Del POST al trabajo completado p95 < 5 s (RNF-035); ningún trabajo fallido |
| `cola` | Encola la descarga mock de la propuesta de un lote de clientes y espera a que todos terminen | Ningún trabajo fallido; el tiempo del lote sale en `cola_lote` |

En todos: errores HTTP < 1 % y ningún 429. Un 409 (dos VUs editando la misma fila) es una respuesta esperada y no
cuenta como error.

| Perfil | Carga | Para qué |
|---|---|---|
| `humo` | 1 VU por escenario, 1–2 iteraciones | Comprobar que el servidor y la siembra están bien (≈ 10 s) |
| `carga` | Rampa a `VUS` (50) durante `MINUTOS` (5): 60 % navegan, 40 % en la grilla; 1 VU por estudio genera y descarga | El uso esperado. **El que decide el servidor** |
| `estres` | Escalones al 25, 50, 75 y 100 % de `VUS_MAX` (300), 3 min cada uno | Encontrar el techo: en qué escalón se rompen los umbrales |
| `pico` | 10 % → 100 % de `VUS` en 30 s, meseta de `MINUTOS` y bajada | Ver si aguanta una subida brusca (lunes por la mañana) |

## Requisitos

- [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/) 1.x en la máquina que genera la carga.
- Node 24 y pnpm (`pnpm install` en la raíz) donde se corren la siembra, las sesiones y `comparar`.
- La URL de **superusuario** de la BD del servidor de prueba (`MIGRATIONS_DATABASE_URL`), solo para la siembra y el
  borrado. Corre esos dos pasos en el propio servidor o con un túnel SSH a PostgreSQL.

## Preparar cada servidor candidato

1. Despliega backend y worker (y el frontend si quieres) con **todos los adaptadores en `mock`** (`SIRE_CLIENT`,
   `SOL_PORTAL`, `RUC_CLIENT`, `XML_PROVIDER`, `KEY_PROVIDER`, `STORAGE` = `mock`, o `STORAGE=local`). La prueba
   nunca debe llamar a SUNAT. Con `NODE_ENV=production` el worker exige `PERMITIR_ADAPTADORES_MOCK=1`.
2. Usa una BD **solo de prueba**: `pnpm db:migrate` y `pnpm db:seed`. Nunca la de producción.
3. Anota el tamaño del servidor (vCPU, RAM, disco, proveedor, región) y la versión desplegada.
4. Usa en todos los servidores el **mismo volumen de siembra** y el **mismo perfil**; si no, no son comparables.

## Correr

Desde `tests/carga`:

```bash
cd tests/carga
```

**1 · Sembrar** (estudios `CARGA-K6 NN` con contadores; un cliente con 5.000 compras y 5.000 ventas para la grilla,
otro igual solo para `generar`, que la grilla no edita, y clientes vacíos para la cola). Es idempotente: un estudio que ya existe se reutiliza.

```bash
MIGRATIONS_DATABASE_URL='postgresql://…' pnpm siembra -- --confirmo-entorno-de-prueba
```

Opciones: `--estudios=2`, `--usuarios=5` (contadores por estudio), `--filas=5000`, `--clientes-cola=10`,
`--periodo=202610`. Se niega a correr con `NODE_ENV=production` o sin `--confirmo-entorno-de-prueba`. Deja
`datos/carga.json` (sin contraseñas).

**2 · Preparar sesiones.** El login está limitado a **20 por IP cada 10 minutos**, así que k6 no inicia sesión: este
paso entra una vez con cada contador sembrado (reutiliza las sesiones que sigan vivas) y carga credenciales de prueba
en los clientes de la cola. Las sesiones caducan tras 2 h sin uso: repítelo antes de cada tanda de corridas.

```bash
BASE_URL=https://api.servidor-a.example APP_ORIGIN=https://app.servidor-a.example pnpm sesiones
```

`APP_ORIGIN` debe ser exactamente el `APP_ORIGIN` del backend: las escrituras llevan esa cabecera `Origin`.
`datos/sesiones.json` lleva cookies: tiene permisos 600, está en `.gitignore` y no se comparte.

**3 · Correr k6.** Primero `humo`; si pasa, `carga`; después `estres` y, si quieres, `pico`.

```bash
BASE_URL=https://api.servidor-a.example APP_ORIGIN=https://app.servidor-a.example ETIQUETA_SERVIDOR=servidor-a-2cpu-4gb PERFIL=humo pnpm carga
```

```bash
BASE_URL=https://api.servidor-a.example APP_ORIGIN=https://app.servidor-a.example ETIQUETA_SERVIDOR=servidor-a-2cpu-4gb PERFIL=carga pnpm carga
```

| Variable | Por defecto | Efecto |
|---|---|---|
| `BASE_URL` | — (obligatoria) | URL del backend. Debe ser la misma que en `pnpm sesiones` |
| `APP_ORIGIN` | — (obligatoria) | Cabecera `Origin` de las escrituras |
| `ETIQUETA_SERVIDOR` | `sin-etiqueta` | Nombre del servidor en los resultados: pon tamaño y proveedor |
| `PERFIL` | `humo` | `humo`, `carga`, `estres` o `pico` |
| `ESCENARIOS` | los cuatro | Lista separada por comas, p. ej. `ESCENARIOS=grilla` |
| `VUS` | `50` | VUs de `navegacion` + `grilla` en `carga` y `pico` |
| `VUS_MAX` | `300` | Techo de `estres` |
| `MINUTOS` | `5` | Meseta de `carga` y `pico` |
| `PAUSA_LARGA_S` | `30` | Pausa entre ciclos de `generar` y `cola` |

Si algún umbral no se cumple, k6 termina con código distinto de 0 y la consola dice cuál.

Cada corrida deja `resultados/<ETIQUETA_SERVIDOR>-<perfil>-<fecha>.json` y `.md` con p50/p95/p99, req/s, errores,
umbrales, tiempos de flujo y el detalle por petición. No guarda cookies, CSRF ni cuerpos de respuesta.

**4 · Comparar.**

```bash
pnpm comparar -- --perfil=carga --salida=resultados/comparacion.md
```

Sin archivos toma todos los JSON de `resultados/`; también acepta una lista de archivos.

**5 · Borrar la siembra** cuando termines con ese servidor:

```bash
MIGRATIONS_DATABASE_URL='postgresql://…' pnpm borrar -- --confirmo-entorno-de-prueba
```

Borra solo los estudios `CARGA-K6 …` y los usuarios `@carga-k6.contapp.test` con todas sus filas. Los ZIP generados
quedan en el storage del servidor.

## Dónde correr k6

Desde **otra máquina** en la misma región que el servidor (otro VPS pequeño basta): si k6 corre en el mismo servidor,
le quita CPU a la app y los resultados salen peores. Si la corres desde tu PC, la latencia de tu conexión se suma a
cada petición: compara servidores siempre desde el mismo lugar.

## Qué mirar en el servidor durante la prueba

- CPU y RAM: `htop`, `vmstat 5` o `docker stats`. Por encima de ~70 % de CPU sostenido no queda margen.
- PostgreSQL: conexiones (`select count(*) from pg_stat_activity`) y consultas lentas.
- Redis: `redis-cli info stats` (operaciones por segundo) y memoria.
- Logs del backend y del worker: errores 5xx o reinicios.

## Cómo decidir

1. Descarta los servidores donde `carga` no cumple los umbrales o da errores.
2. Entre los que cumplen, elige el más barato que deje margen: CPU < 70 % en `carga` y que `estres` rompa los umbrales
   bastante por encima de `VUS` (p. ej. al menos 2×).
3. `pico` no debe dar errores; un p95 algo mayor durante la subida es aceptable.
4. Si la grilla o `generar` fallan y la navegación no, el cuello suele ser PostgreSQL (CPU/RAM del motor); si todo
   sube a la vez, la CPU del backend.

## Límites conocidos

- El login no se mide bajo carga (límite de 20 por IP); `pnpm sesiones` deja ver si funciona.
- Los datos son sintéticos y **sin XML**: la lupa se mide sin XML guardado (RNF-032 pide «con XML guardado»).
- El frontend (Next.js) no se mide: solo la API.
- Con adaptadores `mock`, la cola mide el worker y Redis, no a SUNAT.
