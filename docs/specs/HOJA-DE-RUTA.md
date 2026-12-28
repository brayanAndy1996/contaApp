# Hoja de ruta · Requerimientos del contador (specs 053 a 074)

Preparada el 2026-12-22 y **actualizada el 2026-12-28** con los documentos del contador del 25 de diciembre: [compras, IGV y prorrata](../requerimientos/2026-12-25-contador-compras-igv.md), [ventas](../requerimientos/2026-12-25-contador-ventas.md) y su [resumen](../requerimientos/2026-12-25-contador-resumen.md). Convierte esos documentos en specs. Las que ya tienen carpeta mandan sobre su ficha; el resto son **fichas**: al llegar su turno, el arquitecto escribe la `spec.md` desde su ficha y vuelve a mirar el código. Los RF nuevos están en `docs/02-requerimientos.md`, M17.

## Cómo arrancar la conversación de desarrollo
Pega esto en una conversación nueva del repo:

```text
Lee docs/prompt-orquestador.md y actúa como ese ORQUESTADOR, con estas precisiones:
- El orden de las specs es el de docs/specs/HOJA-DE-RUTA.md (053 a 074), no el de 04-metodologia §4. Lee de ese archivo «Orden», «Decisiones pendientes» y solo la ficha de la spec en curso.
- Si docs/specs/HOJA-DE-RUTA.md no está en tu rama: git fetch origin claude/happy-pasteur-3ws6io y mézclala antes de empezar.
- Mira docs/specs/ESTADO.md y sigue por la primera spec del «Orden» que no esté hecha. Antes de planificar, muéstrame su resumen y sus preguntas, y espera mi aprobación.
- La 054 está bloqueada por su puerta T0, que corro yo en Postman. Pregúntame por el resultado antes de planificarla; si no lo tengo, sigue con la siguiente del «Orden».
- El repositorio es público: ningún RUC real, nombre, monto ni captura de un cliente en código, pruebas, docs, commits o PR.
- Respeta las decisiones ya tomadas en las specs cerradas. Si una ficha las contradice, pregúntame.
```

## Orden
Hechas: 053, 058, 059 y el corte 1 de la 072. El contador pide la prorrata y el IGV **antes** que el envío.

| Etapa | Specs | Por qué ahí |
|---|---|---|
| 1 · En curso | **060a** → 072 corte 2 → 060b | La 060b cambia: el IVAP cuenta como no gravado (D-12) |
| 2 · Correcciones | **073** | Cambia decisiones ya construidas en 012, 058, 059 y 060 |
| 3 · Ventas | 055 → **074** | La 074 reutiliza la lectura de varios XML o un ZIP de la 055 |
| 4 · IGV | 063 → 064 | Hasta que exista la 062, el IGV se muestra «basado en datos no verificados» (§1.8.7) |
| 5 · Envío | 061 → 062 | La conciliación necesita los estados nuevos |
| 6 · Ajustes | 066 | Reutiliza 061 y 062 |
| Cuando pase T0 | 054 → 056 → 065 | 065 necesita el XML; 056 puede empezar sin él |
| Al final | 057, 067, 068, 069, 070, 071 | 057 depende de D-4 |

## Decisiones
Ningún valor se inventa: lo abierto va como parámetro y se muestra como supuesto. «§» es el documento de compras del 25 de diciembre; «V§», el de ventas.

**Respondidas por el contador (2026-12-25)**

| # | Respuesta | Queda abierto | Afecta |
|---|---|---|---|
| D-1 | La app **nunca bloquea**: avisa, y si el contador continúa queda en auditoría, también si es probable que SUNAT rechace (V§14) | Lo que no se puede escribir en el archivo (ver 073) | 073 |
| D-2 | La lista del Reglamento del IGV, art. 6, num. 6.2 (§3.2). La inafecta la decide el contador | Venta de activo fijo: mostrarla, sin decidir | 063 |
| D-3 | El registro final se genera **solo en SOL**; la app llega al preliminar (§1.7-A) | — | 061 |
| D-5 | «Presentado» sin «Cargado completo»: sí, con aviso y auditoría | — | 061 |
| D-7 | Porcentaje con 2 decimales; casilla 173, con 4 (ya es así, 026 U-7) | Tolerancia entre la suma de comprobantes y el 621, y si se paga en soles enteros | 064 |
| D-9 | Depósito hasta el quinto día hábil del mes de vencimiento → crédito en el periodo de anotación; si no, desde el periodo del depósito. Se posterga, no se pierde | — | 064, 065 |
| D-10 | Apéndice F del documento de compras, como tabla editable | Casillas 154 a 157 con 10.5 % y 15 % | 064 |
| D-11 | Bancarización: S/ 2,000 o US$ 500, solo aviso. TC: venta SBS de la fecha en que nace la obligación | TC de un día sin publicación; cronograma de vencimientos 2027 | 065, 069 |
| D-12 | El IVAP **cuenta como no gravado** en la prorrata (Ley 28211, art. 6) | El texto oficial de ese artículo no se pudo leer: pedirlo al contador antes de usarlo con clientes | 060b, 063, 064 |

