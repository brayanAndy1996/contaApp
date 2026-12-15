# Plan 048 · Pruebas de carga con k6

Nivel D: lo ejecuta un solo rol (devops/orquestador) sin ronda ADV. No toca código de producción ni migraciones.

## Diseño

- **D-1 · Sesiones fuera de k6 (CA-4).** `auth.limite_consumir('login_ip')` admite 20 logins por IP cada 10 min (migración 0075). Con un login por VU, 50 VUs desde una sola IP dan 429. `siembra/sesiones.mjs` entra una vez por contador sembrado, reutiliza las sesiones guardadas que siguen vivas (`GET /auth/sesion` = 200) y espera 60 s ante un 429. k6 reparte las sesiones entre VUs de forma circular. Las sesiones caducan a las 2 h sin uso.
- **D-2 · Rol `contador` (P-1 = a).** No exige TOTP (`ROLES_EXIGEN` de `packages/shared/src/auth/seguridad.ts`) y tiene los permisos de los cuatro escenarios. El Dueño sembrado solo es titular de las propuestas; nadie entra con él.
- **D-3 · Siembra por SQL** con la conexión de migraciones, como la E2E (`tests/e2e/soporte/siembra.ts`): `generate_series` para 5.000 compras (con versión 1) y 5.000 ventas en 202610. RUC sintéticos con dígito verificador válido y terminados en 0-6 (el mock del SIRE usa 7, 8 y 9 como centinelas de error).
- **D-4 · Borrado.** Las 56 FK a `tenant` son NO ACTION y la auditoría es de solo inserción: `borrar.mjs` borra por `tenant_id` y `usuario_id` en todas las tablas que tienen esas columnas, en una transacción con `session_replication_role = replica`, filtrando por los ids de la carga.
- **D-5 · Umbrales por etiqueta.** Cada petición lleva `nombre` (agrupa URLs con ids) y `limite` (`api`, `grilla`, `lupa`, `generar`, `cola`). Los umbrales de RNF-034 se aplican a `limite:api`; los bloques de la grilla, el previo y los sondeos de trabajos tienen su propia medida. Submétricas por escenario y por petición con umbrales que siempre pasan, para que salgan en el resumen.
- **D-6 · Generar y cola con un VU por estudio.** Generar el mismo periodo a la vez da conflictos; una persona por estudio genera o descarga. Si el periodo quedó `periodo_generado`, se reabre (`POST …/estado/reabrir`) antes de regenerar. `generar` usa un cliente propio (`… GENERAR`): en la primera corrida de `carga` dos generaciones de compras terminaron en error porque los VUs de `grilla` editaban el mismo periodo entre el previo y el trabajo (el worker lo rechaza por resumen cambiado, 012b; el API lo expone como `datos_invalidos`).
- **D-7 · Resumen propio** (`handleSummary`): JSON y Markdown con métricas solamente (nunca `setup_data`), más una tabla corta en consola. `comparar.mjs` junta los JSON.

## Contratos usados (verificados contra la pila local)

`GET /auth/sesion` (CSRF) · `GET /acceso/yo` · `GET /clientes` · `GET /notificaciones[/no-leidas]` · `GET /trabajos[/resumen]` · `GET …/compras?limite=1000&cursor=` (`{filas, siguiente}`) · `GET …/compras/resumen` · `GET …/compras/:id/detalle` · `POST …/compras/:id/editar` (`{versionBase, cambios}`) · `GET …/ventas?tamano=todas` · `GET …/ventas/resumen` · `GET …/ventas/:id/detalle` · `GET …/{libro}/archivos/previo` · `POST …/{libro}/archivos` (`{estadoVisto, huella}`) · `POST …/{libro}/estado/reabrir` · `POST …/compras/descargar` · `PUT /clientes/:id/credenciales/{sol,sire_api}`.

## Evidencia (CA-1, CA-4, CA-10)

Pila local en el contenedor de la sesión (4 vCPU compartidas, PostgreSQL 16, Redis 7, Node 24, adaptadores `mock`, sin Docker), k6 1.4.2 **en la misma máquina**, siembra por defecto (2 estudios × 5 contadores, 5.000 compras y 5.000 ventas por cliente, 10 clientes de cola). Los tiempos sirven para validar la herramienta, no para dimensionar: app, BD y k6 compiten por la misma CPU.

- `PERFIL=humo` (cuatro escenarios, CA-1): 63 peticiones, 0 errores HTTP, 0 × 429, 10 trabajos de cola completados, una generación completada. JSON y Markdown en `resultados/`.
- `PERFIL=carga VUS=20 MINUTOS=1 PAUSA_LARGA_S=5` (CA-4): 2.659 peticiones en 3 min (14 req/s), 0 errores HTTP, 0 × 429, 340 descargas de cola completadas y 0 fallidas, 0 generaciones fallidas (p95 3,6 s). Salida 99 por umbrales: API p95 (`compras/resumen` 1,3 s, `clientes` 0,76 s, `acceso/yo` 0,62 s), grilla de compras p95 3,8 s y lupa p95 0,9 s.
- Primera corrida de `carga`, antes de D-6: 2 generaciones de compras en error por edición concurrente del mismo periodo; resuelto con el cliente `GENERAR`.
- `comparar` con las 2 corridas: tabla generada; con `--perfil=pico` (0 corridas) sale con 1 y el mensaje «hacen falta al menos 2 corridas».

## Hallazgos para specs futuras (no se corrigen aquí: la spec no toca producción)

- `GET …/compras/resumen` sobre 5.000 compras: p50 ≈ 340 ms y p95 ≈ 610 ms ya con 4 VUs; supera RNF-034 sin carga. Es la petición que más pesa en el umbral del API.
- La lupa se mide sin XML guardado (los datos sintéticos no traen XML); RNF-032 queda medido solo en parte.
