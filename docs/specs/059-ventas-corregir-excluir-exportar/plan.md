# Plan 059a · Excluir y exportar

Solo la 059a. Rutas verificadas contra `3c92555c`. **Sin migración** ni cambios en el código del worker (se vuelve a desplegar por el dominio, R-13).

## Sin migración: comprobado
`venta_exclusion` no exige un error. Sus disparadores (0039; 0095 solo cambia el segundo) son:
- `venta_exclusion_venta_valida`: venta de origen `sire`, del mismo cliente y periodo.
- `venta_exclusion_inmutable`: solo se cierra, una vez.

El de auditoría (0042) guarda solo el periodo. `tests/aislamiento/ventas-exclusion.spec.ts` ya inserta la exclusión de una venta sin error. La regla vieja vive en dos sitios: `tieneError` (`exclusion.service.ts`) y `excluible` (`previo.ts`).

## Contratos · `packages/shared/src/ventas`
```ts
excluirVentaSchema = z.strictObject({ motivo: motivoExclusionSchema })   // el de compras, importado
motivoLegible(motivo: string): string   // sin conAlgoVisible → "Sin motivo registrado"
SerieCorrelatividadDto.excluidas?: { total: number; numeros: string[] }  // solo si hay; hasta 10, en orden numérico
cruceVentasSchema (listo): excluidas: z.array(emitidoDtoSchema).default([])   // conteos no cambia
```
`excluible` sigue en el previo con otro significado: «venta del SIRE no excluida».

## Dominio
- **Correlatividad:** `analizarCorrelatividad` y el aviso `SALTO_CORRELATIVIDAD` no cambian: la excluida ya cuenta como presente.
- **Cruce:** `VentaPresente.excluida?: boolean` y `ResultadoCruce.excluidas`: una entrada por venta excluida que SOL lista como vigente (misma clave), aunque SOL la traiga dos veces; en el orden de `faltantes`. Un anulado en SOL sigue solo en `anulados`. No se comparan montos (035 P-1).
- **Resumen, prorrata, impacto y archivo:** ya descuentan la excluida. No se toca ninguna suma ni la huella.

## Backend (`apps/backend/src/modules`)
- `ventas/exclusion.service.ts`: se borra `tieneError`. Quedan `no_excluible` (manual) y `ya_excluida`, con el mismo orden de rechazos.
- `archivos/previo.ts`: `excluible` = la fila vigente está `original`; sin reevaluar errores. Aplica `motivoLegible` a la lista de excluidas.
- `ventas/apoyo.ts` (`aVentaDto`): `motivoLegible` en `exclusion.motivo`.
- `ventas/ventas.service.ts` (`correlatividad`): añade `excluidas` por tipo y serie con las filas ya leídas.
- `ventas/cruce.service.ts`: pasa `excluida` y devuelve `excluidas`.
- **Nuevos** `ventas/exportar.{controller,service}.ts`, registrados en `ventas.module.ts` antes de `VentasController`. `GET …/ventas/exportar.xlsx`: `clientes.ver`, alcance, también con cliente archivado, `no-store`, `ventas-AAAAMM.xlsx`.

## Excel
Una sola lectura (`leerFilasVentas`) repartida en «Ventas» y «Excluidas», con `generarLibro` de `compras/escritor-xlsx.ts`, que ya neutraliza textos. Sin `number`: los montos pasan por `Money` como cadena.

| Columna | Valor |
|---|---|
| Fecha, Tipo, Serie, Número | Tal cual |
| Tipo doc. cliente, N.º doc. cliente | Vacíos para el consumidor final (`-`, tipo `0`) |
| Nombre del cliente | `datosOficiales.nombreContraparte` |
| Moneda del comprobante, Tipo de cambio | Tal cual |
| Base gravada, IGV, Exonerada, Inafecta, ISC, ICBPER, Otros, Total | Lo guardado, sin convertir ni «(S/)» |
| Moneda de los montos | PEN, «Soles»; USD, «Sin comprobar» |
| Origen | «SIRE» o «Manual» |
| Motivo de exclusión | `motivoLegible`; vacío en «Ventas» |

## Frontend (`apps/frontend`)
- `ventas/page.tsx`: `puedeExcluirFila` = del SIRE; desaparecen `excluibles` y `alPrevio` (también de `panel-generar.tsx`, sin otro uso).
- **Recarga única:** excluir, restaurar, quitar y agregar, con éxito o con 403, 404 o 409, recargan grilla, resumen, correlatividad y tarjeta de SOL. Hoy la tarjeta no se recarga y un «Quitar» rechazado no recarga nada. El previo ya sigue al resumen. `CruceSol` recibe `recarga: number` y relee sin cerrar «Agregar».
- `excluir-venta.tsx`, `correlatividad-ventas.tsx`, `cruce-sol.tsx`: textos de abajo.
- **Excel:** `lib/exportar-excel.ts` y `components/exportar-excel.tsx` reciben lo común de `exportarCompras` y `ExportarCompras`; compras y ventas quedan como envoltorios. Botón junto a «Importar propuesta»; se ve sin permiso de escritura y con el periodo generado.

