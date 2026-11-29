# Plan 033 · Catálogo global de proveedores y R-ICB

Nivel A: TDD + 1 ronda adversarial (2.ª solo con hallazgos medios/altos). D, CA y P = `spec.md`. Migraciones **0090–0091**; rondas 0092 (ronda 1) y 0093 (ronda 2). Siguiente libre: 0094.

## Archivos
| Acción | Ruta | Para qué |
|---|---|---|
| modificar | `packages/shared/src/reglas/esquemas.ts` | `R-ICB` en `CODIGOS_REGLA` y `CODIGOS_REGLA_MOTOR` |
| crear | `packages/shared/src/plataforma/catalogo.ts` (+ export) | DTOs y esquemas del catálogo y señales |
| crear | `packages/domain/src/reglas/r-icb.ts`; modificar `tipos.ts`, `entrada.ts`, `motor.ts`, `catalogo.ts`, `explicaciones.ts`, `compras/{evaluar,aceptar}.ts` | R-ICB (D-2) y marcas en el contexto (D-6) |
| crear | `packages/db/migrations/0090_catalogo_global.sql`, `0091_catalogo_funciones.sql`, diario y snapshots; `packages/db/src/schema/{catalogo,reglas}.ts` | tablas, CHECK, funciones |
| crear | `packages/db/src/catalogo/{marcas,plataforma,confirmar}.ts` (+ export) | `leerMarcasProveedores`, llamadas `auth.catalogo_*`, `confirmarCorreccion` |
| modificar | worker `persistidores/{compras,compras-evaluar}.ts`, `procesadores/{reevaluar-periodo,obtener-xml,generar-archivo}.ts` | marcas en cada evaluación (D-6) |
| crear | `apps/backend/src/modules/plataforma/catalogo.{controller,service}.ts`; modificar `plataforma.module.ts` | rutas del super-admin |
| modificar | `apps/backend/src/modules/compras/{escritura,acciones.service,masivas.service,transformar}.ts`, `archivos/previo.ts` | marcas (D-6) y confirmación al aceptar (D-7) |
| crear | `apps/frontend/app/(plataforma)/admin/catalogo/page.tsx`, `components/plataforma/catalogo-*.tsx`, `lib/catalogo.ts`; modificar `admin/page.tsx` (enlace), `components/reglas/reglas-motor.tsx` | pantallas (CA-9) |

## Contratos
**Dominio.** `ContextoReglas` gana `proveedoresIcbper?: readonly DocProveedor[]` (ausente = ninguno; así no cambian los contextos ajenos con `proveedoresIsc: []`). `ORDEN_REGLAS` = `R-ISC, R-ICB, R-MIX, R-RED, R-NEW, R-GP, R-STD`. `R-ICB` (D-2): sugerencia `{tipo: "mover", origen, destino: "icbper", monto: dif}` con `requiereConfirmacion: false`; `lecturas` = origen e `icbper` y, si el origen es una BI, las BI de los otros destinos (como R-ISC) → si R-ISC ya movió esa BI, la de R-ICB queda obsoleta (CA-2). Sin XML y emisor marcado con ICBPER 0: aviso sin sugerencia. `crearEvaluarCompras` y la entrada de `aceptar` reciben `proveedoresIsc`/`proveedoresIcbper` opcionales.

**BD 0090** (tablas):
- `proveedor_global(ruc char(11) PK CHECK ^20[0-9]{9}$, razon_social text NULL CHECK ≤ 200, emisor_isc bool, emisor_icbper bool, nota text NULL CHECK ≤ 500, activa bool, version int ≥ 1, actualizada_en)`; sin `tenant_id`. Sin RLS ni políticas (nota T9 en «Riesgos»); `GRANT SELECT (ruc, emisor_isc, emisor_icbper, activa)` a ambos; escritura solo `contapp_auth`.
- `proveedor_global_historial(id, ruc, accion IN ('creado','editado','activado','desactivado'), antes jsonb, despues jsonb, usuario_id, ocurrida_en)`: solo inserción (triggers por fila y por sentencia, también TRUNCATE; 0092), sin grants a la app.
- `correccion_confirmacion(tenant_id, id, cliente_id, compra_id, ruc_proveedor CHECK ^20, senal IN ('R-ISC','R-ICB'), creada_en)`, UNIQUE `(tenant_id, compra_id, senal)`; RLS ENABLE + FORCE `tenant_isolation`; ningún grant directo; solo inserción también para el dueño (0093, H-8).
- `estudio_regla_motor_codigo_valido` recreado con `R-ICB`.
- `correccion_confirmar(p_compra uuid, p_senal text) RETURNS boolean`: SECURITY DEFINER `contapp_migrator`, `search_path = pg_catalog, pg_temp`, EXECUTE solo `contapp_backend`; tenant de `app.tenant_id`; toma cliente y RUC de la compra del tenant (`P0002` si no); RUC no 20 o aporte apagado → `false` sin escribir; `ON CONFLICT DO NOTHING`.

