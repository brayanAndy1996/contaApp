# Plan 072 · Corte 2: ventas en dólares y XML convertido

Líneas de `ef8a79d2`. Migración libre: 0117. Dos entregas independientes (P-7): **A**, XML convertido en compras, sin migración; **B**, ventas.

## Hoy
| Qué hace | Dónde |
|---|---|
| Convierte otra vez resumen, impacto y prorrata | `domain/src/ventas/resumen.ts:91-98`, `prevalidacion/resumen.ts:188-195`, `prorrata/meses.ts:182-190` |
| Exige cliente multiplicando por el TC | `prevalidacion/oficial.ts:99-104` |
| Guarda los dólares del alta; TC opcional | `backend …/ventas.service.ts:353-367`, `shared/src/ventas/esquemas.ts:86` |
| Rechaza corregir en USD (también el trigger) | `ventas/corregir.ts:72`, `0116:56` |
| IGV a ±0.01 en toda moneda | `prevalidacion/ventas.ts:57`, `dinero/tasas-igv.ts:129` |
| Lupa: ventas compara dólares con soles; compras no compara | `detalle-venta.ts:37-74`, `compras/detalle.ts:143` |
| Un XML USD solo aporta glosas a una fila en soles | `reglas/entrada.ts:339-341` |
| El archivo de ventas no lleva marca ni avisos | `generar-archivo.ts:485`, `db/src/archivos/avisos-moneda.ts:39` |

## Entrega A · Contratos
```ts
// ubl/en-soles.ts
function totalesEnSoles(d: DetalleXml, tc: string): TotalesXml | null; // cada cifra × TC; total = suma si el XML cuadra, si no total × TC; null: TC inválido, monedas mezcladas o desborde
function difiereDelXml(soles: Money, xml: Money, columnas: Entero): boolean; // |dif| > 0.01 × max(1, columnas distintas de 0.00)
```
- `XmlInterno.convertido: boolean`. Solo con montos PEN, documento y XML en USD y TC válido. Un `convertido` obliga `requiereConfirmacion`; diferencias de hasta 0.01 no se mueven. R-RED lo ignora y conserva su sugerencia por umbral.
- Lupa: `comparacion[].xmlOriginal` (dólares) junto a `xml` (soles); `comparable` pasa a `true` si se convirtió.

## Entrega B · Dominio
```ts
// ventas/moneda-montos.ts
interface MontosVentaGuardados extends DocumentoMoneda { origen: "sire" | "manual"; monedaMontos: "PEN" | null }
function monedaDeMontosVenta(v): Moneda;  // ÚNICO sitio que supone P-1: sire con TC = PEN; manual sin marca = USD
function ventaPorConfirmar(v): boolean;
function ventaEnSoles(m: MontosVenta, d: DocumentoMoneda): MontosVenta; // 12 componentes, total = suma
```
- Nadie más decide la moneda, tampoco el SQL: la prorrata sigue recibiendo las USD una a una, con origen y marca.
- `FilaReemplazoVenta.moneda` (la del documento) y los campos de `MontosVentaGuardados` son **obligatorios** en resumen, corrección, previo y prorrata: así no compila quien los olvide.
- `toleranciaIgv` en `igvAceptableSuma` e `ivapCuadra`. `MONTOS_POR_CONFIRMAR` también en ventas. Aviso `usd_sin_comprobar` → `usd_por_confirmar`.
- Huella: `[documento, montos]` si difieren, como compras; en PEN no cambia.

## BD (0117)
- `venta.moneda_montos` y `venta_version.moneda_montos`: `text`, sin valor por defecto, CHECK `NULL` o `'PEN'`, `NOT VALID`. Sin reescritura.
- `venta_version.accion` suma `convertir` y `confirmar`. El trigger admite en USD: `corregir` con marca `PEN`, TC y sin estar por confirmar; `convertir` y `confirmar` solo en una manual por confirmar; `original` copia la marca de `venta`. `cero` acepta la marca vacía: la escribe la versión anterior durante la migración.
- Lectura: una versión `cero` sin marca vale `PEN`.
- RLS y permisos, sin cambios (`GRANT` por tabla; `venta_inmutable`, 0101, compara la fila entera).
- **Distinto de compras:** la fila del SIRE se guarda **sin marca**. `venta` es inmutable y P-1 no está comprobado: si falla, no hay datos que reparar.

## HTTP (`sire.clasificar`)
| Ruta | Cambio |
|---|---|
| `POST …/ventas/vista-soles` | `{ moneda: "USD", tipoCambio, montos }` → soles; no escribe |
| `POST …/ventas/:id/moneda-montos` | `{ versionBase, decision: "convertir" \| "ya_en_soles" }` → `VentaDto` |
| `POST …/ventas` | TC obligatorio en USD |
| `…/corregir` y vista | Aceptan USD; 409 `montos_sin_confirmar`, `venta_sin_tipo_cambio` |
| Listado, resumen, versiones | `estadoMontos`, `porConfirmar`, moneda por versión |

## Consumidores
Resumen, grilla, alta, cruce SOL (prellena dólares), corrección, historial, lupa, Excel, previo, generación, avisos de versión y envío, prorrata, IGV estimado, auditoría. Mock: F002-1 pasa a 660.00 + 118.80; los emitidos de SOL siguen en dólares.

## Datos existentes
- Del SIRE: sin cambios. Manuales USD: por confirmar.
- Previo abierto o generación en cola con ventas USD: `resumen_cambiado`; se revisa de nuevo.
- Archivos antiguos: aviso si llevaban una manual en dólares, o una del SIRE excluida o en 0.00 con IGV (impacto inflado). Una manual ya quitada no deja rastro: sin aviso.

## Despliegue y vuelta atrás
1. **Detener:** «Imágenes» y `actualizar.sh` se lanzan a mano; fusionar no publica. El PR de B no se fusiona sin V0 «en soles». A sale sola.
2. **V0 dice «en dólares»:** B no se publica; se rehacen R-6 y su CA. No hay nada que deshacer.
3. **Publicar B:** respaldo, 0117, backend y worker juntos (`actualizar.sh`).
4. **Se descubre después:** hacia adelante. Cambiar `monedaDeMontosVenta` devuelve las del SIRE al cálculo de hoy, sin tocar datos; además (B13): `ventas/corregir.ts` y `prevalidacion/ventas.ts` (dominio), `estadoMontos` (`ventas/apoyo.ts`), `archivos/avisos-moneda.ts`, `generar-archivo.ts` y los rótulos «en soles» del frontend; lo corregido, convertido y agregado lleva `PEN` y sigue bien. Se revisa lo generado y declarado entretanto.
5. **No volver a la versión anterior:** convertiría otra vez lo marcado `PEN`.

## Riesgos
- **P-1 falso:** IGV de menos, sin señal. Lo cubren V0 y el punto único.
- **Olvidar un consumidor:** tipos obligatorios y una prueba que cruza las mismas cifras en todos.
- **Notas de un periodo anterior con base y descuento en USD:** dos redondeos por suma; el adversario prueba el límite de R-5.
- **Importar un archivo propio con USD en dólares** (guía 07): entra como SIRE y se tomaría por soles. La vista previa y la guía lo dirán.
- **Agregada antigua ya convertida:** la descarga la compara con sus dólares y puede salir «distinta»; solo es un aviso.
