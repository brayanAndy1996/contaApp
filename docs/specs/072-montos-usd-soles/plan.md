# Plan 072 · Montos en soles para comprobantes en dólares

Corte 1. Rutas verificadas contra `3a33ec4`; `main` termina en la migración 0112.

## Idea
`MontosComprobante.moneda` dice en qué moneda **están** los montos; la del documento viaja aparte. Montos en `USD` solo quedan en una agregada «por confirmar» o en una fila del SIRE sin TC. Así `resumirCompras`, `resumirCambios` y `convertirAPen` no cambian: solo cambia quién les arma la fila.

## Contratos · Dominio (`packages/domain/src`)
```ts
// dinero/documento.ts (tipo); dinero/tasas-igv.ts (internos, como igvAceptable)
interface DocumentoMoneda { readonly moneda: Moneda; readonly tipoCambio: string | null }
function toleranciaIgv(montos: Moneda, d: DocumentoMoneda): Tolerancia; // R-5 solo con montos PEN, documento USD y TC válido; si no, TOLERANCIA_IGV
function igvAceptable(bi: Money, igv: Money, tasas: readonly VigenciaTasa[], tol: Tolerancia): boolean;
// compras/moneda-montos.ts (públicos)
interface MontosGuardados extends DocumentoMoneda { readonly origen: "sire" | "agregada"; readonly monedaMontos: "PEN" | null }
function monedaDeMontos(c: MontosGuardados): Moneda; // PEN si la marca o el documento son PEN; sire: PEN con TC, USD sin TC; agregada: USD
function montosPorConfirmar(c: MontosGuardados): boolean; // agregada con montos en USD
function altaEnSoles(m: MontosComprobante, d: DocumentoMoneda): MontosComprobante; // única conversión al entrar: PEN igual; USD, convertirAPen
```
- `igvAceptable` sigue siendo la decisión única de la 053; `tasasIgvDe` no cambia. Compras pasa `toleranciaIgv(...)`; ventas, `TOLERANCIA_IGV`.
- `FilaEvaluable` y `aplicarEdicion` (4.º argumento) exigen `documento`; `FilaReemplazo` exige `moneda` (la del documento), que lee `monedaDe`. `CompraEvaluable`, `CompraParaReemplazo` y `CompraLeidaPlana` ganan `origen` y `monedaMontos` donde falten.
- Obligatorios a propósito: un valor por defecto repetiría el error sin avisar (053 D-1).
- `FilaInterna` gana `glosasXml` (XML propio en la moneda de los montos **o** del documento); solo la usa R-GP.
- Error nuevo `MONTOS_POR_CONFIRMAR`: agregada con montos en USD.
- `canonHuella` sigue en `h2`; la moneda pasa a `[documento, montos]` solo si difieren.

## Contratos · BD
Migración `0113_moneda_montos` (dos columnas que admiten vacío, sin valor por defecto):
- `compra_version.moneda_montos text`, CHECK `IS NULL OR = 'PEN'`, `NOT VALID`.
- `archivo_generado.montos_en_soles boolean`: el worker escribe `true` en compras; vacío = ventas (P-1) o generado antes de la 072.
- Sin tocar RLS ni permisos: los GRANT son por tabla. `compra_version_datos_completar` (0101) compara la fila entera y ya impide cambiar la columna. Los triggers de 0038 y 0040 no la miran.
- Sin reescritura ni recorrido de la tabla: bloqueo breve. Sin índice nuevo: siempre se filtra por cliente y periodo.
- `aplicar_reglas_historial` (0052, 0100) no la nombra: su versión 2 queda vacía y, al ser del SIRE, vale soles.

`CompraLeida`, `DatosVersion` y `VersionFila` llevan `monedaMontos`; entra en `mismosDatos` (sin eso, «Ya están en soles» no se podría deshacer). `insertarCompras` escribe `PEN`, salvo USD sin TC. `CompraParaResumen` trae la marca vigente. `listarCompras` acepta `montos: "por_confirmar" | "por_revisar"`. `contarMontosUsd(tx, cliente, periodo)` → `{ porConfirmar, porRevisar }`. `avisosMonedaDeArchivos(tx, ids)` → `Map<id, { agregadasEnDolares, impactoInexacto }>`, solo con `montos_en_soles` vacío y según la versión vigente en `generado_en`.