**Abiertas**

| # | Pregunta | Quién | Recomendación | Afecta |
|---|---|---|---|---|
| D-4 | ¿Sus clientes reciben las facturas en un correo dedicado? | contador | Sin correo dedicado, posponer 057 | 057 |
| D-6 | ¿Para qué necesita reordenar el CUO? El Anexo 11 no lo lleva: usa el CAR | contador | No construirlo sin un uso concreto | 068 |
| D-8 | ¿Desde cuándo rige el 10 %? El documento solo nombra 2025 | contador | Mantener 2022-09-01 (053 P-2) | 053 |
| D-13 | ¿SUNAT acepta reemplazar la propuesta **sin** un comprobante que ya tiene, o **con** uno electrónico del mismo mes que no trajo? | empresa real | Ya se hace (012b, 059): revisar el primer envío real | 059, 074 |
| D-14 | Compra olvidada en un periodo generado: ¿SUNAT acepta el ajuste y en qué mes va el crédito? | empresa real | Sugerir el ajuste, sin obligar (§1.9) | 066 |

**P-1 de la 072 (ventas en USD).** El contador afirma que la propuesta de ventas trae los montos en soles, con la moneda original y el TC aparte (V§1.3). Coincide con lo que la 072 asumía si no había un caso real.

## Comprobado con SUNAT (2026-12-28)
- **Generar solo en SOL:** la generación y los ajustes, «únicamente a través de SUNAT Operaciones en Línea» (RS 040-2022, arts. 2 b y 9-A.3 b). En ventas, la propuesta sale desde el día 2; en los dos libros, el preliminar se puede generar desde el 8 del mes siguiente (RS 112-2021, 8.1.1 y 8.2.1; RS 040-2022, 8-A.2.1).
- **Ajuste posterior** incluye «la anotación de lo que se omitió anotar en dicho periodo» (RS 040-2022, definiciones, c). Respalda la sugerencia de §1.9, aunque la pregunta frecuente 21 que cita el contador diga otra cosa: D-14.
- **Reemplazar sirve para todo:** «para modificarla o añadir incluso información que no puede ser considerada al complementar» (RS 112-2021, 8.2.1 c; RS 040-2022, 8-A.2.1 c). La app ya envía un reemplazo, o acepta la propuesta si no hay cambios: **no hace falta construir «Complementar»**, y una nota de crédito excluida viaja en ese reemplazo. Basta explicarlo.
- **Boletas de S/ 700.00 exactos: no cambiar.** El contador (V§6) dice que solo se identifica al cliente si supera S/ 700, y así es para emitir. Pero el Anexo 3 exime los campos 11 a 13 solo si «campo 26 < 700.00»: el umbral ≥ 700.00 de la 043 (C-3) es el correcto para el archivo.
- **Boletas por rango:** el Anexo 3, campo 10, «permite la consolidación diaria de las Boletas de Venta emitidas de manera electrónica». Puede llegar una propuesta con rango y hoy hace fallar toda la descarga (060 P-4).
- **Anuladas en ventas:** se anotan con importe 0.00 (Anexo 3, nota 3). Responde el «(confirmar)» de V§4; ya está en la 059 (P-5).
- **Desde el 2027-01-01** (RS 048-2026, postergada por la RS 143-2026): cada nota modifica **un** comprobante y la baja vence el séptimo día calendario desde el siguiente a la generación.
- **Detracción:** el plazo de D-9 es el de la Primera Disposición Final del TUO del D. Leg. 940.

