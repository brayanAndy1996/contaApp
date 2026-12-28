<!--
Documento del contador (25 de diciembre de 2026), copiado sin cambios desde la línea siguiente al cierre de este comentario.
Manda en lo propio de ventas: faltantes, comparación con lo emitido, notas, anulados y boletas. Léelo por sección, no completo.
Ojo con §6 (boletas de S/ 700.00 exactos): ver «Comprobado con SUNAT» en docs/specs/HOJA-DE-RUTA.md.
-->

# Requerimientos ContApp — SIRE Ventas (RVIE)

**Para:** equipo de desarrollo de ContApp
**Alcance de esta entrega:** libro de **Ventas e Ingresos (RVIE, código 140000)** del SIRE. Se concentra en lo que SUNAT **no** resuelve solo: detectar comprobantes faltantes, conciliar lo emitido contra la propuesta, y validar sin frenar al contador. Es la pieza hermana del documento de **Compras (RCE)** — no lo repite, lo complementa.
**Fecha:** diciembre 2026
**Documento relacionado:** *Requerimientos ContApp — SIRE, IGV y Prorrata* (compras). Donde aquí se menciona IGV, prorrata, estados del periodo, auditoría o descarga de XML, aplican las mismas reglas de ese documento.

> Nota legal: los importes, tasas, umbrales y listas de esta especificación describen el comportamiento del software. Las reglas tributarias exactas (tasas, qué entra a la prorrata, plazos, umbrales de boletas) las fija y confirma el contador antes de programar. Donde dice **(confirmar)** hay que validar la norma vigente o la documentación de la API del SIRE.

---

## Cómo usar este documento (para el asistente de código)

- Cada requerimiento clave tiene un **ID** (p. ej. `REQ-RVIE-CONCILIA`). Úsalo en commits, ramas y pruebas.
- Los **criterios de aceptación** van en formato **Dado / Cuando / Entonces**: conviértelos en pruebas automatizadas, no solo en código.
- Lo marcado **(confirmar)** es una regla tributaria o un endpoint que define el contador o SUNAT. **No inventes valores** (tasas, umbrales, decimales, nombres de servicio): déjalo como parámetro configurable y anota el supuesto usado.
- **Audita todo** cambio de datos tributarios con su valor anterior y el nuevo (misma entidad `Auditoria` del documento de compras).
- Toda llamada a SUNAT debe ser **idempotente y reintentable**: guarda el ticket/identificador y nunca dupliques un envío.
- **El app nunca frena al contador; solo informa.** Avisa de faltantes, diferencias e inconsistencias, pero el contador puede continuar, modificar o sobrescribir bajo su criterio. La decisión final siempre es suya, y lo que fuerce queda en auditoría.

### Factibilidad y cero errores (regla que manda sobre todo lo demás)

- **Cada mejora debe poder programarse de forma confiable.** Si la forma "ideal" no se puede garantizar, usar el **método estándar y seguro** que sí funciona.
- **El objetivo número uno es cero errores.** Vale más un aviso que el contador confirma que un dato automático equivocado. El app no debe dejar mal al contador nunca.
- **No adivinar:** si falta un dato confiable (p. ej. hasta qué correlativo se emitió de verdad), se **pide o se confirma**, no se inventa — esto es la base del detector de faltantes de cola (sección 1).
- Donde la versión automática tenga riesgo, el requerimiento trae un **Plan seguro (fallback)**.

---

## 0. Punto de partida y filosofía de ventas

En ventas, SUNAT arma la propuesta del RVIE **casi perfecta**, porque la construye con los comprobantes electrónicos que ya recibió del propio emisor. Por eso **no replicamos** lo que SUNAT hace bien. El valor de ContApp en ventas está en los **bordes** donde la propuesta falla o queda incompleta:

- Cuando **no trae** una factura o una nota que sí se emitió.
- Cuando trae algo con **monto o fecha distintos** a lo emitido.
- Cuando hay **anulados, físicos o extemporáneos** que no calzan solos.

Lo que **ya existe** y no se rehace: alta manual de comprobantes faltantes, importar propuesta, exportar a Excel, y la detección de **saltos de correlativo** (hueco entre números). Este documento extiende esa detección y agrega la conciliación.

Regla de oro para todo el libro: **avisar y registrar en auditoría, nunca bloquear el cierre.**

---

## 1. Detector de comprobantes faltantes (REQ-RVIE-FALT)