**BD 0091** (funciones; `p_token_hash bytea`, misma condición que `auth.plataforma_yo` de 0080: sesión viva, `admin_plataforma`, `factor <> 'pendiente'`; si no, `42501 permiso_denegado`):
- `auth.catalogo_listar(token, p_busqueda text, p_limite int)`, `auth.catalogo_crear(token, ruc, razon, isc, icbper, nota)`, `auth.catalogo_editar(token, ruc, razon, isc, icbper, nota, activa, version)` (versión distinta → `CA409`), `auth.catalogo_historial(token, ruc, limite)`: dueño `contapp_auth`, EXECUTE solo `contapp_backend` (patrón `auth.gnd_global_*`). Entradas inválidas → `22023`; razón social y nota sin Cc/Cf/Zl/Zp (0092); razón social con algún carácter que no sea espacio ni ignorable (0093).
- `public.catalogo_senales(p_token_hash bytea) RETURNS TABLE(ruc char(11), senal text, n int)`: SECURITY DEFINER `contapp_migrator` (sin `BYPASSRLS`), EXECUTE solo `contapp_backend`. Guarda `app.tenant_id` original; por cada tenant con suscripción `activa` de plan con `precio_mensual > 0` y `aportar_catalogo` (sin fila = true) fija `app.tenant_id` y suma RUC × señal distintos de `regla_confirmacion` (regla no eliminada; señal = destino) y `correccion_confirmacion`; restaura el valor original también ante error; `HAVING n >= 3` (constante `v_n_min`); orden por `ruc, senal`.

**API** (`@SinEstudio`, `@SoloPlataforma`, prefijo `plataforma/catalogo`): `GET ?busqueda=` · `POST` · `PUT :ruc` (con `version`) · `GET :ruc/historial` · `GET senales`. Errores: 400 `entrada_invalida`, 404, 409 `version_cambiada`/`ruc_existente`; 403 con sesión de estudio o sin admin.

**Shared.** `ProveedorGlobalDto {ruc, razonSocial, emisorIsc, emisorIcbper, nota, activa, version}`, `ProveedorGlobalEntrada`, `HistorialCatalogoDto`, `SenalCatalogoDto {ruc, senal: "DG"|"DGNG"|"DNG"|"R-ISC"|"R-ICB", n}` (estrictos). Acciones de auditoría nuevas: solo `plataforma.suscripcion_asignada` y `plataforma.plan_editado` (0093, H-6, CA-11); el catálogo no audita (su traza es el historial) y el interruptor de R-ICB ya audita `estudio.regla_motor`.

## Decisiones
- `leerMarcasProveedores(tx, rucs)` en `packages/db` (dentro de `withTenant()`, solo columnas con grant y `activa`) es la única fuente de `proveedoresIsc`/`proveedoresIcbper` (D-6); cada llamador la invoca en la misma transacción que ya lee `leerReglasMotor`.
- Confirmación vía función (no `INSERT` directo como 0049): el RUC sale de la compra, no del llamador, y el aporte se comprueba en la BD.
- Conteos: una sola consulta por tenant acumulada en arreglos locales (sin tabla temporal: `pg_temp` es de la sesión que llama; 0091); nada de tenant sale de la función. `200` estudios < 2 s se mide en la prueba de rendimiento.
- «Origen catálogo» del estudio: R-ISC y R-ICB en `reglas-motor.tsx` muestran «Marcas del catálogo de ContApp»; las explicaciones de R-ISC no cambian (pruebas ajenas). El interruptor del aporte (021) amplía su texto a «correcciones aceptadas».
- Pruebas ajenas: solo el literal o conteo indicado en `tasks.md`, con aprobación.