## Lo que aporta el usuario
- **T0 de la 054:** la prueba en Postman (`tools/sire-postman/README.md`, «Descarga de comprobantes»).
- **Manual SIRE Compras v29 y Ventas v32** vigentes: el entorno en la nube recibe 403 al bajarlos. Los piden 061 (eliminar preliminar, generar registro), 062, 066 y 067.
- **XML de ejemplo con datos cambiados:** una factura con detracción y un tipo 30 (054, 065).
- **Pendientes de la 032:** rutas reales de «Aceptar propuesta» y «Registrar preliminar», y el reporte de un ticket 03. Son la base de 061.

## Fichas

### 055 · Subir varios XML o un ZIP — RF-173 · nivel B (+ADV en el ZIP)
- **Ya existe:** «Subir XML» de a uno en la lupa (`compras/xml.controller.ts`) y «Agregar desde XML»; ZIP seguro en `packages/sire-archivo/src/zip-seguro.ts`.
- **Falta:** subir hasta N archivos o un ZIP para un periodo, emparejar cada XML con su compra por identidad y mostrar un informe: guardados, ya existían, sin compra (ofrecer agregarla), ajenos e inválidos. El ZIP seguro de hoy acepta un solo TXT: hay que extenderlo.

### 056 · Validez de los comprobantes antes de enviar — RF-174, REQ-CPE · nivel A
- **Ya existe:** la prueba `cpe-validez.postman_collection.json` y `conexiones-sol.md` §3 (Consulta Integrada, **oficial**).
- **Falta:** trabajo por lotes que consulte uno a uno (pide fecha y monto), estado por fila (no existe, aceptado, anulado, autorizado, no autorizado), filtro en la grilla y aviso en el previo.
- **Ojo:** usa credenciales **distintas** a las del SIRE, por cliente y sin clave SOL: tipo de credencial nuevo. El SIRE trae `Est. Comp.`, hoy ignorado: quizá baste para una primera versión.

### 057 · Correo de compras — RF-175 · nivel A · depende de D-4 y 055
- **Falta:** conectar un buzón (IMAP o Gmail) por estudio o cliente, leer solo adjuntos XML y ZIP, y pasarlos por el informe de 055. Secreto nuevo cifrado como los demás (003). Nada del cuerpo del correo se guarda.
- **Ojo:** el correo entrante es contenido hostil. No confundir con `packages/correo`, que solo envía.

### 058 y 059 · Compras y ventas: corregir, excluir y exportar
Hechas: ver sus `cierre.md`. Lo que el contador cambió después va en la 073.

### 060 · Exportaciones, IVAP y descuentos en ventas — RF-179 · nivel A
- En curso: manda `060-*/spec.md`. **La 060a no cambia.**
- **La 060b sí:** P-3 pasa de (a) «no cuenta» a (c) «como no gravada» (D-12). R-12 suma la base del IVAP al denominador y se retira el aviso de supuesto. CA-10 pasa de 90.63 % a **78.38 %** (2900.00 / 3700.00). Como la spec está aprobada, el usuario confirma el cambio antes de planificar la 060b.
- P-4 (rechazar rangos) la reemplaza la 073.
- IVAP distinto del 4 % de su base: el contador confirma la tasa (§2.5). P-5 (a), avisar, sigue igual.

### 061 · Dejar listo para generar y estados del periodo — RF-180 · nivel A
- **Ya existe:** `abierto → revisado → generado → enviado` por libro (`compra_periodo`, `venta_periodo`) y `envio_sire` con reemplazar, aceptar y preliminar, doble confirmación y ticket (032).
- **Falta:** los estados del Apéndice A del documento de compras, iguales para los dos libros: preliminar, listo para generar, enviado · pendiente de confirmar, cargado completo, carga incompleta, rechazado y presentado. «Eliminar preliminar».
- **Botones:** «Dejar listo para generar» reemplaza a «Enviar a SUNAT» (`components/envios/boton-enviar.tsx`): sube el reemplazo, registra el preliminar y muestra los pasos en SOL. Al volver, «Ya lo generé» lanza la comprobación (062); sin evidencia queda «Enviado · pendiente de confirmar». Ningún botón dice «Generar» ni «Enviar a SUNAT».
- **Sin operaciones:** se deja listo un periodo «sin movimiento». El error **1070** al exportar significa «sin comprobantes», no una falla (§5.7).
- **Calendario:** antes del día 8 del mes siguiente se explica; no es un error.
- **Ojo:** no automatizar la pantalla de SOL para saltar el límite. Cambia 032 P-7 y los textos de sus confirmaciones.

