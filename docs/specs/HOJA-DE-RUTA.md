# Hoja de ruta · Requerimientos del contador (specs 053 a 071)

Preparada el 2026-12-22 sobre `main` 5038cd5. Convierte `docs/requerimientos/2026-12-contador.md` en specs. La 053 y la 054 tienen carpeta propia; el resto son **fichas**: al llegar su turno, el arquitecto escribe la `spec.md` desde su ficha y vuelve a mirar el código. Los RF nuevos están en `docs/02-requerimientos.md`, M17.

## Cómo arrancar la conversación de desarrollo
Pega esto en una conversación nueva del repo:

```text
Lee docs/prompt-orquestador.md y actúa como ese ORQUESTADOR, con estas precisiones:
- El orden de las specs es el de docs/specs/HOJA-DE-RUTA.md (053 a 071), no el de 04-metodologia §4. Lee de ese archivo «Orden», «Decisiones pendientes» y solo la ficha de la spec en curso.
- Si docs/specs/HOJA-DE-RUTA.md no está en tu rama: git fetch origin claude/happy-pasteur-3ws6io y mézclala antes de empezar.
- Empieza por la 053: spec.md, plan.md y tasks.md ya están en borrador. Muéstrame el resumen y las preguntas P-1 a P-4 y espera mi aprobación. No la vuelvas a redactar.
- La 054 está bloqueada por su puerta T0, que corro yo en Postman. Pregúntame por el resultado antes de planificarla; si no lo tengo, sigue con la 058.
- El repositorio es público: ningún RUC real, nombre, monto ni captura de un cliente en código, pruebas, docs, commits o PR.
- Respeta las decisiones ya tomadas en las specs cerradas. Si una ficha las contradice, pregúntame.
```

## Orden
| Etapa | Specs | Por qué ahí |
|---|---|---|
| 1 · Urgente | **053** | Hoy da falsas alarmas y bloquea archivos; el 2027-01-01 cambia la tasa |
| 1b · Urgente | **072** → 058 | En compras USD, el SIRE ya trae soles y la app los convierte otra vez: infla el IGV. La 058 suma y corrige esos montos |
| 2 · XML | **054** → 055 → 056 → 057 | 065 necesita el XML; 054 espera T0. Si T0 falla: 055 y 057 primero |
| 3 · Grilla y ventas | 058, 059, 060 | Salvo la 058 (espera a la 072), no dependen de nadie: se pueden adelantar mientras se espera T0 |
| 4 · Envío | 061 → 062 | La conciliación necesita los estados nuevos |
| 5 · IGV | 063 → 064 | El IGV usa el coeficiente; mejor después de 060 y 062 |
| 6 · Sustentos | 065 | Después de 054 |
| 7 · Cierre | 066, 067, 068, 069, 070, 071 | 066 reutiliza 061 y 062 |

## Decisiones pendientes
«Hoy» es lo que hace el código. Ningún valor se inventa: si la respuesta no llega, va como parámetro y se muestra como supuesto.

| # | Pregunta | Quién | Hoy | Recomendación | Afecta |
|---|---|---|---|---|---|
| D-1 | ¿Qué errores impiden generar el archivo? El contador pide que «el app nunca frene» | contador | Bloquean estructura, cuadre, IGV que no cuadra y duplicados (012 D11) | Bloquear solo lo que SUNAT rechazaría; lo demás, aviso con «continuar» auditado | 058, 061, 064 |
| D-2 | ¿Qué inafectas entran a la prorrata y cuáles no? | contador | Todas suman (026 U-2) | Lista cerrada por tipo de operación, como propuesta visible | 063 |
| D-3 | ¿El registro final se genera desde la app o sigue en el portal? | contador y usuario | En el portal (032 P-7) | Portal hasta que 062 funcione con casos reales; es irreversible | 061 |
| D-4 | ¿Sus clientes reciben las facturas en un correo dedicado? | contador | — | Sin correo dedicado, posponer 057 | 057 |
| D-5 | ¿Se puede marcar «Presentado» sin «Cargado completo»? El Apéndice A dice que no; §1.8.7, que sí | contador | No existe el estado | Sí, con aviso y auditoría (§1.8.7) | 061 |
| D-6 | ¿Para qué necesita reordenar el CUO? El archivo oficial de compras (Anexo 11) no lo lleva: usa el CAR | contador | No existe | No construirlo sin un uso concreto | 068 |
| D-7 | Redondeo: ¿2 decimales por comprobante y coeficiente a 2 decimales? | contador | Sí, mitad hacia arriba (010 D1, 026 U-7) | Mantener | 064 |
| D-8 | ¿Desde cuándo rige el 10 %? | contador | Cualquier fecha | 2022-09-01 (053 P-2) | 053 |
| D-9 | ¿Cómo condiciona la detracción el uso del crédito? ¿Y si no se depositó? | contador | No se mira | Aviso; el contador decide el periodo | 064, 065 |
| D-10 | Casillas del 621 para cada resultado, IVAP incluido | contador | — | Partir de las que ya se vieron en el reporte del SIRE (ficha 064) | 064 |
| D-11 | Umbral de bancarización, fuente del tipo de cambio y cronograma de vencimientos | contador | No existen | Parámetros con vigencia | 058, 065, 069 |
| D-12 | ¿El IVAP cuenta en la prorrata de un cliente mixto? | contador | No se maneja | — | 063, 064 |