## Riesgos
- `app.tenant_id` residual o error que filtre el tenant: pruebas de T3 y ronda ADV.
- Una función o grant que falte para un rol del backend o worker bloquea la tarea (pasó en 035): se reabre la tarea de migración (opus), no se rodea.
- Archivos nuevos fuera del `include` de las configuraciones de cobertura de CI: T20 los lista y agrega.
- Las migraciones requieren superusuario (0059).
- Nota T9: `proveedor_global` y su historial quedan sin RLS ni políticas (no «RLS con `SELECT USING (true)`»): lo fijó T3 para no alterar `tests/aislamiento/catalogo.spec.ts`; los protegen los grants por columna.

## Decisión T10 (seguridad)
- **Elegida (B)**: función nueva `auth.plataforma_vigente(p_token_hash bytea) RETURNS boolean`, `LANGUAGE sql STABLE SECURITY DEFINER`, dueño `contapp_auth`, `search_path = pg_catalog, pg_temp`, cuerpo `SELECT EXISTS (SELECT 1 FROM auth.plataforma_yo(p_token_hash))` (reusa la condición de 0080, sin copiarla); `REVOKE ALL ... FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_enumerador, contapp_registrador` y `GRANT EXECUTE ... TO contapp_migrator` solamente (patrón de `auth.totp_activo`, 0082). `public.catalogo_senales` la llama primero (`IF NOT coalesce(auth.plataforma_vigente(p_token_hash), false) THEN RAISE 42501 'permiso_denegado'`), antes de cualquier `set_config`. El nombre no empieza por `catalogo_` (`escalada.adv.spec.ts:704-718` fija las cuatro `auth.catalogo_*`).
- **Por qué**: solo un booleano (no el `usuario_id`) y solo al dueño de `catalogo_senales`; `auth.plataforma_yo` conserva la ACL endurecida en 0080 (solo backend); sin políticas nuevas en `auth.sesion` ni entre estudios; ningún error con datos (la validación no lanza; el 42501 es fijo). El operador (`contapp_migrator`, dueño de `auth.sesion`) no gana nada que no tenga.
- **Descartadas**: (A) `GRANT EXECUTE ON auth.plataforma_yo TO contapp_migrator`: expone la identidad y obliga a cambiar la lógica de `auth-r2a.adv.spec.ts:105-112` (filtro de ACL ajenas). (C) entrada `auth.catalogo_senales` de `contapp_auth` o ticket de un solo uso: rompe el contrato de T3 (`catalogo-global-senales.spec.ts:66-77` dueño `contapp_migrator`; `:81-85` una sola `catalogo_senales`; `escalada.adv.spec.ts:96-97,704-718`) y el ticket suma tabla y estado. (D) política para el migrator en `auth.sesion`, membresía en `contapp_auth` o validar en el backend antes de llamar: más superficie (hashes de todas las sesiones) o deja la función sin defensa propia (rompe `catalogo-global-senales.spec.ts:102-116`).
- **Pruebas ajenas (aprueba el usuario)**: solo datos en `tests/aislamiento/auth-soporte.ts:122-145`: constante `FUNCIONES_AUTH_CATALOGO_MIGRATOR = ["plataforma_vigente"]` sumada a `FUNCIONES_AUTH` (51→52) y a `FUNCIONES_AUTH_SOLO_MIGRATOR` (no a `FUNCIONES_AUTH_CATALOGO`). Se ajustan solas: `auth.spec.ts:271,292-302`, `auth-r2a.adv.spec.ts:51,118`, `escalada.adv.spec.ts:461`. Sin cambios en `auth-totp-tablas.spec.ts` ni `roles-r1b.adv.spec.ts`. Ya en rojo y ajeno a esta decisión: `planes-ronda1.spec.ts:569` fija `toHaveLength(47)` (hoy 51 por T3; pasaría a 52).
- Las pruebas de T3 de señales (`catalogo-global-senales{,.rendimiento}.spec.ts`, `catalogo-global-soporte.ts`) siguen sin edición.
