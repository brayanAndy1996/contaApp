# Plan 053 · Tasas de IGV con vigencia

Propuesta para revisar tras aprobar la spec (asume P-1 a P-4 con la recomendación). Rutas verificadas contra `main` 5038cd5.

## Archivos
| Acción | Ruta | Para qué |
|---|---|---|
| crear | `packages/domain/src/dinero/tasas-igv.ts` | Tabla R-1, `tasasIgvDe` e `igvCuadraConAlguna` |
| modificar | `packages/domain/src/dinero/igv.ts`, `index.ts` | `TASA_IGV_10_5` y `TASA_IGV_15`; exports |
| modificar | `packages/domain/src/prevalidacion/aritmetica.ts`, `ventas.ts` | `igvAceptable` recibe las tasas; se calculan de `fechaEmision`, tipo y `datosOficiales.modificado.fecha` |
| modificar | `packages/domain/src/reglas/{tipos,entrada,motor,r-mix,explicaciones}.ts` | `FilaEvaluable` gana fechas; R-MIX con las tasas vigentes; `mix(igv, bi, tasas)` |
| modificar | `packages/domain/src/compras/{evaluar,edicion}.ts` | `CompraEvaluable` y `aplicarEdicion` reciben las fechas |
| modificar | `apps/backend/src/modules/compras/{transformar,acciones.service}.ts` | Llamadas a `aplicarEdicion` con las fechas de la compra |
| revisar | `apps/backend/src/modules/compras/evaluable.ts`, `apps/worker/src/trabajos/persistidores/compras-evaluar.ts` | `CompraLeida` (`packages/db/src/compras/tipos.ts`) ya trae `fecha`, `tipoDoc` y `datosOficiales.modificado`: comprobar que llegan a `CompraEvaluable` |
| modificar | `docs/01`, `docs/02` (RF-082), `docs/guia/{00,08,09,10,12}*`, `docs/curso/{10,12}*` | CA-11; regenerar `web/contenido.js` con `construir.mjs` |

## Contratos
```ts
interface VigenciaTasa { readonly tasa: TasaIgv; readonly texto: string; readonly desde: string | null; readonly hasta: string | null } // AAAA-MM-DD
interface FechasTasa { readonly tipo: string; readonly emision: string; readonly modificado?: string }
function tasasIgvDe(f: FechasTasa, tabla?: readonly VigenciaTasa[]): readonly VigenciaTasa[]; // 18 % primero, sin repetir
function igvCuadraConAlguna(bi: Money, igv: Money, tasas: readonly VigenciaTasa[]): boolean;
```
- Las fechas se comparan como texto AAAA-MM-DD: sin `Date` ni `number` (lint de `dinero/`).
- Sin cambios en HTTP, BD ni cola.

## Decisiones
- **D-1 · Fecha obligatoria en los contratos internos.** `CompraEvaluable`, `FilaEvaluable` y `aplicarEdicion` la **exigen**: con un valor por defecto, un llamador que la olvide volvería a dar falsas alarmas sin error. Cuesta actualizar ayudas de prueba.
- **D-2 · `igvAceptable` conserva sus guardas** (base 0 o signo contrario → no cuadra, H-012-1) antes de mirar tasas.
- **D-3 · `rangoGravado` no cambia**: `PASOS_MAX = 12` alcanza para tasas ≥ 10 %.
- **D-4 · `TASA_IGV_18` y `TASA_IGV_10` siguen exportadas** (las usan mocks y generadores).
- **D-5 · Hallazgos ya guardados:** no se migran. «Volver a evaluar» los rehace en periodos abiertos; los demás se reabren si hace falta.

## Riesgos
- **Pruebas que fijan lo viejo.** Listas: `git grep -l "18 ?% ni (al )?10"` y `git grep -l TASA_IGV_10`. Las que usan 10 % con fecha de 2026 **deben** cambiar: las edita el tester (nunca el backend) con el motivo en `resultados.md`. Un `*.adv.spec.ts` solo cambia de oráculo, no se relaja.
- **Superficie pública fija:** `packages/domain/src/ronda2b.adv.spec.ts` (R2b-1) lista los exports; hay que sumar los nuevos.
- **Previo abierto al desplegar:** si cambia un texto puede cambiar la huella y pedir revisar otra vez; es el comportamiento normal de 012b.
- **Mixta que coincide con otra tasa:** una tasa más por año sube un poco la posibilidad de no detectar una mixta. Aceptado: pesan más las falsas alarmas.

## Desvíos
- **T4 · `compras/hallazgo-vista.ts` y `compras/aceptar.ts`** no estaban en la tabla: `detallarHallazgo(h, fechas)` rehace el texto de R-MIX y `aplicarSugerencia` lo compara con el re-evaluado; sin las fechas, aceptar daba `revisar_de_nuevo`.
- **T4 · Fecha del documento modificado vacía:** «» (columna NULL) es «desconocida», decidido solo en `tasasIgvDe`.
- **T5 suma** `compras/vistas.ts` (backend) y `persistidores/compras-historial.ts` (worker): exigen las fechas.
- **T7 · La función única de R-4 es `igvAceptable`** (con las guardas de D-2), movida a `dinero/tasas-igv.ts` sin exportarla en el paquete; `igvCuadraConAlguna` queda como la comparación con tolerancia que usa por dentro.
- **T7 · `completar` re-evalúa** (`packages/db/src/{datos-sunat,xml/reevaluar}.ts` y `persistidores/evaluador-periodo.ts`, compartido con «Volver a evaluar») las compras que ganan la fecha del documento modificado.
