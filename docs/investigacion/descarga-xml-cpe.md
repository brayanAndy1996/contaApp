# Investigación · Descarga del XML de los comprobantes recibidos

Estado: **investigación, no es spec** (2026-12-22). Alimenta la 054. Complementa `conexiones-sol.md` §3.5, que decía que no hay API: existe una **no documentada**.
Marcas: **[V]** visto en una fuente oficial o en capturas reales del portal · **[B]** solo en terceros o en resúmenes de buscador · **[I]** inferencia propia.
Las capturas que entregó el contador traen datos de una empresa: **no están en el repo** (es público) y aquí solo van las conclusiones.

## 1. Las vías del portal SOL (capturas del 2026-12-21)
| Vía | Menú | Qué se vio |
|---|---|---|
| 1 | Factura Electrónica › Consultar Factura, Boletas y Notas | Busca de a uno. Muestra un reporte con descripción, gravado, inafecto, exonerado, ISC, IGV e ICBPER, y solo «Imprimir»: **sin XML** [V]. En el ejemplo no aparece ningún dato de detracción [V] |
| 2 | Comprobantes de Pago › Nueva Consulta de comprobantes de pago | Busca de a uno (emitido o recibido, RUC, tipo, serie y número). El intento con un tipo 30 dio «reintentar en 5 minutos»: **la descarga no se llegó a ver** [V] |
| 3 | SEE-SOL › Factura Electrónica › Consultar Factura y Nota | Lista por fechas con «Descargar Factura (XML)» y «Solicitar descarga Masiva» [V]. **No trae todo**: para un mes con 21 registros en la propuesta mostró una sola factura, de serie E [V]. Las 12 filas visibles de la propuesta eran de serie F y ninguna salió [V]. Lista solo lo emitido en el portal [I] |

## 2. La API `consultacpe`
- Es el servicio detrás de la vía 2 [B]. No se encontró documentación de SUNAT.
- `GET https://api-cpe.sunat.gob.pe/v1/contribuyente/consultacpe/comprobantes/{ruc}-{tipo}-{serie}-{numero}-2/{sufijo}` [B]. Sufijos 01 = PDF, 02 = XML, 03 = CDR; sin sufijo, metadatos en JSON [B]. El `2` sería el origen «recibido» [I].
- Token `clientessol` (credenciales de API más usuario y clave SOL) con el recurso habilitado; si no, **422** [B]. El `scope` exacto no aparece: se prueba `https://api-cpe.sunat.gob.pe`, el de la Plataforma de Confirmación, que comparte host [I].
- El ZIP del XML suele traer el CDR [B].
- Notas con código F7/B7/F8/B8 según la serie; comprobantes físicos y otros tipos, «no disponible» sin llamar [B]. Contradice la idea de «todos los tipos»: el **tipo 30** quedaría fuera.
- Ritmo: una fuente habla de ~4 llamadas por minuto por credencial y a la vez de lotes de 50 y de 3 en paralelo [B]. No queda claro si el límite es de SUNAT o de ese proyecto. Con 4/min: 21 comprobantes ≈ 5 min; 500 ≈ 2 h.
- El mismo host tiene `comprobantesext` (Plataforma de Confirmación), con operaciones que **escriben**: el adaptador no debe poder llamarlas.

## 3. Correcciones al documento de implementación del contador
No copiar de ese documento; el código actual ya es correcto y está probado con SUNAT (041):
| Dice | Lo correcto |
|---|---|
| Propuesta de compras: `…/rce/propuesta/web/propuesta/{per}/exportapropuesta` | Esa es la de **ventas**. Compras: `…/exportacioncomprobantepropuesta` (`packages/sunat/src/http/endpoints.ts`) |
| Ticket con `"estado":"TERMINADO"` | Códigos: 01/02/05 en proceso, 03 con errores, 04/06 listo (`ticket.ts`) |
| El ejemplo en Python usa `/gestion/{periodo}/exportacioncomprobantes` | Ruta sin respaldo; no usar |

## 4. Prueba pendiente (puerta T0 de la 054)
La corre el usuario con su propia empresa: `tools/sire-postman/`, colección `cpe-descarga`. Anotar solo formas, nunca RUC, montos ni archivos.

| # | Pregunta | Resultado |
|---|---|---|
| 1 | ¿El token sale con la aplicación del SIRE, o hubo que crear otra en Credenciales de API SUNAT? ¿Con qué recurso? | |
| 2 | ¿`…/02` de una factura de **serie F** da 200? Si da 422, ¿qué `cod` y `msg`? | |
| 3 | ¿Qué devuelve: ZIP, JSON con base64 o binario? ¿Qué archivos trae el ZIP? | |
| 4 | ¿`01` es PDF y `03` es CDR? | |
| 5 | ¿Una nota de crédito baja con `07` o con `F7`? | |
| 6 | ¿Un tipo **30** baja? | |
| 7 | ¿Una factura de hace más de 12 meses baja? | |
| 8 | ¿Cuántas llamadas seguidas antes de un 429 o un corte? (máximo 10 y parar) | |

## 5. Otras fuentes
- **Correo de compras** (IMAP o Gmail): el proveedor debe entregar el XML; cubre serie F y caídas de SUNAT. Spec 057.
- **Subida de varios XML o ZIP:** spec 055.
- **Validez** (vigente, anulado): sí tiene API oficial, la Consulta Integrada (`cpe-validez.postman_collection.json`). Spec 056.
- **OSE/PSE y servicios de pago:** descartados. Cada OSE tiene su propia API y los servicios piden la clave SOL de los clientes.
