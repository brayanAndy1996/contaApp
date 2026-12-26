# Plan 058a · Ver y excluir

Solo la entrega 1. Rutas verificadas contra `173faff`. **Sin migración**: la 0114 sigue libre para la 058b.

## Idea
El servidor filtra, ordena y suma; el navegador solo muestra. El listado por defecto (fecha, serie, número) y el resumen no cambian. Lo nuevo se lee aparte, como los estados de la 072.

## Columnas
| Id | Sale de |
|---|---|
| `vencimiento` | `datosOficiales.fechaVencimiento`, ya en la fila |
| `tipoCambio` | `tipoCambio`, ya en la fila; la celda «Moneda» no cambia |
| `glosa` | Campo nuevo `glosa` |
| `estado` | `estadoDeCompra(fila)`; si está excluida, debajo el motivo o «Sin motivo registrado» |
| `origen` | `origenDeCompra(fila)`, con el campo nuevo `corregida` |

Orden del centro: fecha, vencimiento, moneda, tipoCambio, glosa, origen, destino, estado, alertas y montos. No se ocultan las fijas de 015 P-8: casilla, tipo, comprobante, proveedor, total, lupa y acciones.

## Contratos · `packages/shared/src/compras`
```ts
motivoExclusionSchema // textoDeUnaLinea (sin controles, U+2028/9 ni medio emoji) → trim → 1 a 200, conAlgoVisible
// obligatorio en excluirCompraSchema y masivaExcluirSchema, sin mirar el origen
glosa: { texto: string /* ≤ 200 */, mas: number } | null // .default(null), en FilaCompraVista
corregida: boolean                                      // .default(false)
estadoDeCompra(f): "excluida" | "con_observacion" | "ok"
origenDeCompra(f): "a_mano" | "sunat" | "sunat_corregida"
ORDENES_COMPRAS // tipo, comprobante, proveedor, fecha, las 5 nuevas, moneda, destino, alertas, 10 montos y total
listarComprasSchema += orden (por defecto fecha), sentido (asc | desc; por defecto asc)
totalesComprasQuerySchema // los filtros, sin cursor, limite, orden ni sentido
totalesComprasSchema = { n, casilleros: montosCompraSchema, porConfirmar, sinConvertir }
```
Fijado en T1: `totales.sinConvertir` es un contador entero; los ids de orden son `tipoCambio`, `biDg`…`total`; en `alertas`, sin reglas cuenta como vacío y va al final.

Ruta nueva: `GET …/compras/totales?<filtros>`, permiso `clientes.ver`, en un controlador propio registrado antes que el de `:compraId`. Sus errores son los del resumen, con 422 `resumen_fuera_de_rango`.

## Contratos · `packages/db/src/compras/lectura.ts`
- `listarCompras` acepta `orden` y `sentido`. Una sentencia fija por columna, de un mapa cerrado; la petición nunca entra en el texto. Fecha ascendente usa la sentencia y el cursor de hoy.
- **Orden estable:** clave (vacíos al final en ambos sentidos), y siempre fecha, serie, número e id ascendentes. El cursor añade `{ o, d, k }`; si no coincide con la petición o `k` no es de su tipo, 400.
- **Claves:** proveedor y glosa, 60 caracteres con `"und-x-icu"` (ya exigida por la 0016); montos y TC, `numeric`; destino, DG < DGNG < DNG < Mixta < Sin base; estado, con observación < OK < excluida; origen, a mano < SUNAT < corregida; alertas, sus reglas en texto.
- **Sin índices:** cada página ya calcula el periodo entero por `compra_lectura_idx`; 5.000 filas se ordenan en memoria.
- `idsDelFiltro(tx, cliente, periodo, filtros)` comparte el `WHERE` con el listado. `leerLoteParaResumen` acepta `ids`.
- `leerExtrasGrilla(tx, ids)` → `Map<id, { corregida, glosa }>`. `corregida`: SIRE con algún monto distinto del de la versión 1, por valor. `glosa`: primer ítem del XML vigente (mayor `n`) si no es simulado; extrae solo esos dos datos del `jsonb`.

