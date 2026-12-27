# Plan 058b · Corregir la fecha y el tipo de cambio

Verificado contra `4aaa09e8`. Lleva la migración **0114**; la 059b, la 0115.

## Idea
`compra` no cambia nunca. Cada versión guarda la corrección o vacío («la del original»). Las lecturas entregan en `fecha` y `tipoCambio` lo **vigente**: cuadre, reglas, grilla, Excel, previo, archivo y huella lo toman sin otra fórmula. Se corrige en un diálogo del menú de la fila.

## BD · `0114_compra_correccion`
- `compra_version.fecha_corregida date` y `tipo_cambio_corregido numeric(7,3)`, vacías y sin valor por defecto.
- CHECK `NOT VALID`: `tipo_cambio_corregido IS NULL OR (tipo_cambio_corregido BETWEEN 1 AND 9.999 AND moneda_montos IS NOT DISTINCT FROM 'PEN')`. Con `= 'PEN'`, una marca vacía pasaría. Así cumple R-8: sin marca, el TC vigente **es** el original y `monedaDeMontos` no cambia.
- Solo catálogo, sin recorrer la tabla. RLS, permisos y triggers, intactos; el de 0101 ya impide cambiar las columnas nuevas.

## `packages/db/src` (`schema/compras.ts`, `compras/`)
- `DatosVersion` gana `fechaCorregida` y `tipoCambioCorregido` (`string | null`), obligatorios. `CompraLeida`, `fechaOriginal` y `tipoCambioOriginal`. Un valor igual al original se guarda vacío.
- `COLUMNAS_LEIDA`, lote del resumen, historial, orden y cursor: `coalesce(corregida, original)`. `CompraParaResumen` suma `tipoCambioOriginal`; `VersionHistorial`, `fecha` y `tipoCambio`.
- Entran en `insertarVersiones`, `conVersion`, `datosDe`, `aDatos`, `mismosDatos` (deshacer y edición simultánea), `REGLA_HISTORIAL` y `CORREGIDA`.
- `existentes.ts` y `avisos-moneda.ts` no cambian: usan el original. Toda lectura que busque por fila va en `porIndice`.

## `packages/domain/src`
```ts
// dinero/cociente.ts (interno): a / tc a 2 decimales con centimosDeCociente
// comprobante/convertir.ts (interno): inversa de convertirAPen; por columna, total = suma
function convertirADolares(m: MontosComprobante, tc: TipoCambio): MontosComprobante
// compras/corregir.ts (público)
type EleccionSoles = "convertir" | "mantener"
function corregirCompra(c: CompraCorregible, cambios: { fecha?; tipoCambio?; soles?: EleccionSoles }): ResultadoCorreccion
// ok: fecha, tipoCambio, montos, monedaMontos, dolares | null, cuadre, avisos
// rechazo: solicitud_invalida | montos_sin_confirmar | requiere_eleccion_soles (motivo: sin_tc | soles_editados)
```
- `CompraCorregible`: fila vigente, periodo, `estadoMontos`, `totalReferencia` (el total con que los soles salieron del TC vigente; `null` si se editaron o confirmaron a mano) y `partida` (los soles que devuelve volver a su TC).
- **TC con soles:** `convertirAPen(convertirADolares(montos, anterior), nuevo)`. Con un TC anterior ≥ 1.000 se recuperan los dólares exactos, aun tras varias correcciones. Soles sin TC anterior: solo cambia el TC.
- **Elección obligatoria:** SIRE sin TC (`convertir` = × TC nuevo), o soles editados o confirmados a mano (`totalReferencia`, P-11). `mantener` no toca montos. Siempre marca `PEN`.
- **Solo fecha:** montos y total idénticos, aunque no cuadren; `aplicarEdicion` solo da el cuadre.
- Un valor igual al vigente no cuenta; sin cambios, `solicitud_invalida`. También un TC en PEN o una fecha fuera de 2000-01-01 a fin del periodo.
- **Avisos:** `igv_no_cuadra`; `revisa_tipo_cambio` (USD, fecha sin TC, salvo 07, 08, 87 y 88).
- **Decisiones de B2** (orquestador, 2026-12-27; pruebas en `corregir-decisiones.spec.ts`):
  1. «Convertir» una fila sin TC cuyo total no cuadra: el total es la suma, como en una fila con TC.
  2. `soles` que la fila no pide: `solicitud_invalida` (también con solo la fecha, o en soles que nunca tuvieron TC). Excepción: `convertir` donde ya se recalcula solo da lo mismo que no enviarlo.
  3. `igv_no_cuadra`: solo si el IGV de algún destino cuadraba y deja de cuadrar, sea por la fecha o por el TC.
  4. Un monto que no cabe en NUMERIC(14,2): `solicitud_invalida`, sin escribir, como en las demás acciones.
  - Con TC anterior y `totalReferencia` `null`, pide elegir (`soles_editados`). El TC corregido sale con 3 decimales.