### 062 · Conciliación con SUNAT — RF-181, REQ-SIRE-CONCILIA · nivel A · depende de 061
- **La foto del envío ya existe:** `archivo_generado` guarda el ZIP inmutable con su SHA-256, que es lo que se envió. Las claves y los totales salen de leerlo.
- **Falta:** bajar lo cargado, comparar cantidad, totales y comprobante por comprobante (cargado, faltante, sobrante, distinto) y guardar el informe. Regla de oro: nunca «Cargado completo» sin evidencia descargada.
- **De dónde bajarlo:** compras ya presentadas, 5.51 (`descargarRegistroPresentado`, real); preliminar, 5.40 (falta la ruta); **ventas, sin método todavía**. Por confirmar si la propuesta refleja el reemplazo antes del preliminar.
- También: totales en `propuesta` al descargar (hoy guarda solo cantidades y hash).
- **Tres niveles de evidencia** (§1.8.5): registro del periodo → comprobante por comprobante; constancia de recepción → solo cantidad; archivo que el contador baja de SOL y sube a la app, como respaldo. Se dice qué nivel se alcanzó.
- **Carga incompleta después de generar:** no se reenvía; se propone el ajuste posterior (066).

### 063 · Inafectas en la prorrata — RF-182, R-INAF · nivel A · depende de 060b
- **Ya existe:** ventana de 12 meses, precedencia declarado > manual > SIRE y coeficiente (`packages/domain/src/prorrata`). Cada venta del SIRE trae su columna `inafecta`.
- **Falta:** lista de inafectas con «Incluir / No incluir», por operación y en lote; coeficiente con y sin ellas; memoria por tipo; coeficiente «pendiente»; auditoría con el valor anterior.
- **Ojo:** en un mes **declarado** el PDT da un total, sin detalle por operación. Salida: el reporte de casillas del SIRE (RVIE 5.23) separa la **105** (no gravadas) de la **109** (sin efecto en ratio); ver `conexiones-sol.md` §2.7 y P-11.
- Cambia la decisión U-2 de la 026: pedir confirmación.
- **Aviso clave (§3.2):** SUNAT precarga lo inafecto en la casilla 109 (sin efecto) y lo exonerado en la 105 (con efecto). Si una inafecta debe contar y no se reclasifica, el coeficiente sale alto y se toma crédito de más: avisar siempre que haya monto en inafectas.
- **Inicio de actividades:** menos de 12 meses → acumular desde el mes de inicio o reinicio, sin pedir ceros a mano (hoy, 026 U-5). Falta guardar esa fecha en el cliente.
- **Aplica solo** si en los 12 meses hubo al menos una operación gravada y una no gravada (§3.1).

### 064 · Determinación mensual del IGV — RF-183, RF-184, REQ-IGV · nivel A · depende de 063
- **Ya existe:** `estimarIgv` (ventas − DG − DGNG × prorrata), que se calcula al leer, y su nota «no incluye saldo a favor, percepciones ni retenciones» (026 U-8).
- **Falta:** saldo a favor arrastrado, retenciones y percepciones, ajustes, pendientes a la vista, borrador → confirmado, «receta» guardada para reproducir el cálculo, detalle de comprobantes por total, comparación con meses ya declarados e IVAP con su propia liquidación.
- **Casillas vistas en el reporte del SIRE** (`conexiones-sol.md` §2.7): ventas 100, 101, 102, 103, 105, 106, 109, 112, 127, 131, 154, 155, 160–163, 340; compras 107, 108, 110, 111, 113–117, 119, 120, 122, 140, 156, 157, 172, 173, 178.
- Pago a cuenta de Renta: fuera, solo dejar el espacio.
- **Diferencia por redondeo (§2.4):** el 621 multiplica la base total por la tasa y el registro suma el IGV de cada comprobante. Mostrar los dos valores y llamarla así; no es un error.
- **Después de confirmar:** si algo cambia, avisar con el monto anterior (resumen, 5).