El corazón del libro. Trabaja en **dos niveles**.

### 1.1 Nivel 1 — saltos internos (ya existe)
Detecta huecos entre correlativos de una misma serie: si hay F001-1, F001-2 y F001-4, avisa que falta F001-3. Se mantiene tal cual.

### 1.2 Nivel 2 — faltante de cola (NUEVO)
El caso que hoy se escapa: cuando lo que falta es el **último**. Si se emitió hasta F001-5 pero la propuesta solo trae hasta F001-3, el Nivel 1 no lo ve (no hay un número más arriba que delate el hueco). Para resolverlo hace falta el **"techo" real**: hasta qué correlativo se emitió de verdad por serie.

**Fuente del último real (en orden de confiabilidad):**
1. **Excel o XML subidos por el contador** (sección 1.3) — es la fuente elegida para esta entrega.
2. **Sondeo por `consultacpe`** — preguntar a SUNAT si existe el siguiente correlativo. Si existe allá pero no está en la propuesta → faltante de cola. Si no existe allá, **no prueba que la serie terminó**: puede ser un comprobante emitido que nunca llegó a SUNAT. En ese caso el app dice "SUNAT no registra el siguiente" y solo las fuentes 1, 3 o 4 pueden confirmar si se emitió. (Reusa el endpoint del documento de compras, sección 1.4 / Apéndice E. **(confirmar)** el endpoint oficial.)
3. **Pestaña "no incluidos" de la propuesta** — SUNAT coloca ahí los correlativos **rechazados**. Si aparece F001-5 como rechazado, sí se intentó emitir: avisar con ese motivo, no como "faltante" simple. **(confirmar)** si la API descarga esa lista.
4. **Registro manual del último esperado** por serie — último recurso, lo ingresa el contador.

**Regla anti-falsa-alarma (crítica para no dejar mal al contador):**
- Un correlativo **puede terminar legítimamente**: si ese mes solo se emitió hasta la 3, **no** se debe decir "falta la 4".
- Solo avisar de faltante de cola si hay **evidencia** de que el siguiente sí se emitió (está en el Excel o XML subido, `consultacpe` confirma que existe, o el contador lo registró).
- Sin evidencia, **no inventar** el faltante.
- Las **notas (crédito/débito) llevan su propia numeración**: cada serie se revisa por separado, nunca se mezcla con las facturas.

**Fallback:** si no hay fuente del último real disponible, el app opera solo con Nivel 1 (como hoy) y **marca** que la revisión de cola está limitada para ese cliente/serie, sin bloquear.

**Criterios de aceptación:**
- Dado F001-1, F001-2, F001-4 en la propuesta, Cuando corre el detector, Entonces avisa "falta F001-3" (Nivel 1).
- Dado que el Excel o XML subido llega hasta F001-5 y la propuesta hasta F001-3, Cuando corre el detector, Entonces avisa que faltan F001-4 y F001-5 (Nivel 2).
- Dado que la propuesta llega hasta F001-3 y **no hay evidencia** de un F001-4 emitido, Cuando corre el detector, Entonces **no** marca faltante de cola.
- Dado un faltante detectado, Cuando el contador lo revisa, Entonces puede **agregarlo** al registro (alta ya existente) o descartarlo, y queda en auditoría.

### 1.3 Carga de lo emitido: Excel o XML (REQ-RVIE-EMITIDO) — NUEVO
Por cada cliente y periodo, el contador sube lo que la empresa emitió. Es **opcional**: si no sube nada, el app sigue trabajando con los saltos de correlativo.

**Excel o CSV:**
- Columnas **mínimas**: tipo de comprobante, serie, número, fecha de emisión y total. **Recomendadas**: base, IGV, moneda, documento del cliente, estado (vigente / anulado) y documento de referencia en las notas.
- Ofrecer una **plantilla descargable** y también aceptar el Excel que exporta el sistema del cliente: el contador indica una vez qué columna es cada dato y el app **lo recuerda para ese cliente**.
- Si falta una columna recomendada, ese dato **no se compara** y se dice cuál faltó. No se rellena ni se calcula por adivinanza.

**XML:**
- Aceptar varios XML o un **ZIP**. Leer tipo, serie, número, fecha, moneda, montos por tributo y documento de referencia.
- Comprobar que el **RUC emisor sea el del cliente**. Los que no lo sean se apartan con aviso (pueden ser compras u otra empresa).
- Las constancias de recepción (CDR) que vengan en el ZIP no se cuentan como comprobantes.