## Notas de una venta excluida (R-13)
- **Dominio:** `packages/domain/src/notas-venta/`, función pura `notasDeVentas(ventas)` → pares `{ notaId, ventaId }`: notas (`esNota`: 07, 08, 87, 88) no excluidas cuyo `claveNormalizada(modTipo, modSerie, modNumero)` es otra venta de la lista. La fecha no decide. Sin tipo, serie o número, o con varios comprobantes en la misma nota, no hay par. La usan el previo y el diálogo.
- **Previo:** `prepararVentas` (`archivos/preparar.ts`) emite un aviso por nota cuya venta está excluida: código `NOTA_DE_EXCLUIDA`, `filaId` de la nota, antes que los saltos (tope de 1.000). La pantalla ya antepone «FC01-1». El worker cuenta el código en la versión sin cambiar su código.
- **Huella:** no cambia, porque los avisos no entran. Un previo ya abierto sigue valiendo y muestra el aviso al recargarse; excluir la nota cambia la huella, como hoy.
- **Diálogo:** sale de `GET …/ventas/correlatividad`, que ya lee todo el periodo y la página ya tiene cargada: ni otra petición ni depende de filtros o páginas. `CorrelatividadVentasDto.notas?: { ventaId, total, notas: { comprobante, manual }[] }[]`, solo de ventas del SIRE no excluidas; hasta 10 por venta. Si la correlatividad no cargó, el diálogo calla y el previo avisa.
- Guardar «Datos SUNAT» recarga también la correlatividad: puede cambiar lo que modifica una nota.

## Textos
| Dónde | Texto |
|---|---|
| Diálogo | «La venta no irá en el archivo y SUNAT puede ver un salto en la numeración. Puedes restaurarla después.» |
| Diálogo, segundo aviso | «Si está anulada o de baja, no la excluyas: debe ir en 0.00.» |
| Previo, excluidas | «Estas ventas no irán en el archivo: SUNAT puede ver un salto en la numeración. Restaurarlas las vuelve a validar.» |
| Serie | «Numeración completa · 1 excluida: F001-11»; varias, «2 excluidas: …»; más de 10, «y N más». Con faltantes, en línea aparte |
| SOL | «Emitidas y excluidas por ti: 1» y su lista, sin acciones; con cero, nada |
| Diálogo, notas | «FC01-1 modifica a F001-11, que vas a excluir. Revisa si también va excluida.»; varias, «FC01-1 y FD01-1 modifican a …», «y N más»; una manual, «FC01-1 (a mano: se quita)»; si todas son manuales, «Revisa si también la quitas.» (o «las quitas»); de los dos tipos, «Revisa si también van excluidas o las quitas.» |
| Previo, `NOTA_DE_EXCLUIDA` | «Nota de una venta excluida»: «Modifica a F001-11, que excluiste. Revisa si también va excluida.»; manual, «… Revisa si también la quitas.» |
| `no_excluible` | «Esta venta la agregaste a mano: usa «Quitar».» |

## Pruebas que fijan la regla vieja (012b D12, CA-16)
Las cambia el tester, con el motivo anotado:
- `ventas/exclusion.int.spec.ts`, «una venta sin error no es excluible»: pasa a 200. La de la manual se queda.
- `ventas/exclusion-oficial.int.spec.ts`, «una boleta sin error sigue sin ser excluible»: pasa a 200.
- `ventas/exclusion-por-id.spec.ts` y `exclusion.service.spec.ts`: sin leer al cliente para evaluar errores.
- `page.archivo-t15.spec.tsx` y `page.avisos-t1.spec.tsx`: el 409 `no_excluible`, con el texto nuevo.
- `archivos/previo.int.spec.ts` y `generar.int.spec.ts`: no cambian.
- Aparte, por el campo nuevo: `cruce-ventas/cruce.spec.ts` (dos `toEqual` exactos).

## Despliegue
Worker, y luego backend y frontend juntos. Una pestaña vieja recibe 400 si el motivo es solo invisible; sin motivo ya lo recibía. Con el código de aviso nuevo, no puede leer el previo hasta recargarse. Volver atrás no daña nada: una venta sin error excluida se lee y restaura igual.

## Riesgos
- **Excluir de más:** ahora cada fila del SIRE tiene «Excluir». Lo frenan motivo, avisos, conteo en el previo e impacto en IGV.
- **Anuladas:** solo aviso hasta P-5; en la 059a la app no puede ponerlas en 0.00.
- **Grilla:** fila de 36 px con un botón más; comprobar 390 y 1366 px.
- **Periodos de más de 20.000 filas:** el Excel se arma en memoria, como el resumen.
- **USD:** el resumen sigue convirtiendo como hoy (072 P-1); el Excel no.