### 065 · Detracciones, retenciones, percepciones, bancarización y sustentos — RF-185 a RF-187 · nivel A · depende de 054
- **Ya existe:** `leerUbl`, que hoy **no** lee detracción, forma de pago, retención ni percepción. El SIRE trae una columna `Detracción`, ignorada en `mapeo-compras.ts`: sirve de indicio.
- **Falta:** leer esos datos del XML (código, porcentaje, monto y cuenta), registrar constancia, fecha y número de depósito, adjuntar PDF o foto a un comprobante y las columnas en la grilla. Bancarización y medio de pago: opcionales, solo aviso.
- **Regla:** porcentaje y monto nunca se estiman; sin dato confiable, se piden.
- **Plazo de la detracción (D-9):** controlar la fecha de depósito y decir en qué periodo se usa el crédito. Es distinto del plazo para depositar sin multa.
- **En ventas (V§7):** avisar si la detracción no cubre lo que corresponde, y la percepción y la retención con sus reversiones. Los porcentajes están abiertos: tabla con vigencia, nunca en el código.

### 066 · Ajustes posteriores — RF-140 a RF-144, REQ-SIRE-AJUSTE · nivel A · depende de 061 y 062
- **Ya existe:** los permisos `ajustes.crear` y `ajustes.generar`, sin uso, y la descarga del registro presentado de compras.
- **Falta:** todo el flujo: abrir un periodo presentado en modo ajuste con aviso fijo, foto y conciliación propias, y su formato de archivo. Los anexos no están en el repo.
- **Propone, no obliga (§1.9):** al abrir un periodo presentado muestra el aviso y no cambia nada hasta que el contador elija.
- **Compra olvidada:** «Ajuste posterior (sugerido)», «Anotar en un periodo posterior» o «Dejarlo pendiente». Muestra en qué mes iría el crédito y avisa si ya figura en otro periodo. Nunca mueve el crédito ni rectifica el 621 (D-14).
- **Formato:** ventas, Anexo 4 (Anexo 5 si es anterior al SIRE); compras, Anexo 12 (Anexo 13). Se identifica con el **CAR original** de 27 caracteres. Preliminar por API; se genera en SOL.

### 067 · No domiciliados (080500) — RF-188 · nivel A
- **Ya existe:** solo el aviso `requiere_no_domiciliados` cuando SUNAT lo pide al registrar el preliminar (código 1136, sin confirmar).
- **Falta:** registro, grilla, formato, archivo y envío.

### 068 · No incluidos, archivos grandes y CUO — RF-189 · nivel B · CUO según D-6
- **Falta:** una vista con lo excluido en la app y lo que SUNAT dejó fuera (RVIE 5.19, RCE 5.37) y partir archivos grandes. Hoy el tope es de 20.000 filas por propuesta.
- **Ojo:** 5.37 trae filas de 41 celdas y, sin excluidos, su ticket no termina nunca (`conexiones-sol.md` §2.7).

### 069 · Vencimientos — RF-190, REQ-NOTIF · nivel B · depende de D-11
- **Ya existe:** notificaciones en la app, correo de avisos y resumen diario (017, 028).
- **Falta:** cronograma por último dígito del RUC con vigencia anual, calendario por cliente y periodo y aviso anticipado.

### 070 · Permisos por acción, auditoría con antes y después, edición simultánea — RF-191 · nivel A
- **Ya existe:** `sire.clasificar` cubre clasificar, editar y excluir; cada compra tiene «Historial» con sus versiones; dos ediciones a la vez no se pisan (409 por `versionBase`).
- **Falta:** separar los permisos, mostrar valor anterior y nuevo en la auditoría general y avisar quién tiene abierto el periodo.
- **Ojo:** la auditoría excluye montos a propósito (026 D-6, 044): enlazar a la versión en lugar de copiarlos. Separar permisos afecta a los roles propios ya creados.

### 071 · Cambio de plan y de RUC — RF-005, RF-192 · nivel B
- **Ya existe:** «RUCs: X de Y», aviso y bloqueo al llegar al límite.
- **Falta:** qué pasa al bajar de plan (el contador propone dejar los excedentes en solo lectura; RF-005 dice bloquear altas) y el límite de cambios de un RUC por otro.