**Normalización antes de comparar (evita falsas alarmas):**
- `F001-00000005` y `F001-5` son el mismo comprobante. La serie y el tipo se comparan sin espacios y en mayúsculas.
- **Moneda:** la propuesta de SUNAT muestra los montos en la moneda de la contabilidad (normalmente soles), con la moneda original y el tipo de cambio aparte. Para comparar una factura en dólares, el app convierte lo emitido con **ese mismo tipo de cambio** y admite diferencia de redondeo. Si el tipo de cambio no coincide, lo informa como diferencia de tipo de cambio, no de monto.
- Las notas de crédito pueden venir en positivo o en negativo según el sistema: se comparan con un solo criterio de signo.
- Las fechas ambiguas (p. ej. 03/04) se muestran en la vista previa para que el contador confirme el formato.

**Vista previa antes de guardar:**
- Mostrar cantidad, total, filas con problema (con el motivo) y, **por cada serie, el primer y el último número encontrado**.
- Preguntar: **"¿Este archivo contiene todo lo emitido en el periodo?"** El archivo demuestra que se emitió **al menos** hasta su último número, no que ahí terminó: pudo exportarse antes de fin de mes o traer XML incompletos.
- Si el contador no lo confirma, el resultado se marca **"revisión parcial"**. Puede continuar igual.

**Reglas de carga:**
- Subir el mismo archivo dos veces **no duplica** comprobantes. Una nueva carga muestra qué cambia y conserva la versión anterior en auditoría.
- Si el Excel y el XML del mismo comprobante **no coinciden**, mostrar ambos valores y dejar que el contador elija.
- Subir el archivo **no agrega nada al registro ni lo envía a SUNAT**: solo sirve para comparar. Cada faltante lo agrega el contador.

**Plan seguro sin archivo — revisar contra el mes siguiente:**
- El app guarda el último número de cada serie por periodo. Si la propuesta de un mes terminó en F001-10 y la del siguiente empieza en F001-12, avisa que falta F001-11 e indica que puede ser **de cualquiera de los dos periodos**.
- Este aviso llega tarde (un mes después), pero no necesita ningún archivo. Si el periodo ya se presentó, enlaza con el ajuste posterior.

**Criterios de aceptación:**
- Dado un Excel con `F001-00000005` y una propuesta con `F001-5`, Cuando se comparan, Entonces se reconocen como el mismo comprobante.
- Dado un XML cuyo RUC emisor no es el del cliente, Cuando se sube, Entonces se aparta con aviso y no entra a la comparación.
- Dado un archivo ya cargado, Cuando se vuelve a subir, Entonces no se duplica ningún comprobante.
- Dado un archivo que el contador no confirmó como completo, Cuando termina la revisión, Entonces se muestra "revisión parcial" y no "sin faltantes".
- Dado que un mes terminó en F001-10 y el siguiente empieza en F001-12, Cuando se trae la segunda propuesta, Entonces avisa que falta F001-11.
- Dado un periodo sin archivo subido, Cuando el contador continúa, Entonces el app no lo bloquea.

**Fuera de esta entrega:** conexión directa con sistemas de facturación. Dejar la carga separada del comparador para poder agregar esa fuente después.

---

## 2. Conciliación: emitido ↔ propuesta (REQ-RVIE-CONCILIA)

No basta con mirar si el comprobante **está**: hay que comparar que **calce**. El app enfrenta lo que la empresa emitió contra la propuesta del RVIE y clasifica cada comprobante en **cuatro grupos**:

| Grupo | Qué significa | Acción del app |
|---|---|---|
| **Coincidencia exacta** | Está en ambos, mismo monto y fecha | OK, nada que hacer |
| **Solo en la propuesta (SUNAT)** | SUNAT lo trae, la empresa no lo reconoce | Avisar para revisar |
| **Solo en lo emitido** | La empresa lo emitió, no está en la propuesta | Faltante → ver sección 1 |
| **Coincide con diferencia** | Está en ambos pero cambia **monto o fecha** | Avisar la diferencia exacta |

- La comparación es por **tipo + serie + número**, y luego contrasta **base imponible, IGV, total y fecha de emisión**.
- Las **diferencias de monto/fecha** son la fuente de error que el solo correlativo no ve. Se muestran con el valor de cada lado.
- **Causas típicas** que el app debe saber explicar: comprobantes anulados (sección 4), notas no aplicadas (sección 3), documentos no electrónicos/físicos (sección 5).

