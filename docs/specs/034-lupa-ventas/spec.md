# Spec 034 · Lupa de ventas

Estado: aprobada
Nivel de riesgo: C — §2.1: (1) no: no cambia montos, reglas ni el archivo de 012b; (2) sí, acotado: rutas nuevas con el guard, parser y storage de 016 ya atacados; (3) no; (4) no: el parser no cambia. P-1 y P-2 resueltas en (a) lo mantienen en C.
Cubre: RF-090 a RF-093, RF-096, RF-098, RF-099 (ventas) · HU-20, HU-22 · notas [lupa de ventas] de ESTADO y (d) de 016 T24.

## Objetivo
Que el contador abra la lupa de una venta y vea el comprobante (cabecera, ítems, comparación SIRE vs XML) con el modal de 016, y pueda subir su XML. La lupa de compras pasa a ofrecer «Subir XML» también en «Pendiente».

## Alcance
- Lupa en cada fila de `grilla-ventas.tsx`: consulta y XML (subir, ver, descargar).
- «Subir XML» en «Pendiente» de la lupa de compras.
- Sin worker ni migraciones: `documento_xml` va por identidad del comprobante (0035). La 0089 sigue libre.

## Fuera de alcance
- Obtención automática del XML de ventas (P-1); «Agregar venta desde XML», RF-055 (P-2); acciones de fila en la lupa (P-3).
- Sugerencias y reglas: 011 es solo de compras. PDF: R2.

## Decisiones
- D-1 **API** bajo `/clientes/:clienteId/periodos/:periodo/ventas/:ventaId` con `ClienteScopeGuard` (ajena = 404 como inexistente): `GET detalle`, `POST xml` (cuerpo crudo ≤ 1 MiB, 016 (g)) y `GET xml` (adjunto, `nosniff`, solo rutas `xml/{tenant}/{cliente}/`). Leer: `clientes.ver`; subir: `sire.clasificar`; cliente archivado: 409. Cualquier estado del periodo (no cambia montos, 016 D-7).
- D-2 **`DetalleVentaDto`** (`packages/shared`): cabecera (emisor = cliente; contraparte o «Consumidor final» si es `-`; tipo, serie-número, fecha, moneda, TC, origen `sire|manual`, serie «E/F»; marcas «No cuadra» de 013 D26 y «Excluida» de 012b); ítems; `comparacion[]` por columna (base gravada, IGV, exonerada + inafecta vs `noGravado`, que el XML suma, ISC, ICBPER, otros, total), con las diferencias resaltadas con texto y sin regla; `xml`: `disponible{origen, subidoPor?, subidoEn?, avisoMoneda?}` | `sin_xml` | `no_aplica` (tipo fuera de 01/03/07/08).
- D-3 **Identidad** (función pura nueva en `ubl/identidad.ts`; la de compras no cambia): emisor = RUC del cliente, y tipo, serie y número normalizados. El receptor también, salvo con contraparte `-` o tipo `0`, donde no se compara (consumidor final, 013 D25(5)). Si algo no coincide: 422 `xml_ajeno {campos}`.
- D-4 **Guardado** con `guardarDocumentoXml`, `rutaXml` y las respuestas de 016 (`xml_invalido`, `xml_incompleto`, 413). Si ya hay un XML `real` o `subido`: 409 `xml_existente` (016 P-6). No re-evalúa compras.
- D-5 **Moneda:** se compara sin convertir. Si la moneda difiere o `monedaUnica = false`, sale el aviso de 016 D-6. Las notas de crédito se comparan en negativo.
- D-6 **Frontend:** el armazón del modal (foco atrapado, ← → Esc, devolución de foco) sale de `lupa-compra.tsx` a `components/lupa/` sin cambiar compras. `ventas/lupa-venta.tsx` lo usa con `ItemsXml`, `ComparacionXml` (parametrizada por columnas) y `SelectorXml`. ← → siguen el orden de la grilla; Enter no hace nada. Glosas como texto.
- D-7 **«Pendiente» en compras:** `estado-xml.tsx` ofrece «Subir XML». El backend ya lo admite (sin XML vigente, P-6), y el trabajo que termina después lo omite (`obtener-xml.ts`: `leerXmlVigente`, `existente_no_simulado`).
- D-8 **Trazas:** como 016 D-11.

## Criterios de aceptación
- [ ] CA-1 (RF-090, RF-091): La lupa de B001-290 sin XML muestra la cabecera con «Consumidor final», el origen y las marcas, y «Sin XML» con «Subir XML».
- [ ] CA-2 (HU-22, RF-092, RF-093): Al subir el XML del mismo comprobante, la lupa se completa sin recargar con ítems y las 7 columnas comparadas, y las diferencias resaltadas. «Descargar XML» lo entrega como adjunto con `nosniff`.
- [ ] CA-3 (D-3): Un XML de otro emisor, tipo, serie, número o receptor da 422 `xml_ajeno` con el campo. Con consumidor final no se compara el receptor. Un archivo que no es XML, o uno con `<!DOCTYPE`, da `xml_invalido` y no guarda nada.
- [ ] CA-4 (D-4, RF-099): Con un XML `subido` ya guardado, otra subida da 409 `xml_existente`. No se crea ninguna `compra_evaluacion`.
- [ ] CA-5 (D-5): USD con XML USD se compara sin convertir. PEN con XML USD muestra el aviso. Una nota de crédito se compara en negativo.
- [ ] CA-6 (RF-096): ← → navegan sin cerrar. Esc cierra y devuelve el foco a la fila.
- [ ] CA-7 (D-1, D-8): Un `ventaId` de otro cliente o estudio da 404 en las tres rutas. Sin `sire.clasificar` no se ve «Subir XML» y el backend da 403. Con el cliente archivado, 409. `<script>` en una glosa sale como texto. Ningún log contiene XML, montos ni glosas.
- [ ] CA-8 (D-2): Con un tipo fuera de 01/03/07/08, la lupa no ofrece «Subir XML» y dice por qué.
- [ ] CA-9 (D-7): Una compra en «Pendiente» ofrece «Subir XML». Lo subido queda vigente aunque el trabajo termine después.
- [ ] CA-10 (D-6): `lupa-compra*.spec.tsx` siguen en verde.
- [ ] Casos reales: boleta 291 (B001-290 y B001-292, CA-1 y CA-3) y redondeo USD (CA-5). San Juan, mixta y zapatilla: no aplican.

## Dependencias
- Specs: 013, 012b, 016. Va antes de 035.
- Externas: ninguna.

## Decisiones del usuario
- P-1 = (a): solo «Subir XML»; sin obtención automática de XML de ventas, sin worker ni migración.
- P-2 = (a): «Agregar venta desde XML» (RF-055) va en una spec aparte de nivel B, justo después de 034.
- P-3 = (a): la lupa de ventas no ofrece acciones de fila (excluir, restaurar, quitar); siguen en la grilla.