### 073 · Correcciones del contador a lo ya hecho — RF-194, RF-195, RF-196 · nivel A
Cambia decisiones cerradas: el usuario las confirma al aprobar la spec. Se puede partir en cortes.
- **Motivo de exclusión sugerido, no obligatorio** (§1.6, V§8.1). Hoy lo exige `motivoExclusionSchema` (`packages/shared/src/compras/esquemas.ts`), que usan compras, lote y ventas. Vacío, la app lo recuerda y continúa. Cambia 058 P-4 y R-4, 059 R-2 y RF-066.
- **Errores que avisan en vez de bloquear** (D-1). Hoy cualquier `CodigoError` deja el periodo «no apto» (`packages/domain/src/prevalidacion/tipos.ts`, `archivos/preparar.ts`). El contador continúa tras un aviso claro y queda en auditoría. Cambia RF-088, 012 D11 y 059 R-8. [Recomendación: seguir impidiendo solo lo que no se puede escribir o saldría con un monto falso, como `USD_SIN_TC`, `MONTOS_POR_CONFIRMAR` y `MONTOS_EN_DOLARES`; que lo decida el usuario.]
- **Corregir más datos de una venta** (V§8.1): fecha, tipo de venta (gravada, exportación, exonerada, inafecta), cliente y su documento, además de los montos. Tipo, serie y número no se editan. Avisa que lo usual es una nota de crédito o débito. «Volver al original» pasa a llamarse «Volver a lo de SUNAT». Exige versionar esos datos: `venta_version` solo guarda montos.
- **Boletas por rango** (V§6): aceptar «Nro Final (Rango)», contar todo el rango como presente en la numeración y cuadrar su total. Reemplaza 060 P-4 y toca 013 y el cruce de la 035.
- **Compras ya excluidas** (§1.6): si vuelven en la propuesta del mes siguiente, «lo excluiste en AAAAMM» y ofrecer repetir la decisión.
- **Notas de 2027** (V§3): avisar si una nota modifica varios comprobantes. **Baja fuera de plazo** (V§4): avisar.
- **Aviso al excluir una venta** (V§8.1): cuánto cambia el IGV y que SUNAT puede ver la diferencia. Comprobar qué parte ya hace la 059a.

### 074 · Subir lo emitido y comparar con la propuesta — RF-197, RF-198 · nivel A · depende de 055
Documento de ventas, §1, §2, §4 y §5. La carga y el comparador van separados, para poder sumar otras fuentes después.
- **Ya existe:** saltos dentro del mes (`packages/domain/src/correlatividad`), cruce con SOL que lista lo que falta en la propuesta (`cruce-ventas/cruce.ts`, 035; SOL real sin contrastar) y «Agregar» prellenado.
- **Subir lo emitido (V§1.3):** Excel o CSV, con plantilla o con las columnas del cliente (se recuerdan), y XML o ZIP. Opcional. Vista previa con el primer y el último número de cada serie. Pregunta si contiene todo el mes; si no se confirma, «revisión parcial». Subir dos veces no duplica. Se aparta el XML de otro RUC y no se cuentan los CDR. **No agrega nada al registro ni lo envía.**
- **Faltante de cola (V§1.2):** avisa que falta el **último** solo con evidencia de que se emitió. Sin evidencia, nunca se inventa.
- **Entre meses:** si un mes termina en F001-10 y el siguiente empieza en F001-12, falta la 11, de cualquiera de los dos. No necesita archivo. Cambia 013 D7.
- **Cuatro grupos (V§2):** igual, solo en SUNAT, solo en lo emitido y con diferencia de monto, fecha o estado, con ambos valores. Las anuladas en los dos lados no avisan. Cambia 035 P-1.
- **Ojo:** archivos hostiles (ZIP, fórmulas, XML), tope de filas, fechas ambiguas, notas en positivo o negativo y USD con el TC de la propuesta. Una excluida no sale como faltante (059 R-3).

## Ya cubierto: no crear spec
Correlativos faltantes con alta en un clic (013) · validaciones previas (012, 043) · envío con ticket sin duplicados (032) · periodo sin operaciones en el archivo oficial (043 R-3) · R-ISC, R-ICB, R-MIX y R-HIS (011, 021, 033) · buzón (023, 024, 046) · trabajos con reintentos y reanudación (008). Estados del ticket: 01/02/05 en proceso, 03 con errores, 04/06 listo (041).