## Backend (`apps/backend/src/modules/compras`)
- **Totales:** `totales.service.ts`, en una sola foto: ids del filtro → lotes → `aCompraResumen` y `resumirCompras`, sin otra fórmula. En «excluidas» pasa `excluida: false`. `n` cuenta **todas** las compras del filtro, también las que no suman por no tener tipo de cambio; `sinConvertir` (`filasSinConvertir`) dice cuántas son. `porConfirmar` usa `montosPorConfirmar` y cuenta solo las que suman.
- **Motivo:** fila y lote, por el esquema. R-GP escribe «Gasto personal (R-GP): <palabra>», cortado a 200; una sugerencia antigua sin palabra, «Gasto personal (R-GP)». `/descartar` no lo pide; `/excluir` sí, también en una agregada (ahí no se guarda: se descarta, 014 DU-16).
- `aFilaVista` exige los extras en todas las respuestas con fila: si faltaran, la celda se borraría al editar.
- **Excel:** sin columnas nuevas; en «Excluidas», «Sin motivo registrado» donde falte.

## Frontend
- **Preferencia:** `localStorage["contapp.compras.columnas"] = {"v":1,"ocultas":[…]}`. Ids desconocidos o fijos se ignoran; JSON roto u otra versión, los valores iniciales; sin almacenamiento, vale en memoria. Es por navegador.
- **Ordenar:** clic en el encabezado (`aria-sort`) o lista «Ordenar por», accesible con teclado y en celular. Si hay una fila en edición, primero se guarda; si no se puede, no ordena. Conserva filas y selección hasta el primer bloque. Se ordena dentro de cada sección.
- **Pie:** fila fija abajo, dentro de la grilla y alineada con las columnas. Se vuelve a pedir con cada filtro y cada `recargarResumen`. Si falla, «No se pudieron calcular los totales» y «Reintentar»: el navegador nunca suma.

## Exclusiones antiguas y despliegue
No se toca ninguna fila: `motivo` sigue admitiendo vacío, y deshacer o rehacer una exclusión antigua la deja sin motivo. No hay esquema que migrar ni riesgo con la versión anterior en marcha. Una pestaña vieja que excluya sin motivo recibe 400: se recarga.

## Rendimiento (CA-13)
- **Servidor:** mediana de 3 en `lectura.int.spec.ts` y `totales.int.spec.ts`, con 5.000 filas y XML subidos.
- **Navegador:** `volumen.e2e.ts` mide hasta ver las primeras filas ordenadas (bloque de 1.000) y el pie. Hoy, el listado completo tarda unos 0,14 s en el servidor.

## Pruebas que fijan lo viejo
Las cambia el tester (T1, T4, T6, T12), con el motivo en `resultados.md`; un `*.adv.spec.ts` solo cambia de datos u oráculo. Lista: `git grep -nE "excluir|Motivo \(opcional\)|ORDEN_COLUMNAS|GrillaCompras" -- '*.spec.ts' '*.spec.tsx' tests`, sin ventas.

## Riesgos
- **Fila que cambia entre dos bloques** al ordenar por monto: `fusionar` quita la repetida; la saltada vuelve al recargar. El pie no depende de lo cargado.
- **1366 px:** con las fijas de 015 P-8 quedaban unos 110 px para el resto; resuelto el 2026-12-26 (ver «Desvíos»).
- **Resumen con versión 1 fuera de rango (H-058-4):** el pie solo suma lo vigente (`aCompraDelPie`). El resumen compara con la versión 1, así que sigue dando 422 `resumen_fuera_de_rango` si esa suma no cabe en `NUMERIC(14,2)`, aunque el pie sí salga.
- **Montos por confirmar:** se ordenan por el valor guardado (dólares).
- **Compilación entre T2 y T9:** el CI se mira desde T11.

## Desvíos
- **Fijas por ancho (usuario, 2026-12-26):** cambia 015 P-8 solo de 1024 a 1440 px: casilla, comprobante y total; tipo, proveedor, lupa y acciones van en el centro (orden: casilla, comprobante, tipo, proveedor, …, lupa, acciones, total). A 1366 px quedan 672 px para las no fijas. Los avisos del pie, en «Proveedor», se desplazan con ella.
- **Marcas del comprobante:** una por línea, dos como máximo, y el resto en «+N»; el chip de gasto se recorta (entero en `title` y para lectores de pantalla).