**Fuente de "lo emitido":** el Excel o los XML que sube el contador (sección 1.3). Si no está disponible, la conciliación se limita a lo que exista y se **marca** como parcial, sin bloquear.

**Criterios de aceptación:**
- Dado un comprobante en ambos con el mismo monto y fecha, Cuando se concilia, Entonces queda en "coincidencia exacta".
- Dado un comprobante con IGV distinto entre lo emitido y la propuesta, Cuando se concilia, Entonces aparece en "coincide con diferencia" mostrando ambos valores.
- Dado un comprobante solo en lo emitido, Cuando se concilia, Entonces se enlaza con el detector de faltantes (sección 1).

---

## 3. Notas de crédito y débito (REQ-RVIE-NOTAS)

Una causa frecuente de descuadre. El app revisa:
- Que cada nota (**tipo 07 crédito / 08 débito**) **referencie** correctamente su comprobante de origen (tipo, serie, número). Avisar si la referencia falta o apunta a un comprobante que no existe.
- **Desde el 1 de enero de 2027, cada nota modifica un solo comprobante.** Si una nota de 2027 referencia varios, avisar. En notas anteriores es válido y no se marca.
- La tasa de la nota se valida contra la del **comprobante que modifica**, no contra la vigente hoy.
- Que la nota esté **aplicada** al comprobante original (que efectivamente reste/sume al débito fiscal).
- Que la nota **reste o sume** en el periodo correcto. En el archivo de reemplazo, una nota de crédito gravada de un comprobante del **mismo periodo** va en los campos 15 y 17; si es de un **periodo anterior**, en los campos 16 y 18.
- Cada **serie de notas** se trata aparte en el detector de faltantes (sección 1).

Los motivos se cargan desde los catálogos de SUNAT como tabla con vigencia (en 2027 se agrega el motivo **13 – Penalidades** a las notas de débito). **(confirmar)** las convenciones de serie.

**Criterio de aceptación:**
- Dada una nota de crédito sin comprobante de origen válido, Cuando se revisa el periodo, Entonces el app avisa y la deja marcada, sin impedir el cierre.

---

## 4. Comprobantes anulados / dados de baja (REQ-RVIE-ANUL)

- Los comprobantes **anulados o dados de baja sí se anotan en el RVIE**: que aparezcan en la propuesta es **correcto** y no se avisa como error. (En compras es al revés: no se anotan.)
- Que estén anotados **no debe aumentar el débito fiscal**. **(confirmar)** en la estructura del Anexo 3 cómo van sus montos.
- Avisar solo cuando el **estado no coincide**: la empresa lo tiene como anulado y SUNAT como activo, o al revés.
- Un anulado **no es un correlativo faltante**.
- Distinguir **anulado** de **nota de crédito**: no son lo mismo y se tratan distinto.
- **Plazo de baja desde 2027:** en los sistemas del contribuyente, SFS y OSE, hasta el **séptimo día calendario desde el día siguiente a la generación** del comprobante (ya no desde la constancia de SUNAT). Si el contador quiere anular algo fuera de plazo, avisar.

**Criterio de aceptación:**
- Dado un comprobante de baja en la empresa y en SUNAT, Cuando se concilia, Entonces no genera aviso aunque figure en la propuesta.
- Dado un comprobante anulado en la empresa y activo en SUNAT, Cuando se concilia, Entonces el app avisa la diferencia de estado.

---

## 5. Comprobantes físicos / no electrónicos (REQ-RVIE-FISICO)

- Los comprobantes **no electrónicos** (físicos u otros autorizados que no se informan a SUNAT) **no entran solos** a la propuesta. Los de contingencia que sí se informaron ya vienen incluidos (sección 10).
- El app los identifica como "solo en lo emitido" (sección 2) y permite **agregarlos** al registro con el alta existente.
- No los trata como error: son un tipo de faltante **esperable** que el contador debe incorporar.

---

## 6. Boletas: correlativos y resumen diario (REQ-RVIE-BOLETA)