## Lo que aporta el usuario
- **T0 de la 054:** la prueba en Postman (`tools/sire-postman/README.md`, «Descarga de comprobantes»).
- **Manual SIRE Compras v29 y Ventas** vigentes: el entorno en la nube recibe 403 al bajarlos. Los piden 061 (eliminar preliminar, generar registro), 062, 066 y 067.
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

### 058 · Grilla de compras: columnas, totales y correcciones — RF-176, RF-177 · nivel A
- **Ya existe:** `components/compras/grilla-compras.tsx` con destino, montos, lupa, filtros, lote y deshacer; el resumen por casillero va aparte.
- **Falta:** columnas de vencimiento, tipo de cambio, total en soles, glosa, estado y origen; totales al pie; mostrar u ocultar columnas; ordenar. Corregir **fecha** y **tipo de cambio**; motivo de exclusión **obligatorio** (hoy opcional: `excluirCompraSchema`, `masivas.ts`).
- **Ojo:** `fecha` y `tipoCambio` viven en `compra`, no en `compra_version`: corregirlos exige versionarlos (migración) para no perder el original (RNF-052). Forma de pago, detracción, retención y percepción salen del XML: van en 065. Cambiar la fecha cambia las tasas vigentes (053).

### 059 · Ventas: corregir montos, excluir y exportar — RF-178 · nivel A
- **Ya existe:** grilla de lectura, alta manual, «Datos para SUNAT», lupa, correlatividad y cruce con SOL. Se excluye solo si la fila tiene un error que bloquea (012b D12).
- **Falta:** editar montos con cuadre en vivo, excluir cualquier venta con motivo y exportar a Excel (solo existe en compras: `compras/exportar.service.ts`).
- **Ojo:** `venta` no tiene versiones: copiar el modelo de `compra_version`.

### 060 · Exportaciones, IVAP y descuentos en ventas — RF-179 · nivel A
- **Problema de hoy:** `sire-archivo/src/txt/mapeo-ventas.ts` (`SIN_EQUIVALENTE`) rechaza **toda** la descarga o importación si una sola venta trae exportación, IVAP, descuentos, gratuitas, FOB o rango final. Un exportador o un vendedor de arroz no puede usar ventas.
- **Falta:** ampliar `FilaVentaSire`, las tablas, la grilla, los resúmenes y el archivo oficial (Anexo 3, campos 14, 22 y 23, hoy fijos en 0.00 en `formatos/valores.ts`). Retirar la regla R-2b de la 026: la prorrata tomará las exportaciones del SIRE.
- **IVAP en compras:** el Anexo 11 no tiene columna propia: la base va en «no gravadas» y el impuesto en «otros tributos». Se puede mostrar aparte, pero se envía así. En el XML es el tributo 1016.

### 061 · Estados del periodo, eliminar preliminar y registro final — RF-180 · nivel A · depende de D-1, D-3, D-5
- **Ya existe:** `abierto → revisado → generado → enviado` por libro (`compra_periodo`, `venta_periodo`) y `envio_sire` con reemplazar, aceptar y preliminar, doble confirmación y ticket (032).
- **Falta:** separar lo que hoy junta `enviado`: propuesta reemplazada, preliminar registrado, cargado completo, carga incompleta, rechazado y presentado. «Eliminar preliminar» y, según D-3, «Generar registro».
- **Ojo:** el orden real de SUNAT es reemplazar o aceptar la propuesta (ticket) → preliminar → registro final. El documento llama «Enviar» a este último, que es **irreversible**.

