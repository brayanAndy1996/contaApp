# Tareas 043 · Formatos oficiales de importación RCE/RVIE

Leyenda: rol `arquitecto` · `backend` · `frontend` · `tester` · `adversario` · `devops` · `usuario` (manual) | modelo `opus` · `sonnet` · `haiku` | `TDD` pruebas primero | `ADV` ronda adversarial | `∥` puede ir en paralelo con la anterior | estado `[ ]` pendiente · `[~]` en curso · `[x]` hecha

| # | Tarea | Rol | Modelo | Depende de | TDD | ADV | Estado |
|---|---|---|---|---|---|---|---|
| T1 | Transcribir posiciones, regla del CAR y encabezados | arquitecto | opus | — | — | — | [x] |
| T2 | Pruebas de oro del dominio (rojo) | tester | sonnet | T1 | ✓ | — | [x] |
| T3 | Formatos oficiales en el dominio | backend | opus | T2 | ✓ | — | [x] |
| T4 | Pruebas de BD, propuesta e importación (rojo) | tester | sonnet | T1 ∥ | ✓ | — | [x] |
| T5 | Migración 0100, mapeo, persistidores, generar y DTO | backend | sonnet | T3, T4 | ✓ | — | [x] |
| T6 | Formularios y aviso de archivo vacío | frontend | sonnet | contrato de T5 ∥ | — | — | [x] |
| T7 | Ronda adversarial (2.ª solo con hallazgos media/alta) | adversario | opus | T5 | — | ✓ | [x] |
| T8 | Corregir hallazgos | backend | opus | T7 | — | — | [x] |
| T8b | Diálogo «Editar datos para SUNAT» en ventas | frontend | sonnet | contrato de T8 ∥ | — | — | [x] |
| T8c | Corregir hallazgos de la ronda 2 | backend | opus | T7 r2 | — | — | [x] |
| T9 | Generador sintético para el PVSIRE | backend | sonnet | T8 | — | — | [x] |
| T10 | Validar en el PVSIRE (manual) | usuario | — | T9 | — | — | [x] |
| T11 | Ajustar según el PVSIRE y pasar a oficial | backend | opus | T10 | — | — | [x] |
| T12 | Verificar criterios | tester | sonnet | T11, T6 | — | — | [~] |
| T12b | Corregir hallazgos de T12 y volver a correr el CI | backend | opus | T12 | — | — | [~] |
| T13 | Revisión final nivel A y desbloquear 032 | arquitecto | opus | T12 | — | — | [ ] |
| T14 | Cerrar: commit + estado | devops | haiku | T13 | — | — | [ ] |

Escalamientos: ninguno.

## T1 · Transcribir posiciones, regla del CAR y encabezados
- **Contexto**: `docs/investigacion/formatos-importacion-sire.md` §2–4; anexos de las RS 112-2021 y 040-2022 (enlaces en §1); `plan.md#contratos`.
- **Hacer**: agregar a `plan.md` un apéndice con, por cada campo de los dos formatos: posición, nombre en código, largo, tipo, patrón, obligatoriedad y fuente (columna del modelo o valor fijo). Agregar la regla del CAR (Tabla 7) y los nombres de encabezado de las columnas nuevas en el export de SUNAT (D-6). Lo dudoso se marca [B].
- **Hecho cuando**: el apéndice cubre los campos 1–37 del RCE y 1–33 del RVIE sin huecos.

## T2 · Pruebas de oro del dominio (rojo)
- **Contexto**: `plan.md` (contratos y apéndice), `packages/domain/src/formatos/*.spec.ts` como modelo.
- **Hacer**: pruebas de CA-1 a CA-6 y CA-8. Línea esperada escrita a mano, campo por campo; conteo de separadores; nombres; R-4; R-5; archivo vacío. Solo datos sintéticos (R-7).
- **Hecho cuando**: las pruebas compilan y fallan por falta de implementación.

## T3 · Formatos oficiales en el dominio
- **Contexto**: `plan.md`, pruebas de T2, `packages/domain/src/formatos/`, `packages/domain/src/prevalidacion/`.
- **Hacer**: implementar `oficial-rce.ts`, `oficial-rve.ts`, `montos-oficial.ts` y `car.ts`; nombre oficial; registro (D-1, D-2); valores; R-3 a R-5; `DatosOficiales` en las filas. Sin `number` para dinero.
- **Hecho cuando**: T2 en verde y las pruebas existentes de `packages/domain` siguen en verde (las del provisional apuntan a `REGISTRO_PROVISIONAL`).

## T4 · Pruebas de BD, propuesta e importación (rojo)
- **Contexto**: `plan.md#contratos`, specs de `packages/db/src/schema/`, `packages/sire-archivo/src/txt/mapeo-*.spec.ts`, `apps/worker/src/trabajos/procesadores/generar-archivo*.spec.ts`.
- **Hacer**: pruebas de CA-12 (mismas filas con los fixtures de 041 y 044), CA-7 (columnas, `CHECK`, versión y auditoría en compras, alta de ventas, export con y sin columnas nuevas), CA-11 (RLS `ENABLE + FORCE` intacto) y del generador (razón social del cliente, `I=0`).
- **Hecho cuando**: compilan y fallan.