- El **resumen diario** es una forma de **enviar** las boletas a SUNAT; no elimina su numeración. Cada boleta conserva serie y correlativo.
- Por eso el detector de faltantes (sección 1) **también corre sobre las series de boletas**, en sus dos niveles.
- Si la propuesta o un registro antiguo trae una fila con **rango** (número inicial y final), el app cuenta todo el rango como presente y cuadra el total contra el detalle. **(confirmar)** en qué casos el RVIE trae boletas por rango.
- Un resumen diario no enviado o rechazado puede dejar fuera **varias boletas de un mismo día**: si faltan correlativos seguidos de una misma fecha, el app los agrupa en un solo aviso.
- La boleta debe identificar al cliente (tipo y número de documento) cuando su total **supera S/ 700**. S/ 700 exactos no obligan. Si falta, avisar.

**Criterios de aceptación:**
- Dadas las boletas B001-1, B001-2 y B001-4, Cuando corre el detector, Entonces avisa que falta B001-3.
- Dada una fila con rango B001-1 a B001-50, Cuando corre el detector, Entonces no marca faltantes dentro del rango.

---

## 7. Detracción, percepción y retención en ventas (REQ-RVIE-TRIB)

- **Detracción:** avisar cuando el monto de detracción asociado **no cubre** lo que corresponde al comprobante (alerta tipo SIA del propio SIRE). **(confirmar)** porcentajes/topes vigentes.
- **Percepción:** si la empresa es **agente de percepción**, validar que la percepción de la venta esté bien calculada; contemplar las **reversiones** (anulación de percepción).
- **Retención:** registrar las retenciones que le practican a la empresa en sus ventas, y sus reversiones.
- Todo como **aviso**, no como bloqueo; los montos exactos se parametrizan.

---

## 8. Ajustes a la propuesta y estados del flujo (REQ-RVIE-FLUJO)

El app acompaña el flujo completo del RVIE, no solo "aceptar tal cual":
- Qué permite SUNAT en ventas antes de generar:

| Necesidad | Camino |
|---|---|
| Todo está bien | **Aceptar** la propuesta |
| Agregar comprobantes físicos o corregir el tipo de cambio | **Complementar** |
| Falta una **nota de crédito electrónica** | **Reemplazar** la propuesta (no se puede agregar suelta) |
| Falta una **factura o boleta electrónica del mismo mes** | **Reemplazar** la propuesta. SUNAT indica que los demás electrónicos solo se pueden incluir sueltos si son de fecha anterior al periodo **(confirmar con una empresa real)** |
| Cambiar otros datos de lo propuesto | **Reemplazar** la propuesta (Anexo 3) |

- El app elige y explica el camino según la corrección. El contador siempre pulsa "Agregar" en el app; por detrás el app prepara el reemplazo o el complemento, y se lo dice antes de confirmar.
- La **generación final la hace el contador en SOL** (documento de compras, 1.7-A).
- SUNAT también ofrece **comparar** la propuesta contra un archivo propio (Anexo 3). Puede servir para contrastar el resultado de nuestro comparador.
- Estados: los **mismos** del documento de compras (Apéndice A de ese doc); no crear otra lista para ventas. Una corrección posterior a la presentación sigue el flujo de ajuste posterior (sección 1.9 de ese doc).
- Guardar una **"foto" del origen** (total de comprobantes y por tipo) para verificar que la generación quedó completa, igual que en compras.
- Lo **ya generado no se reemplaza**: se corrige con ajuste posterior. El reemplazo solo existe antes de generar.

### 8.1 Modificar y excluir ventas desde el Registro (REQ-RVIE-EDITAR) — pedido del contador

Cada fila del registro de ventas tiene **Modificar** y **Excluir**. El app avisa y el contador decide; nunca bloquea.

**Modificar:**
- Campos: fecha, tipo de venta (gravada, exportación, exonerada, inafecta), base, IGV, cliente y su documento.
- Serie, número y tipo de comprobante no se editan: identifican al comprobante. Si están mal, se excluye la fila y se agrega la correcta.
- Avisar que SUNAT ya tiene el comprobante y que, si la factura salió mal, lo usual es corregirla con una **nota de crédito o débito**.
- Conservar el valor original con un botón **"Volver a lo de SUNAT"**.
- Al cambiar el tipo o los montos, recalcular IGV y prorrata. Si pasa a inafecta, pedir la decisión de la prorrata.

