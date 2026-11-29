# 033 · Revisión final (T21, arquitecto, nivel A) · 2026-11-29

**Veredicto: CON OBSERVACIONES.** D-1..D-8 y CA-1..CA-11 se cumplen en el código, con la evidencia de `resultados.md` (T20). Para cerrar faltan R-1 (aprobación del usuario) y el E2E en el CI del PR.

## Contraste con la spec (código leído)
- D-1/D-6: `db/src/catalogo/marcas.ts:32` lee solo `ruc, emisor_isc, emisor_icbper` de las filas activas. La usan el worker (`marcas-catalogo.ts`, 4 procesadores) y el backend (`escritura.ts:81`, `previo.ts:210`).
- D-2: `r-icb.ts:61-70`. El origen es otros → no gravado → BI única, y la BI conserva el gravado más el ISC pendiente del XML (H-2). Ya está en spec D-2.
- D-3: escriben solo `auth.catalogo_*` (dueño `contapp_auth`, EXECUTE solo para el backend; `0091:195-211`). Hay CAS por versión (`CA409`) e historial de solo inserción por fila y sentencia, con TRUNCATE (`0092:145-151`). La razón social debe tener algún carácter visible (`0093:198,212`), igual que en shared (`catalogo.ts:31`).
- D-4: `catalogo_senales` (`0091:231-288`). Primero valida con `auth.plataforma_vigente`, que da solo un booleano y solo a `contapp_migrator`. Su dueño no tiene `BYPASSRLS`. No hay políticas entre estudios. Entra un estudio a la vez con `set_config` local y restaura al final; ante error lo revierte el ROLLBACK. Solo cuentan estudios con suscripción `activa` y `precio_mensual > 0` y con el aporte encendido (apagarlo retira lo previo, `:255`). Excluye reglas eliminadas. `UNION` cuenta estudios distintos. `v_n_min` es una constante con `HAVING >= 3`, sin totales, y cada celda (RUC, señal) se oculta por separado. Orden fijo y errores fijos.
- D-7: `correccion_confirmar` (`0090:134-186`) toma el RUC y el cliente de la compra del tenant. Exige RUC 20 y el aporte encendido. Hace `ON CONFLICT DO NOTHING` y no toca `app.tenant_id`. La tabla tiene FORCE RLS, ningún grant y solo inserción también para su dueño (`0093:40-66`). La llaman `acciones.service.ts:173` y `masivas.service.ts:119` en la tx de aceptar.
- D-8 y CA-6: las rutas llevan `@SinEstudio` + `@SoloPlataforma`. Se revalida con `plataformaYo` y otra vez en SQL. Los errores devuelven solo `{codigo}` (`errores-catalogo.ts`), con `no-store`. CA-6 lo prueba `catalogo-033-ca6.int.spec.ts`: el estudio no ve catálogo ni conteos.
- CA-11: `0093:110-120,171-180`. El actor es el de la sesión y `app.tenant_id`/`app.user_id` se restauran (r2.adv:313).
- Límites aceptados: H-1 queda caracterizado (r1.adv:72, :100, en verde), H-7 (r2.adv:104) y H-9 (r2.adv:190). Son coherentes con spec «Límites aceptados» y con [029].
- Pruebas ajenas: las 18 que cambiaron (desde `1ab10d5^`) tienen commit «aprobado por el usuario» o son de T1–T6 con aprobación prevista.

## Hallazgos
- **R-1 (media, requiere usuario)**: siguen en rojo `apps/frontend/components/reglas/reglas-motor.spec.tsx:69` y `:142` (8 → 9 interruptores), `reglas-motor-025.spec.tsx:17` (falta `"R-ICB"`) y `apps/frontend/pruebas/reglas.ts` (descripción de R-ICB). Rompen `pnpm test` del job `ci`. El cambio es solo de literal y conteo, como lo prevé T6.
- **R-2 (baja, decide usuario)**: `plan_editado` guarda `plan_id` y código, pero no el precio de antes ni el de después (`0093:116-117`; la prueba r2.adv:389 exige «sin precios»). Por eso la palanca de H-1 «plan en 0 para un solo estudio» queda registrada, pero no se ve en qué consistió. Propuesta: guardar `precio_mensual` de antes y de después (no es secreto) o dejarlo así y anotarlo.
- **R-3 (baja)**: las filas `plataforma.*` se ven en la auditoría del estudio (031). Su actor es el `usuario_id` del super-admin, sin nombre (`auditoria.service.ts:137`). No expone catálogo ni conteos. Hay que decidir si conviene mostrarlo como «ContApp».
- **R-4 (baja, documental)**: corregí spec D-2, D-3 y Alcance, plan (0092/0093, sin RLS en `proveedor_global`, arreglos en vez de tabla temporal, acciones de auditoría, clase de caracteres) y `resultados.md` (`previo-gastos` ya está aplicado en `50adc17`). Quedan para T22: en `tasks.md`, la cabecera `:5` (0090–0093) y T8 `[ ]` → `[x]`; en `HALLAZGOS.md`, la ronda 2 (H-6..H-11 con su severidad), que hoy no está registrada.
- **R-5 (baja)**: el E2E `tests/e2e/flujos/catalogo-icb.e2e.ts` no se corrió (CA-9). Debe pasar en el CI del PR antes de fusionar.

## Notas propuestas para ESTADO.md «Notas para specs futuras»
- [033] CI no exige 90 % por archivo en `packages/db/src/catalogo/**`, `schema/catalogo.ts` ni `shared/src/plataforma/catalogo.ts` (hoy al 100 %): sumarlos a los `include`/`porArchivo`.
- [033] CA-10 (≤ 1,2×, `compras-catalogo.rendimiento.int.spec.ts:111`) dio 1,22 una vez en la suite completa del worker: si se repite en CI, pasarla a `test:rendimiento` en serie.
- [033] `plan_editar` escribe una fila de auditoría por estudio suscrito (en un bucle): con muchos estudios por plan, medir o agrupar.