- `resumirCompras` y `resumirCopias`: una fila del SIRE cuyo original no convierte y cuya vigente sí suma solo en lo vigente y no sale en `filasSinConvertir`.
- `prepararCompras`: avisos `FECHA_CORREGIDA` y `TC_CORREGIDO` por fila del SIRE no excluida que difiera del original, antes que los demás. No bloquean ni entran en la huella.

## HTTP (`packages/shared`; permiso `sire.clasificar`)
| Ruta `POST …/compras/:compraId/` | Cambio |
|---|---|
| `corregir` | `{ versionBase, fecha?, tipoCambio?, soles? }` → `AccionCompraRespuesta` |
| `corregir/vista` | Igual, sin `versionBase`; no escribe → `{ antes, despues \| null, dolares \| null, eleccion \| null, cuadre \| null, avisos }` |

Acción de versión `corregir`. Errores: 409 `montos_sin_confirmar`, 422 `requiere_eleccion_soles`. `versiones[]` gana `fecha` y `tipoCambio`, opcionales.

## Backend y worker
- `acciones.service.ts`: `corregir` por `deFila` (alcance, estado, bloqueo, `versionBase`, `conMarca`, reglas) y `vistaCorregir` como `calcular`. `totalReferencia` y `partida` salen de `procedenciaDeSoles` (`referencia.ts`), que recorre las versiones leídas tras el bloqueo; deshacer y rehacer toman la procedencia de la versión que copian (`operacionTratadaId`). «Recalcular» con el mismo resultado (montos muy pequeños) no se distingue de «Dejar»: se vuelve a preguntar. `arrastrar` y `transformarEditar` copian las correcciones.
- `acumulado.ts`: la versión 1 y `tiposCambioDe` usan `tipoCambioOriginal`.
- `obtener-xml.ts` (mock): con los montos de la versión 1 van su fecha y TC originales.

## Efectos
- **Huella:** `h2` ya lleva fecha, TC y montos; un previo abierto o una generación en cola responde `resumen_cambiado`. Archivos generados, intactos.
- **Re-descarga:** compara con el original; completar datos para SUNAT no toca la corrección.
- **Lote:** las masivas conservan la corrección.

## Pantalla (`apps/frontend`)
`corregir-compra.tsx` y `lib/corregir-compra.ts` (vista con espera, como `useVistaSoles`); menú, historial, `lib/{compras,archivos}.ts`. El navegador no calcula. «Guardar» exige una vista al día y, si toca, la elección.
- Menú: «Corregir fecha y tipo de cambio»; en PEN, «Corregir fecha».
- Tabla: casillero, dólares, antes, después.
- Elección: «Recalcular los soles» / «Dejar los soles como están»; sin TC, «Convertir a soles» / «Ya están en soles».
- «Cambiaste la fecha: revisa el tipo de cambio.» · «El IGV ya no cuadra con las tasas de esa fecha.» · «Primero confirma si los montos están en dólares o en soles.»
- Previo: «El SIRE propone 05/01/2027 y se enviará 28/12/2026.»

## Despliegue
Migrar con la versión anterior en marcha es seguro: lo que escriba queda vacío. Orden: migración, worker, backend con frontend; `actualizar.sh` reinicia todo junto. Un worker anterior no genera con correcciones (otra huella). Tras la primera corrección no se vuelve atrás: la versión anterior perdería el TC y dejaría los soles recalculados.

## Riesgos
- **P-11 abierta:** se construye (a), que nunca recalcula sin elección; (b) y (c) solo quitan esa condición.
- **TC anterior menor que 1.000** (alta mal tecleada): los dólares pueden variar céntimos; se ven en la tabla.
- **Volver a mano al TC original** devuelve los soles del SIRE (en una agregada, los de su alta o conversión) si desde entonces los montos solo cambiaron por `corregir`; excluir, restaurar y deshacer no lo impiden. Si se editaron, reclasificaron (también «Según historial») o se aceptó una sugerencia que los movió, se confirmaron los soles, se calculan y pueden diferir en céntimos; «Deshacer» devuelve lo exacto. Encadenar correcciones no acumula diferencia: con TC de 1.000 o más se recuperan siempre los mismos dólares.
- **SIRE sin TC:** hoy no entra (P-10). Grilla y Excel la rotulan «en soles»: queda para P-10.
- **SUNAT:** confirmar en el primer envío real que acepta lo corregido (P-2).