**Excluir:**
- Casos habituales: duplicada, ya anotada en otro periodo, o no emitida por la empresa.
- SUNAT publica la opción "Excluir" para **compras**, no para ventas. En ventas el app prepara el **reemplazo** de la propuesta sin ese comprobante. **(confirmar con una empresa real)**
- Antes de confirmar, mostrar cuánto cambia el IGV y avisar que SUNAT puede ver la diferencia.
- Si está **anulada o de baja**, avisar que lo normal es dejarla: sí se anota en el RVIE.
- El motivo es sugerido, no obligatorio. La fila queda visible, no suma en ningún total y se puede volver a incluir.
- Una venta excluida **no** vuelve a salir como correlativo faltante.
- Lo que agregó el contador a mano se **quita**, no se excluye.

**Después de generar**, estos cambios no llegan a SUNAT: el app propone el ajuste posterior. Todo queda en auditoría con el valor anterior y el nuevo.

**Criterios de aceptación:**
- Dada una venta de la propuesta, Cuando el contador la modifica, Entonces se recalculan los totales y el camino pasa a "Reemplazar".
- Dada una venta modificada, Cuando pulsa "Volver a lo de SUNAT", Entonces recupera los valores originales.
- Dada una venta excluida, Cuando se calculan IGV, prorrata y totales, Entonces no se cuenta y tampoco aparece como faltante.
- Dada una venta anulada, Cuando el contador la excluye, Entonces el app avisa que normalmente se anota y permite continuar.

### 8.2 Generación incompleta

Una generación incompleta no se completa reenviando: las ventas omitidas se incorporan con **ajuste posterior** (Anexo 4).

---

## 9. Comprobantes extemporáneos / de periodos anteriores (REQ-RVIE-EXTEMP)

- Ventas que se **anotan fuera de su periodo** de emisión.
- El app debe reflejarlas en el periodo correcto y **no** contarlas como faltantes del periodo actual ni duplicarlas.
- Enlaza con el **ajuste posterior** del documento de compras (mismo mecanismo de cambio a un periodo ya presentado).

---

## 10. Comprobantes de contingencia (REQ-RVIE-CONTING)

- Los comprobantes emitidos en **contingencia** que ya se informaron a SUNAT **aparecen en la propuesta**.
- El app **no** debe hacer que el contador los agregue de nuevo: sería **duplicar**. Si los detecta ya presentes, lo indica.

---

## 11. Cobertura completa del formato y validación de tasas (REQ-RVIE-FORMATO)

Que la validación abarque **todas las columnas del Registro de Ventas (formato 14.1)**, no solo la parte gravada al 18%:

| Concepto | Tratamiento |
|---|---|
| **Gravada 18%** | IGV general |
| **Tasa reducida MYPE** | Restaurantes, hoteles y alojamientos: 10.5% en 2026 y **15% desde el 1 de enero de 2027**, según la fecha del comprobante |
| **Exonerada** | Sin IGV; **cuenta en la prorrata** (denominador) |
| **Inafecta** | Sin IGV; según el caso entra o no a la prorrata (ver doc compras, sección 3) |
| **Exportación** | **Tasa 0%**, pero **da derecho a crédito → va al NUMERADOR** de la prorrata (no es "no gravada") |
| **IVAP (arroz pilado)** | **4%**, tributo **1016**, afectación **17**; **fuera del IGV**, liquidación propia |
| **ISC y otros tributos** | Prever la columna si la empresa vende bienes afectos (nicho) |
| Importe total | Suma final del comprobante |

- La validación de IGV **avisa solo ante un desajuste real** contra las tasas válidas: **nunca** debe dar falsa alarma en la tasa reducida vigente a la fecha del comprobante, exportación 0% ni IVAP 4%.
- Las tasas, condiciones y vigencias viven en la **tabla parametrizable** del documento de compras (sección 2.5); este libro la **consume**, no la redefine.

**Criterio de aceptación:**
- Dada una venta de exportación (0%), Cuando se valida el IGV, Entonces **no** se avisa "IGV no cuadra".
- Dada una venta MYPE del 31/12/2026 al 10.5% y otra del 01/01/2027 al 15%, Cuando se validan, Entonces ninguna genera aviso.
- Dada una nota de crédito de 2027 sobre una factura de 2026 al 10.5%, Cuando se valida, Entonces no genera aviso.
- Dada una primera venta de arroz pilado (IVAP 4%), Cuando se valida, Entonces se reconoce como IVAP y no como IGV mal calculado.

---

## 12. Prorrata — lado ventas (REQ-RVIE-PRORRATA)