### 062 · Conciliación con SUNAT — RF-181, REQ-SIRE-CONCILIA · nivel A · depende de 061
- **La foto del envío ya existe:** `archivo_generado` guarda el ZIP inmutable con su SHA-256, que es lo que se envió. Las claves y los totales salen de leerlo.
- **Falta:** bajar lo cargado, comparar cantidad, totales y comprobante por comprobante (cargado, faltante, sobrante, distinto) y guardar el informe. Regla de oro: nunca «Cargado completo» sin evidencia descargada.
- **De dónde bajarlo:** compras ya presentadas, 5.51 (`descargarRegistroPresentado`, real); preliminar, 5.40 (falta la ruta); **ventas, sin método todavía**. Por confirmar si la propuesta refleja el reemplazo antes del preliminar.
- También: totales en `propuesta` al descargar (hoy guarda solo cantidades y hash).

### 063 · Inafectas en la prorrata — RF-182, R-INAF · nivel A · depende de D-2 y 060
- **Ya existe:** ventana de 12 meses, precedencia declarado > manual > SIRE y coeficiente (`packages/domain/src/prorrata`). Cada venta del SIRE trae su columna `inafecta`.
- **Falta:** lista de inafectas con «Incluir / No incluir», por operación y en lote; coeficiente con y sin ellas; memoria por tipo; coeficiente «pendiente»; auditoría con el valor anterior.
- **Ojo:** en un mes **declarado** el PDT da un total, sin detalle por operación. Salida: el reporte de casillas del SIRE (RVIE 5.23) separa la **105** (no gravadas) de la **109** (sin efecto en ratio); ver `conexiones-sol.md` §2.7 y P-11.
- Cambia la decisión U-2 de la 026: pedir confirmación.

### 064 · Determinación mensual del IGV — RF-183, RF-184, REQ-IGV · nivel A · depende de 063, D-7, D-9, D-10, D-12
- **Ya existe:** `estimarIgv` (ventas − DG − DGNG × prorrata), que se calcula al leer, y su nota «no incluye saldo a favor, percepciones ni retenciones» (026 U-8).
- **Falta:** saldo a favor arrastrado, retenciones y percepciones, ajustes, pendientes a la vista, borrador → confirmado, «receta» guardada para reproducir el cálculo, detalle de comprobantes por total, comparación con meses ya declarados e IVAP con su propia liquidación.
- **Casillas vistas en el reporte del SIRE** (`conexiones-sol.md` §2.7): ventas 100, 101, 102, 103, 105, 106, 109, 112, 127, 131, 154, 155, 160–163, 340; compras 107, 108, 110, 111, 113–117, 119, 120, 122, 140, 156, 157, 172, 173, 178.
- Pago a cuenta de Renta: fuera, solo dejar el espacio.

### 065 · Detracciones, retenciones, percepciones, bancarización y sustentos — RF-185 a RF-187 · nivel A · depende de 054
- **Ya existe:** `leerUbl`, que hoy **no** lee detracción, forma de pago, retención ni percepción. El SIRE trae una columna `Detracción`, ignorada en `mapeo-compras.ts`: sirve de indicio.
- **Falta:** leer esos datos del XML (código, porcentaje, monto y cuenta), registrar constancia, fecha y número de depósito, adjuntar PDF o foto a un comprobante y las columnas en la grilla. Bancarización y medio de pago: opcionales, solo aviso.
- **Regla:** porcentaje y monto nunca se estiman; sin dato confiable, se piden.

### 066 · Ajustes posteriores — RF-140 a RF-144, REQ-SIRE-AJUSTE · nivel A · depende de 061 y 062
- **Ya existe:** los permisos `ajustes.crear` y `ajustes.generar`, sin uso, y la descarga del registro presentado de compras.
- **Falta:** todo el flujo: abrir un periodo presentado en modo ajuste con aviso fijo, foto y conciliación propias, y su formato de archivo. Los anexos no están en el repo.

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

## Ya cubierto: no crear spec
Correlativos faltantes con alta en un clic (013) · validaciones previas (012, 043) · envío con ticket sin duplicados (032) · periodo sin operaciones en el archivo oficial (043 R-3) · R-ISC, R-ICB, R-MIX y R-HIS (011, 021, 033) · buzón (023, 024, 046) · trabajos con reintentos y reanudación (008). Estados del ticket: 01/02/05 en proceso, 03 con errores, 04/06 listo (041).