## T5 · Migración 0100, mapeo, persistidores, generar y DTO
- **Contexto**: `plan.md`, pruebas de T4.
- **Hacer**: migración `0100_formato_oficial.sql` y Drizzle; mapeo opcional en `sire-archivo`; persistidores de compras y ventas; `generar-archivo.ts` (cabecera con razón social, datos nuevos); DTO zod en `packages/shared` para el alta y la edición de compras y el alta de ventas; hallazgos de T4 (`resultados.md#T4`); endpoints existentes sin rutas nuevas.
- **Hecho cuando**: T4 en verde y las suites de `db`, `sire-archivo`, `worker` y `backend` afectadas en verde.

## T6 · Formularios y aviso de archivo vacío
- **Contexto**: DTO de T5 en `packages/shared`, formulario de edición de compras, alta de ventas, pantalla del archivo de 012b.
- **Hacer**: sección «Datos para SUNAT» (vencimiento, documento modificado, DAM, CAR de solo lectura, nombre del cliente) visible según el tipo de CP. Aviso de R-3 y aviso de filas sin datos (riesgo del plan).
- **Hecho cuando**: pruebas de componente en verde; los E2E de 012b y 014 siguen en verde.

## T7 · Ronda adversarial
- **Contexto**: `spec.md` (R-1 a R-7, CA-9), código de T3 y T5.
- **Hacer**: `*.adv.spec.ts` para CA-9; cruces de libro; datos nuevos maliciosos desde la propuesta y desde la edición; formato candidato en producción (D-2).
- **Hecho cuando**: hallazgos en `resultados.md` con severidad.

## T8 · Corregir hallazgos
- **Contexto**: hallazgos de T7.
- **Hacer**: corregir hasta dejar en verde las pruebas adversariales; los límites se proponen al usuario.
- **Hecho cuando**: sin hallazgos media/alta abiertos.

## T8b · Diálogo de datos en ventas
- **Contexto**: `plan.md#contratos-de-t8-r-8`, `resultados.md#T6`, componentes de T6.
- **Hacer**: ítem «Editar datos para SUNAT» en el menú de la fila de ventas, con el diálogo de compras adaptado (nombre del cliente, vencimiento, documento modificado; mezcla por dato).
- **Hecho cuando**: pruebas de componente en verde y suite del frontend en verde.

## T9 · Generador sintético para el PVSIRE
- **Contexto**: `plan.md` (archivo `pvsire/`), casos de CA-1.
- **Hacer**: script que escribe en una carpeta fuera del repo un ZIP por libro con todos los casos de CA-1 y una fila agregada; el RCE en dos variantes, `car: "vacio"` y `car: "propuesta"` (R-6). Recibe por argumento un RUC de prueba; nunca hay un RUC escrito en el código. Agregar a `resultados.md` las instrucciones para el usuario.
- **Hecho cuando**: el script corre en local y no lo ejecuta ningún CI.

## T10 · Validar en el PVSIRE (manual)
- **Contexto**: instrucciones de T9.
- **Hacer**: el usuario corre el script con un RUC de prueba, valida los dos ZIP en el PVSIRE y reporta «válido» o el código de error con el campo. Nada se envía a SUNAT.
- **Hecho cuando**: `resultados.md` registra el resultado de cada libro, sin datos.

## T11 · Ajustar según el PVSIRE y pasar a oficial
- **Contexto**: resultado de T10, `plan.md` D-2.
- **Hacer**: corregir lo que rechace el PVSIRE (R-2, Tabla 7) y repetir T10 hasta tener los dos válidos. Luego `oficial: true` y quitar `-candidato` (R-1).
- **Hecho cuando**: los dos ZIP son válidos y las suites afectadas están en verde.

## T12 · Verificar criterios
- **Contexto**: `spec.md`.
- **Hacer**: verificar CA-1 a CA-12 con evidencia (CA-12: diff vacío de las suites existentes y CI completo con E2E) en `resultados.md`.
- **Hecho cuando**: todos los CA están marcados con evidencia.

## T13 · Revisión final nivel A y desbloquear 032
- **Contexto**: `spec.md`, `plan.md`, diff de la rama, `docs/specs/032-envio-sire-ticket/{spec,plan,tasks}.md`.
- **Hacer**: revisión final. En la 032: actualizar el nombre (`080400`/`140400`), `codLibro` y la dependencia P-1 como resuelta.
- **Hecho cuando**: la revisión está aprobada y la 032 pasa a `aprobada` en ESTADO.

## T14 · Cerrar
- **Contexto**: `_plantilla/cierre.md`, `ESTADO.md`.
- **Hacer**: `cierre.md`, fila de ESTADO (siguiente migración libre: 0101), commit y PR solo si el usuario lo pide.
- **Hecho cuando**: ESTADO dice `hecha` con el detalle en `cierre.md`.