La prorrata **se calcula con datos de ventas** aunque **se aplique sobre el crédito de compras** (documento de compras, sección 3). Este libro aporta la **mitad de ventas**:

- Clasificar cada venta en **gravada / exportación / no gravada (exonerada + inafecta que entra)**.
- Las **inafectas** no se dan por excluidas: SUNAT las precarga en la casilla 109 (sin efecto en la prorrata). Mostrarlas para que el contador decida cuáles pasan a la 105 (documento de compras, secciones 3.2 y 3.3).
- Las ventas de **IVAP** cuentan como no gravadas (documento de compras, 2.5).
- **Exportación va al numerador** junto con las gravadas (da derecho a crédito).
- Acumular los **últimos 12 meses** para el coeficiente:

  **coeficiente = (gravadas + exportaciones) ÷ (gravadas + exportaciones + no gravadas)**

- La **salida** que el contador usa para declarar es el **porcentaje de crédito a tomar**, con su **desglose sustentable** (qué montos de ventas lo formaron, los 12 meses), para que pueda defenderlo si se lo observan.
- Gatillo: solo hay prorrata si existen operaciones **no gravadas** junto con gravadas. Si todo es gravado, no aplica.

> Por qué importa: los clientes con ventas exoneradas (Amazonía, agro, Apéndice I) mezcladas con gravadas necesitan este cálculo cada mes. Dar el **% exacto** protege al contador por partida doble: no se pasa de crédito (SUNAT lo observaría) ni se queda corto (perdería crédito al que tiene derecho).

**Nota cruzada:** el coeficiente que sale aquí es el que la sección 3 del documento de compras aplica al crédito de las compras comunes (DGNG). Se lee como un solo proceso.

---

## 13. Descarga del RVIE y de los XML (REQ-RVIE-DESCARGA)

Reusa íntegramente el flujo del documento *Implementación de descarga automática*:
- **Token** (api-seguridad.sunat.gob.pe) → **SIRE** con código de libro **140000 (RVIE)** por el flujo de ticket (export propuesta → consulta estado → descarga archivo) → **`consultacpe`** para el XML por comprobante cuando se necesite.
- La diferencia con compras es solo el **código de libro (140000 en vez de 080000)**; el resto del contrato HTTP es el mismo.
- Respaldos iguales: import por correo / carga manual si la API no responde.

---

## 14. Validación de estructura antes de enviar (REQ-RVIE-PVALIDA)

- Antes de generar/enviar, el app **verifica que el registro esté bien armado** (estructura, campos obligatorios, totales que cuadran) para no mandar algo que SUNAT rebote.
- SUNAT ofrece el **PVSIRE**, un programa de escritorio opcional donde el contribuyente inicia sesión. En su documentación no aparece una forma de integrarlo. El app hace sus **propias validaciones** con la estructura oficial y ofrece el PVSIRE como segunda revisión manual.
- Si encuentra un problema, lo **lista** y deja que el contador decida; **nunca bloquea**. Si es probable que SUNAT rechace el archivo, lo advierte con claridad y explica el motivo; si el contador continúa, queda en auditoría.

---

## Fase futura (fuera de este alcance): libro Diario desde SIRE

> No se desarrolla ahora — solo se deja previsto. El objetivo posterior es que, con la data ya limpia del SIRE (ventas y compras clasificadas, con su destino, tasa y tributo), ContApp **genere los asientos del libro Diario** casi automáticamente. Para que eso sea posible sin rehacer trabajo, **guardar desde ya** en cada comprobante los datos que luego alimentarán el asiento: destino del crédito, tipo de tributo (IGV/IVAP/ISC), tasa, cuenta sugerida. Hacer bien el SIRE ahora es el cimiento del diario después.

---

## Apéndice C-V — Glosario de Ventas