**Por revisar:** SIRE, USD con TC, marca vigente vacía, `n > 1` y (total distinto del de la versión 1, o una versión `sugerencia` cuya versión previa se evaluó con un XML no simulado).

## Contratos · HTTP (`packages/shared`, permiso `sire.clasificar`)
| Ruta | Cambio |
|---|---|
| `POST …/compras/masivas/moneda-montos` | `{ items, decision: "convertir" \| "ya_en_soles" }` → `InformeMasiva`; hasta 5.000 |
| `POST …/compras/vista-soles` | `{ moneda: "USD", tipoCambio, montos }` → `{ montos }` en soles; no escribe |
| `GET …/compras?montos=` | Filtro; `FilaCompraVista.estadoMontos`: `en_soles` (por defecto), `por_confirmar`, `por_revisar` |
| `GET …/compras/resumen` | `montosUsd: { porConfirmar, porRevisar }` |
| `GET …/detalle` (lupa) | `comparable: boolean` (por defecto `true`); `false` si montos PEN y documento y XML en USD: ninguna fila «difiere» |
| Versiones y envíos | `avisosMoneda?: { agregadasEnDolares, impactoInexacto }` |
| Ventas y prorrata | Avisos `usd_sin_comprobar` y `ventas_usd_sin_comprobar` |

Nombres en `shared` (T3/T5): `masivaMonedaMontosSchema`, `vistaSolesSchema`, `vistaSolesRespuestaSchema` (montos con `total`); filtro `montos` sin `en_soles`; `avisosMoneda` (booleanos) en versión, envío, detalle y resumen de envío; `usd_sin_comprobar` (resumen de ventas y mes de prorrata) y `ventas_usd_sin_comprobar` (IGV estimado). `estadoMontos`, `montosUsd` y `comparable` tienen valor por defecto: en el tipo de salida son obligatorios.

`ACCIONES_VERSION` suma `convertir_soles` y `confirmar_soles`. `CODIGOS_RECHAZO_MASIVA` suma `montos_ya_confirmados`. «Convertir» vale solo por confirmar; «Ya están en soles», también por revisar. Alta a mano y desde XML siguen recibiendo dólares y TC.

## Mock
`ReferenciaXml` gana `montosEn`; el UBL sintético divide entre el TC, con enteros. Fixture F001-4062: SIRE 0.50 / 0.10 / 0.60; su XML sigue en 0.15 / 0.03 / 0.18. Los totales de la guía (1,090.19) no cambian.

## Despliegue
- `actualizar.sh` migra con la app anterior en marcha y luego reinicia todo. Lo que escriba en ese rato queda con marca vacía: por confirmar, nunca mal marcado. Por eso no hay valor por defecto.
- **Previo abierto o generación en cola:** si hay compras USD, cambia la huella y responde `resumen_cambiado`; se vuelve a revisar. Sin USD no cambia.
- **Sugerencias guardadas:** `sigueVigente` las vuelve a evaluar y rechaza las viejas; luego, «Volver a evaluar».
- **Sin vuelta atrás simple:** la versión anterior convertiría otra vez las altas nuevas. Se corrige hacia adelante.

## Riesgos
- **Pruebas que fijan lo viejo:** las cambia el tester (T1, T3, T6) y anota el motivo en `resultados.md`; un `*.adv.spec.ts` solo cambia de oráculo. Lista: `git grep -lE "USD|tipoCambio" -- '*.spec.ts' '*.spec.tsx' packages/domain/tests 'apps/*/test' fixtures tests`. Las de ventas, prorrata y cruce no se tocan, salvo los avisos nuevos.
- **Compilación rota entre T2 y T8:** esperado; el CI se mira desde T8.
- **Superficie pública:** sumar los tres exports a `ronda2b.adv.spec.ts` (R2b-1).
- **Rendimiento:** «por revisar» solo se calcula en filas USD con marca vacía; medir con 5.000 compras (RNF-031).