- **RVIE**: Registro de Ventas e Ingresos Electrónico. Código de libro **140000**.
- **Propuesta RVIE**: borrador que SUNAT arma con los comprobantes electrónicos que recibió del emisor.
- **Conciliación**: enfrentar lo emitido por la empresa contra la propuesta; clasifica en exacto / solo SUNAT / solo emitido / con diferencia.
- **Faltante de cola**: comprobante final de una serie que falta y que el salto de correlativo no detecta.
- **Nota de crédito / débito**: tipo 07 / 08; deben referenciar su comprobante de origen.
- **Anulación / baja**: dejar sin efecto un comprobante; distinto de la nota de crédito.
- **Resumen diario de boletas**: envío a SUNAT de las boletas de un día; cada una conserva su serie y número.
- **Reversión**: anulación de una percepción o retención.
- **Exportación**: venta a tasa 0% que **sí** da derecho a crédito (numerador de la prorrata).
- **IVAP**: Impuesto a la Venta de Arroz Pilado; 4%, tributo 1016, afectación 17; fuera del IGV.
- **Lo emitido**: comprobantes que la empresa emitió, según el Excel o los XML que sube el contador.
- **Revisión parcial**: resultado sobre un archivo que el contador no confirmó como completo.
- **PVSIRE**: programa validador de SUNAT para revisar la estructura del archivo antes de enviarlo.
- **Formato 14.1**: estructura del Registro de Ventas e Ingresos.

---

## Apéndice D-V — Criterios de aceptación base (resumen)

Formato **Dado / Cuando / Entonces**. Cada `REQ-RVIE-*` debería tener al menos una prueba automatizada.

**Faltantes (REQ-RVIE-FALT):**
- Nivel 1 detecta el salto interno; Nivel 2 detecta la cola solo con evidencia del último emitido; sin evidencia, no inventa el faltante.

**Carga de lo emitido (REQ-RVIE-EMITIDO):**
- No duplica al volver a subir, aparta los XML de otro RUC y no da por completo un archivo sin confirmar.

**Conciliación (REQ-RVIE-CONCILIA):**
- Clasifica correctamente en los cuatro grupos y muestra las diferencias de monto/fecha con ambos valores.

**Tasas y tributos (REQ-RVIE-FORMATO):**
- No da falsa alarma en exportación 0%, IVAP 4% ni en la tasa reducida que rija a la fecha del comprobante.

**Prorrata (REQ-RVIE-PRORRATA):**
- La exportación entra al numerador; la salida muestra el % y su desglose de 12 meses; sin operaciones no gravadas, no aplica prorrata.

**Regla transversal:**
- En todos los casos el app **avisa, registra en auditoría y permite continuar**; nunca bloquea el cierre.

---

## Apéndice E-V — Puntos a confirmar antes de programar

**Reglas tributarias — las define el contador:**

| # | Punto | Dónde | Qué definir |
|---|-------|-------|-------------|
| 1 | Boletas | 6 | **Aprobado por el contador (25/12/2026):** identificar al cliente si el total supera S/ 700. **Abierto:** casos en que el RVIE trae boletas por rango. |
| 2 | Notas electrónicas | 3 | **Aprobado por el contador (25/12/2026):** un solo comprobante por nota desde 2027. **Abierto:** convenciones de serie. |
| 3 | Porcentajes de detracción / percepción / retención | 7 | **Abierto.** Cargar la tabla vigente por tipo de operación. |
| 4 | Inafectas que entran a la prorrata | 11, 12 | **Aprobado por el contador (25/12/2026):** documento de compras, sección 3.2. |
| 5 | Tasas de IGV y vigencias | 11 | **Aprobado por el contador (25/12/2026):** documento de compras, sección 2.5. |

**Datos técnicos — se confirman con la documentación de la API del SIRE:**

| # | Punto | Dónde | Qué definir |
|---|-------|-------|-------------|
| 6 | Código de libro RVIE | 13 | **Resuelto:** 140000; exportación en `/rvie/propuesta/web/propuesta/{periodo}/exportapropuesta`. |
| 7 | Endpoint de XML por comprobante | 1.2, 13 | **Abierto:** `consultacpe` es experimental; probar con una empresa real. |
| 8 | Estados del ticket | 8, 13 | **Resuelto:** códigos 01 a 06 (documento de compras, 1.8.4). |
| 9 | Generación incompleta | 8 | **Resuelto:** ajuste posterior; no se reenvía. |
| 10 | PVSIRE | 14 | **Resuelto:** validaciones propias; PVSIRE como revisión manual opcional. |
| 11 | Excluir o modificar una venta por reemplazo | 8.1 | **Abierto:** confirmar con una empresa real que SUNAT acepta el reemplazo sin un comprobante de la propuesta. |

> Mientras un punto siga abierto, el app lo trata como parámetro configurable y, si afecta un resultado, lo muestra como **supuesto** (no como dato cerrado). Así nunca entrega un número apoyado en algo sin confirmar.
