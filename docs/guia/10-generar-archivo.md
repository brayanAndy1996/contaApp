# 10 · Generar el archivo SIRE

> Anterior: [09 · La lupa y el XML](09-lupa-y-xml.md) · Siguiente: [11 · Auditoría y notificaciones](11-auditoria-y-notificaciones.md) · Índice: [00-indice.md](00-indice.md)

Al terminar este módulo vas a poder revisar el periodo antes de generar (errores, avisos y resumen de cambios), generar el archivo TXT dentro de un ZIP para compras y para ventas, seguir el trabajo, descargar cualquier versión con su huella SHA-256 y volver a generar después de reabrir.

## Para qué sirve

Corregir las filas es la mitad del trabajo. La otra mitad es **entregar el registro corregido** en el formato que pide el SIRE. ContApp arma ese archivo de reemplazo por ti, pero solo cuando todo cuadra:

1. **El previo** revisa el periodo completo y te dice qué impide generar (errores), qué conviene mirar pero no impide (avisos) y qué cambió respecto de la propuesta (filas modificadas, excluidas y agregadas, y el efecto en el IGV).
2. **Generar** crea el TXT, lo comprime en un ZIP y lo guarda como una **versión** con número, fecha, autor y huella SHA-256. El periodo queda `generado` y ya nadie lo cambia sin reabrirlo.
3. **Las versiones** quedan guardadas para siempre: si reabres y generas otra vez, nace la versión 2 y la 1 se sigue pudiendo descargar.

Es el último paso del mes para cada libro: primero corriges compras y ventas, y al final generas el archivo de cada uno y, si tu estudio lo tiene encendido, lo envías a SUNAT ([módulo 20](20-enviar-a-sunat.md)). Piensa en el previo como la revisión del supervisor antes de firmar, y en la versión como la copia sellada que queda en el archivo del estudio.

> **El archivo ya sale en el formato oficial de SUNAT.** El RCE tiene 37 campos y el RVIE 33, con el nombre oficial (`LE…`), y fueron validados en el PVSIRE de SUNAT. Además, ContApp puede **enviarlo a SUNAT** y seguir el ticket desde este mismo panel, si el envío está encendido y tienes el permiso `sire.enviar`. Ese paso tiene su propio módulo: [20 · Enviar a SUNAT y seguir el ticket](20-enviar-a-sunat.md).
>
> Los montos de exportación, descuentos e IVAP (campos 14, 16, 18, 22 y 23) también se validaron en el PVSIRE, con datos inventados.
>
> Esa validación revisó solo la estructura. Lo que SUNAT compara al recibir el archivo (contra la propuesta, el estado de los comprobantes) se prueba recién con el envío real. Revisa el previo con cuidado antes de presentar.

## Quién puede usarlo

| Rol | Abrir el panel, ver el previo y las versiones, descargar | Generar y reabrir | Excluir y restaurar ventas del SIRE |
|---|---|---|---|
| Dueño | Sí, de todos los clientes | Sí | Sí |
| Administrador | Sí, de todos los clientes | Sí | Sí |
| Contador | Sí, de sus clientes asignados | Sí | Sí |
| Asistente | Sí, de sus clientes asignados | No | Sí, salvo con el periodo `revisado` |
| Lectura | Sí, de sus clientes asignados | No | No |

- Ver el previo, listar y descargar versiones pide `clientes.ver`.
- «Generar» y «Reabrir» piden `sire.aprobar_generar`. Sin ese permiso, en lugar del botón verás «No tienes permiso para generar el archivo.».
- «Enviar a SUNAT» pide `sire.enviar`, que por defecto tienen solo el Dueño y el Administrador (ver «Enviar el archivo a SUNAT» más abajo y el [módulo 20](20-enviar-a-sunat.md)). El Contador genera, pero no envía.
- Excluir y restaurar ventas pide `sire.clasificar` y respeta el estado del periodo (con `revisado`, solo quien tiene `sire.aprobar_generar`).

## Antes de empezar

- Haz el [módulo 07 · Ventas](07-ventas.md) y el [módulo 08 · Compras](08-compras.md): necesitas el cliente `20700000002` con las propuestas de compras y de ventas de `202610` descargadas.
- Conviene haber visto el [módulo 09 · La lupa y el XML](09-lupa-y-xml.md), porque con el XML las sugerencias de compras son exactas.
- El worker debe estar corriendo: la generación es un trabajo en segundo plano ([módulo 06](06-credenciales-y-trabajos.md)).

## Paso a paso

### Abrir el panel «Generar archivo» y leer el previo

1. Entra a las compras (o a las ventas) del cliente y del periodo.
2. Junto al estado del periodo, pulsa «Generar archivo». En un celular el botón está fijo al pie de la pantalla, sobre la barra del menú.
3. Se abre el panel «Generar archivo» con el subtítulo del libro: «Archivo TXT del Registro de Compras Electrónico (RCE) para el SIRE» o «Archivo TXT del Registro de Ventas e Ingresos Electrónico (RVIE) para el SIRE». Mientras carga verás «Cargando el previo…».
4. Lee el panel de arriba abajo:
   - El formato: «Formato RCE-ANEXO11 · versión anexo11-rs040-2022» (en ventas, «Formato RVIE-ANEXO3 · versión anexo3-rs112-2021»). Con el formato oficial no aparece ningún recuadro de «Provisional».
   - El veredicto: «El archivo está listo para generarse.» o «El archivo no se puede generar todavía.» con el motivo.
   - «Errores»: cada error con el comprobante, el código, el campo y una explicación con cifras, y el enlace «Ubicar en la grilla». Si el error es de un dato que pide el formato oficial, arriba de la lista verás un recuadro que explica qué pide (ver «Errores del formato oficial»).
   - «Sin operaciones»: si el periodo no tiene ninguna fila para el archivo, aparece este aviso (ver «Un periodo sin operaciones»).
   - «Avisos»: lo que conviene revisar pero no bloquea («Los avisos no impiden generar el archivo.»).
   - «Resumen de cambios del archivo»: «Modificadas», «Excluidas», «Agregadas» e «Impacto en el IGV» por DG, DGNG, DNG y «Total».
   - «Versiones generadas».
   - «Envío a SUNAT»: debajo de las versiones, solo si hay envíos o si puedes enviar (ver «Enviar el archivo a SUNAT»).

En compras, en una pantalla ancha (desde 1400 px) el panel se abre como una columna al lado de la grilla; en una más angosta se abre debajo de ella y la pantalla baja sola hasta el panel. En ventas se abre a la derecha. Para cerrarlo, pulsa «Cerrar».

**Resultado esperado:** sabes exactamente qué falta corregir antes de generar.

### Corregir los errores desde el previo

1. En «Errores», pulsa «Ubicar en la grilla» del error.
2. La grilla lleva esa fila a la vista y la resalta. En pantallas angostas el panel se cierra para no taparla; ábrelo de nuevo con «Generar archivo».
3. Corrige la fila. En compras: acepta la sugerencia, edita o excluye ([módulo 08](08-compras.md)). En ventas: usa «Más» → «Corregir montos» o excluye la venta ([módulo 07](07-ventas.md)). Si el error es de la fecha o del tipo de cambio de una compra, corrígelos con «Acciones» → «Corregir fecha y tipo de cambio» (mismo módulo). También puedes abrirla en la lupa ([módulo 09](09-lupa-y-xml.md)).
4. Con el panel abierto, el previo se vuelve a pedir solo cuando cambia la grilla.

**Resultado esperado:** el error desaparece de la lista. Cuando no queda ninguno, verás «Sin errores.» y «El archivo está listo para generarse.».

### Completar los datos que pide el formato oficial

El formato oficial pide datos que antes no hacían falta: fecha de vencimiento o de pago, año de la DAM, documento que modifica una nota y, en ventas, el nombre del cliente. ContApp los guarda cuando vienen en la propuesta, al descargarla o importarla. Si faltan, el previo te lo dice con un error y **no inventa el valor**.

1. En «Errores», lee el recuadro amarillo: explica qué pide cada tipo de error.
2. Si el periodo se descargó antes de esta mejora, vuelve a descargar la propuesta (o impórtala otra vez): ContApp completa solo los datos que estaban vacíos, sin tocar montos ni lo que ya tenías.
3. Si SUNAT no trae el dato, complétalo tú. En compras: «Acciones» de la fila, «Editar datos para SUNAT». En ventas: botón «Datos SUNAT» de la fila ([módulo 08](08-compras.md) y [módulo 07](07-ventas.md)).
4. Vuelve al previo: el error debe haber desaparecido.

**Resultado esperado:** los errores de datos para SUNAT se van y el archivo queda listo para generarse.

### Un periodo sin operaciones

Si el periodo no tiene filas para el archivo (la propuesta está vacía o todas las filas están excluidas), ContApp **sí** deja generar y crea un TXT vacío. El panel lo avisa con «Sin operaciones: se enviará un archivo vacío». Es lo que corresponde cuando el cliente no tuvo movimiento. El nombre del archivo lleva `0` en el indicador de operaciones (ver «Nombre del archivo»).

### Exportación, IVAP y descuentos (ventas)

En el archivo de ventas (RVIE), cada monto va en su campo ([módulo 07](07-ventas.md#exportación-ivap-y-descuentos)):

| Monto en ContApp | Campo |
|---|---|
| «Exportación» | 14 |
| «Dscto. base» | 16 |
| «Dscto. IGV» | 18 |
| «Base IVAP» | 22 |
| «IVAP» | 23 |

El valor FOB y las operaciones gratuitas no van en el archivo.

- **Nota de crédito de un periodo anterior.** El campo 16 lleva la base más su descuento, y el 18 el IGV más su descuento; los campos 15 y 17 van en 0.00.
- **Una factura de exportación sin cliente** se genera: con exportación mayor que 0, el documento y el nombre del cliente son opcionales.
- **Archivos de antes.** Los ya generados no cambian. Un periodo sin montos en esos cinco campos sale igual que antes, con la misma huella.

> **Ojo: falta comprobarlo con SUNAT.** Los campos 14, 16, 18, 22 y 23 con montos se validaron en el PVSIRE con datos inventados, pero no con un envío real. Revisa esas líneas antes de presentar el primer archivo que las lleve.

### Corregir o excluir una venta para poder generar

Cuando una venta tiene un error, el panel te lo recuerda: «Corrige los montos en la grilla (menú «Más») o excluye la venta con un motivo. Una venta en USD se corrige escribiendo los montos en soles y necesita tipo de cambio; si está «Por confirmar», confírmala primero.»

**Corregir.** Si el error es de los montos (IGV o «Los montos no cuadran con el total»), abre su fila en la grilla: «Más» → «Corregir montos» ([módulo 07](07-ventas.md)). En una venta en dólares escribes los montos en soles, y hace falta su tipo de cambio. Si está «Por confirmar», primero elige «Convertir a soles» o «Ya están en soles». La venta sigue en el archivo y cuenta en «Modificadas». Lo que no son montos se arregla de otra forma: el nombre del cliente, con «Datos SUNAT». Una venta en dólares sin tipo de cambio no se corrige aquí: exclúyela con un motivo o corrígela en tu sistema de facturación. Si la venta está anulada o de baja, no la excluyas: usa «Poner en 0.00».

**Excluir.** Es el último recurso: la venta no irá en el archivo.

1. En el panel de ventas, en el error de la venta, pulsa «Excluir». También puedes hacerlo desde la grilla ([módulo 07](07-ventas.md)).
2. Lee los avisos del diálogo: «La venta no irá en el archivo y SUNAT puede ver un salto en la numeración. Puedes restaurarla después.» y «Si está anulada o de baja, no la excluyas: debe ir en 0.00.», con el botón «Poner en 0.00».
3. Escribe el motivo (obligatorio, de 1 a 200 caracteres, en una línea) y pulsa «Confirmar».

**Resultado esperado:** «Venta excluida del archivo.» La venta sale en la grilla con la marca «Excluida» y en el panel aparece en «Ventas excluidas» con «Motivo: …». El resumen la cuenta en «Excluidas».

Para deshacerlo, en «Ventas excluidas» pulsa «Restaurar» y confirma («¿Restaurar la venta …? Volverá a validarse y a incluirse en el archivo.»). Su error vuelve y bloquea otra vez.

Puedes excluir cualquier venta del SIRE, tenga error o no. Una venta agregada a mano no se excluye: se quita con «Quitar» ([módulo 07](07-ventas.md)).

> **Ojo: excluir una venta válida declara menos IGV.** Si una factura está bien y la excluyes, el archivo no la declara y el IGV baja por lo que tiene. El motivo que escribes queda registrado. Si una nota de crédito o débito modifica esa venta, el diálogo y el previo te avisan. El aviso no bloquea.

### Generar el archivo

1. Con «El archivo está listo para generarse.», pulsa «Generar». El botón pasa a «Generando…».
2. Sigue el trabajo en el mismo panel: «En cola · posición N» (o «En cola»), luego «Generando el archivo…». Si quieres verlo en la lista general, pulsa «Ver trabajos».
3. Al terminar verás «Archivo generado.» y el previo se recarga.

**Resultado esperado:**

- En «Versiones generadas» aparece «Versión 1 · Generado el [fecha y hora] por [tu nombre]», el nombre del ZIP, la cantidad de líneas, «SHA-256 del ZIP» con la huella completa y el botón «Descargar». Sin marca de «Provisional».
- El periodo queda `generado`. La grilla pasa a solo lectura con «El periodo ya está generado: reábrelo para modificarlo.».

Se puede generar desde un periodo `abierto` o `revisado`. Dos clics seguidos en «Generar» dan un solo trabajo y una sola versión.

### Descargar una versión

1. En «Versiones generadas», pulsa «Descargar» en la versión que quieras.
2. El navegador guarda el ZIP. Dentro va el TXT, con el mismo nombre y extensión `.TXT`.

**Nombre del archivo:** es el nombre oficial de SUNAT, `LE{RUC}{AAAAMM}00{libro}02{O}{I}{M}2`:

| Parte | Qué es |
|---|---|
| `LE` | Libro electrónico. |
| `{RUC}` y `{AAAAMM}` | El RUC del cliente y el periodo. |
| `00` | Fijo. |
| `{libro}` | `080400` para compras (RCE), `140400` para ventas (RVIE). |
| `02` | Reemplazo de la propuesta. |
| `{O}{I}{M}` | `O` es `1` (operativo). `I` es `1` si hay operaciones y `0` si el archivo va vacío. `M` es `1` (soles). |
| `2` | Fijo. |

Por ejemplo, las compras del cliente `20700000002` de `202610` salen como `LE2070000000220261000080400021112.zip` (con `LE2070000000220261000080400021112.TXT` dentro) y las ventas, como `LE2070000000220261000140400021112.zip`. La versión más reciente se descarga con ese nombre. Las versiones anteriores se descargan con `_vN` al final (`LE2070000000220261000080400021112_v1.zip`) para que no se pisen en tu carpeta. El contenido no cambia.

Antes de entregarte el ZIP, ContApp recalcula su huella. Si no coincide con la guardada, no lo descarga y te dice «El archivo guardado no coincide con su huella: no se puede descargar.».

### Reabrir y generar de nuevo

1. En el estado del periodo, pulsa «Reabrir» y confirma («¿Reabrir el periodo generado? Volverá a quedar abierto para modificarlo.»).
2. El periodo vuelve a `abierto`. En el panel, «Versiones generadas» muestra el aviso «Reabierto después de la última versión».
3. Haz tus correcciones y vuelve a pulsar «Generar».

**Resultado esperado:**

- Si cambiaste algo (por ejemplo, corregiste los montos de una venta), nace la **versión 2**. La versión 1 se sigue descargando con su huella original.
- Si **no** cambiaste nada, ContApp **no crea una versión nueva**. El trabajo termina, el periodo vuelve a `generado` y la lista sigue con las mismas versiones.
- A veces nace una **versión nueva con el mismo contenido** que la anterior. Pasa cuando el TXT sale idéntico, pero cambió la cantidad de filas modificadas, excluidas o agregadas. Las dos versiones tienen las mismas líneas y la última lleva las cantidades de ahora.

Dos ejemplos de versión nueva con el mismo contenido:

- Generaste la versión 1 con 5 líneas. Reabres, una descarga trae una factura nueva y la excluyes. El archivo sigue con las mismas 5 líneas, pero ahora hay 1 excluida: nace la versión 2.
- Una nota de crédito de un periodo anterior llegó en las columnas de descuento y la pasas a base e IGV. En el archivo da la misma línea ([módulo 07](07-ventas.md#nota-de-crédito-de-un-periodo-anterior)), pero ahora hay 1 modificada: nace otra versión.

Esto importa para «Aceptar propuesta» ([módulo 20](20-enviar-a-sunat.md)), que solo se permite si la última versión tiene 0 modificadas, 0 excluidas y 0 agregadas. En los dos ejemplos ya no se puede aceptar la propuesta: hay que enviar el archivo. Vale igual para compras y ventas.

Reabrir nunca borra versiones.

Hay dos casos en que reabrir cambia:

- Si hay un envío a SUNAT **en curso** (no final), no puedes reabrir ni generar: «Hay un envío a SUNAT en curso de este periodo: espera a que termine.».
- Si el periodo está «Enviado a SUNAT» (SUNAT ya procesó el envío sin errores), «Reabrir» pide confirmar este aviso: «SUNAT ya tiene esa versión. Reabrir el periodo no cambia lo que SUNAT recibió: para corregirlo tendrás que generar y enviar de nuevo.».

## Qué ves en pantalla

![Panel «Generar archivo» de compras con el formato RCE-ANEXO11, los avisos, el resumen de cambios y la versión 1 con el nombre oficial LE2070000000220261000080400021112.zip](web/img/generar-archivo.png)

*El panel «Generar archivo»: el formato, el veredicto, los errores con «Ubicar en la grilla», los avisos, el resumen de cambios y las versiones generadas.*


### Veredicto y motivos

| Lo que ves | Qué significa |
|---|---|
| «El archivo está listo para generarse.» | Sin errores. «Generar» está habilitado (si tienes el permiso). |
| «El archivo no se puede generar todavía. Hay errores por corregir antes de generar.» | Hay al menos un error en «Errores». |
| «El archivo no se puede generar todavía. El periodo ya está generado: reábrelo para generar de nuevo.» | Ya hay una versión vigente. Reabre para generar otra. |
| «El periodo ya se envió a SUNAT. Reábrelo solo si necesitas generar otra versión.» | El periodo está «Enviado a SUNAT»: no queda nada pendiente. Lee el aviso de «Reabrir» antes de confirmar. |
| «El archivo no se puede generar todavía. El cliente está archivado y es de solo lectura.» | Un cliente archivado no genera, pero sus versiones se siguen descargando. |
| «El archivo no se puede generar todavía. El formato del archivo aún no es el oficial de SUNAT.» | Ya no debería salir: el formato oficial está activo. Si lo ves, el sistema está mal configurado: avisa al administrador. |

### Errores y avisos más comunes

| Código | Dónde | Qué significa | ¿Bloquea? |
|---|---|---|---|
| `IGV` | Compras y ventas | El IGV no corresponde a ninguna tasa vigente de la base. Ejemplo: «1.61 no es 18 % ni 10.5 % de 21.48». La tolerancia es ±0.01 en soles; en un comprobante en dólares, `0.015 × TC + 0.01` redondeado hacia arriba (±0.07 con TC 3.750), porque SUNAT convierte y redondea la base y el IGV por separado. En una factura o boleta de venta con descuento, el descuento de IGV se revisa además contra su descuento de base (campo `descuentoIgv`). | Sí |
| «Los montos no cuadran con el total» (`CUADRE`) | Compras y ventas | La suma de las columnas no es igual al total. | Sí |
| «Falta el tipo de cambio de un comprobante en USD» (`USD_SIN_TC`) | Compras y ventas | Un comprobante en USD no tiene tipo de cambio. En compras, se escribe con «Corregir fecha y tipo de cambio» ([módulo 08](08-compras.md)). En ventas no se escribe aquí: exclúyela con un motivo o corrígela en origen. | Sí |
| «Falta confirmar si los montos están en soles» (`MONTOS_POR_CONFIRMAR`) | Compras y ventas | Una compra o una venta agregada en dólares sigue «Por confirmar»: sus montos no están convertidos. En compras, su ayuda: «Hay compras agregadas en dólares sin confirmar. En Compras, filtra «Montos por confirmar» y revisa cada una: si sus montos están en dólares, elige «Convertir a soles»; si ya están en soles, elige «Ya están en soles». Después vuelve a generar el archivo.». En ventas: «Hay ventas agregadas en dólares sin confirmar. En Ventas, busca las marcadas «Por confirmar» y abre «Más» en cada una: si sus montos están en dólares, elige «Convertir a soles»; si ya están en soles, elige «Ya están en soles». Después vuelve a generar el archivo.». Mientras quede una, no se genera (en compras, tampoco en lote). | Sí |
| «Los montos están en dólares y deben ir en soles» (`MONTOS_EN_DOLARES`) | Solo compras | Una compra que no es agregada tiene sus montos en dólares y el archivo los declararía como soles. Con datos normales no sale. Si sale, revisa su «Historial» antes de generar. | Sí |
| `DUPLICADO`, `FECHA_INVALIDA`, `FECHA_POSTERIOR_AL_PERIODO`, `TC_INVALIDO` | Compras y ventas | Comprobante repetido, fecha mal escrita o posterior al periodo, tipo de cambio inválido. En compras, la fecha y el tipo de cambio se corrigen con «Corregir fecha y tipo de cambio» ([módulo 08](08-compras.md)). | Sí |
| «Sin operaciones» (`SIN_FILAS`) | Compras y ventas | «Sin operaciones: se enviará un archivo vacío». El periodo no tiene filas para el archivo. | No: se genera un TXT vacío |
| «Falta la fecha de vencimiento o de pago» (`FALTA_VENCIMIENTO`) | Compras y ventas | Ver «Errores del formato oficial». | Sí |
| «Falta el documento que modifica la nota» (`FALTA_DOC_MODIFICADO`) | Compras y ventas | Una nota de crédito o débito sin su documento modificado completo. | Sí |
| «Año de la DAM o DSI no válido» (`DAM_ANIO`) | Solo compras | Ver «Errores del formato oficial». | Sí |
| «Falta el nombre del cliente» (`FALTA_NOMBRE_CLIENTE`) | Solo ventas | Ver «Errores del formato oficial». | Sí |
| `R-ISC`, `R-NEW`, `R-GP` | Solo compras | Posible ISC en la base, proveedor nuevo, posible gasto no deducible. | No |
| «IVAP que no cuadra» (`IVAP_NO_CUADRA`) | Solo ventas | «El IVAP (20.02) no es el 4 % de su base (500.00).», con tus cifras. La tasa está por confirmar con el contador. | No |
| «Descuento sin IGV» (`DESCUENTO_SIN_IGV`) | Solo ventas | «Hay descuento de base y no hay descuento de IGV. Revisa si corresponde.». Ver [módulo 07](07-ventas.md#exportación-ivap-y-descuentos). | No |
| «Salto en la correlatividad de los comprobantes» (`SALTO_CORRELATIVIDAD`) | Solo ventas | «Falta B001-291» o «Faltan B003-402 a B003-404». Se justifica en el [módulo 07](07-ventas.md). | No |
| «Nota de una venta excluida» (`NOTA_DE_EXCLUIDA`) | Solo ventas | «F001-1 · Nota de una venta excluida · Modifica a F001-10, que excluiste. Revisa si también va excluida.». Una nota de crédito o débito del periodo modifica una venta que excluiste. Si la nota es a mano, dice «Revisa si también la quitas.». Ver [módulo 07](07-ventas.md). | No |
| `RAZON_SOCIAL_RECORTADA` | Compras y ventas | La razón social tenía más de 100 caracteres y se recortó a 100. | No |
| «Fecha corregida» (`FECHA_CORREGIDA`) | Solo compras | Corregiste la fecha de una compra del SIRE que va en el archivo: «El SIRE propone 05/01/2027 y se enviará 28/12/2026.». El archivo lleva la corregida. | No |
| «Tipo de cambio corregido» (`TC_CORREGIDO`) | Solo compras | Corregiste el tipo de cambio de una compra del SIRE que va en el archivo: «El SIRE propone el tipo de cambio 3.700 y se enviará 3.750.». Si la propuesta no lo traía: «El SIRE no trae tipo de cambio y se enviará 3.750.». Una compra con los dos datos corregidos tiene los dos avisos. | No |

Si hay muchos errores, al final verás «Y N errores más que no se muestran.». Corrige los visibles y el previo mostrará los siguientes. Con los avisos pasa lo mismo: el previo muestra los primeros 1.000 y el resto lo resume en «Y N avisos más que no se muestran.». Esos avisos tampoco impiden generar.

### Errores del formato oficial

Nacen de lo que pide el formato oficial de SUNAT. Cada uno bloquea la generación hasta que lo corrijas. Cuando hay alguno, el previo muestra un recuadro con la explicación de abajo y este aviso: «Las filas descargadas antes de que el archivo pidiera estos datos pueden necesitar completarlos. Vuelve a descargar la propuesta del periodo para traerlos.» y «También puedes completarlos con «Editar datos para SUNAT» en la fila, en compras y en ventas.»

| Lo que ves | Cuándo sale | Cómo se corrige |
|---|---|---|
| «Falta la fecha de vencimiento o de pago». Explicación: «El campo fechaVencimiento es obligatorio en este tipo de comprobante (fecha de vencimiento o de pago)». | Comprobantes tipo 14 (compras y ventas) y, en compras, también los tipos 46 y 50 a 54. | Escribe «Fecha de vencimiento o pago» en «Datos para SUNAT» de la fila. |
| «Falta el documento que modifica la nota». Explicación: «El campo modFecha es obligatorio: una nota de crédito o débito debe indicar el documento que modifica». El nombre del campo cambia: `modFecha`, `modTipo`, `modSerie`, `modNumero` y, en compras, `modDam` si lo modificado es una DAM o DSI. | Notas 07, 08, 87 y 88 sin la fecha, el tipo, la serie o el número del documento modificado. | Completa los datos en «Documento que modifica». Sale un error por cada dato que falta. |
| «Año de la DAM o DSI no válido». Explicación: «El campo damAnio debe ser el año de la DAM o DSI: mayor que 1981 y no posterior al año del periodo». | Compras tipo 50 a 54 con el año vacío o fuera de rango. | Escribe «Año de emisión de la DAM o DSI» con 4 cifras, por ejemplo `2026`. |
| «El campo descuentoBase debe ser negativo…» o «descuentoIgv» (`PATRON`) | Ventas: una nota de crédito que modifica un comprobante de un mes anterior y quedó con base o IGV en positivo (por ejemplo, al corregirla). | Déjala en negativo: «Más» → «Corregir montos» o «Volver al original». |
| «El campo descuentoBase es un descuento: debe ir en negativo» o «descuentoIgv» (`PATRON`) | Ventas: cualquier comprobante con un descuento en positivo. | Ponlo en negativo: «Más» → «Corregir montos». |
| «Falta el nombre del cliente». Explicación: «El campo nombreContraparte es obligatorio en este comprobante (facturas y boletas de 700.00 o más)». | Ventas: facturas, y boletas 03 y 12 desde S/ 700.00 (en dólares, se compara en soles con el tipo de cambio). En esas ventas también se exigen el tipo y el número de documento del cliente: `-` no vale. No sale si la venta tiene exportación mayor que 0. | Escribe «Nombre o razón social del cliente» (y el documento, si falta). |
| «El campo tipoComprobante no tiene el formato esperado» (`PATRON`) | Compras con tipo 97 o 98: el reemplazo del RCE no los admite. | Ese comprobante no puede ir en este archivo: corrige su tipo si estaba mal o exclúyelo. |
| «El campo … tiene un carácter no permitido (U+007C) en la posición N» (`CARACTER_NO_PERMITIDO`) | Un texto (razón social, serie, nombre del cliente) con `\|`, `/` o `\`. Los códigos que verás son U+007C, U+002F y U+005C. | Quita ese carácter del texto. |
| «El campo … no tiene el formato esperado» (`PATRON`) en un monto | Un monto con más de 12 cifras enteras. | Revisa el monto: casi seguro es un error de digitación. |

<!-- VERIFICAR: el código y el campo exactos que muestra el previo para los tipos 97 y 98, para `/` y `\` en un texto y para un monto con más de 12 enteros salen de la validación genérica de campos (PATRON, LONGITUD o CARACTER_NO_PERMITIDO); confirmarlos en pantalla. -->

### Resumen de cambios

| Dato | Qué cuenta |
|---|---|
| «Modificadas» | Filas de la propuesta en las que cambió algún dato que va en el archivo: montos, destino y, en compras, también la **fecha** o el **tipo de cambio** corregidos, aunque los montos sean los mismos. Cada fila cuenta una vez, tenga uno o varios cambios; las excluidas y las agregadas se cuentan aparte. En ventas son las que corregiste o pusiste en 0.00; la que devolviste al original no cuenta. Una agregada a mano cuenta en «Agregadas», aunque la corrijas. |
| «Excluidas» | Filas que no irán en el archivo. |
| «Agregadas» | Filas que agregaste a mano o desde XML. |
| «Impacto en el IGV» | Cuánto cambia el IGV respecto de la propuesta, por DG, DGNG y DNG (los que aplican) y «Total», en soles. En ventas, contra lo que trajo el SIRE: una corrección también mueve esta cifra, y cuentan el IGV y su descuento (el IVAP no es IGV). |
| «N filas en USD no se incluyen en el impacto: falta su tipo de cambio.» | Filas en USD sin tipo de cambio: no se pueden convertir a soles. |

### Cada versión

| Dato | Ejemplo |
|---|---|
| Número, fecha y autor | «Versión 1 · Generado el [fecha y hora de Lima] por Usuario A» |
| Nombre del ZIP y líneas | `LE2070000000220261000080400021112.zip` · «5 líneas» (una por fila no excluida) |
| «SHA-256 del ZIP» | Los 64 caracteres de la huella, completos. Sirve para comprobar que el archivo que tienes es exactamente el que generó ContApp. |
| Marca | Las versiones generadas antes del formato oficial conservan «Provisional: no subir a SUNAT». Las nuevas no la llevan. |

### Avisos en versiones de antes del cambio de montos

Una versión generada antes de guardar los montos en soles puede llevar compras o ventas que agregaste en dólares sin pasar a soles, o un impacto en el IGV calculado mal. Los archivos ya generados no cambian: ContApp solo lo avisa, en la versión y en su envío. Con compras, los avisos son estos:

| Dónde sale | Texto |
|---|---|
| En la versión | «Este archivo puede llevar compras que agregaste en dólares sin pasar a soles. Confirma los montos en Compras y genera el archivo de nuevo. Si ya lo subiste a SUNAT, revisa ese periodo.» |
| En la versión, si el IGV puede estar mal | «El impacto en el IGV calculado con este archivo puede estar mal por las compras en dólares. Antes de declarar, revisa el IGV en el resumen de Compras.» |
| Antes de enviar | «Antes de enviar: este archivo puede llevar compras que agregaste en dólares sin pasar a soles. Cancela, confirma los montos en Compras y genera el archivo de nuevo.» |
| En un envío ya hecho | «El archivo de este envío puede llevar compras que agregaste en dólares sin pasar a soles. Confirma los montos en Compras; si estaban mal, genera y envía el archivo de nuevo.» |

Con ventas, los mismos avisos dicen:

| Dónde sale | Texto |
|---|---|
| En la versión | «Este archivo puede llevar ventas que agregaste en dólares sin pasar a soles. Confirma los montos en Ventas y genera el archivo de nuevo. Si ya lo subiste a SUNAT, revisa ese periodo.» |
| En la versión, si el IGV puede estar mal | «El impacto en el IGV calculado con este archivo puede estar mal por las ventas en dólares. Antes de declarar, revisa el IGV en el resumen de Ventas.» |
| Antes de enviar | «Antes de enviar: este archivo puede llevar ventas que agregaste en dólares sin pasar a soles. Cancela, confirma los montos en Ventas y genera el archivo de nuevo.» |
| En un envío ya hecho | «El archivo de este envío puede llevar ventas que agregaste en dólares sin pasar a soles. Confirma los montos en Ventas; si estaban mal, genera y envía el archivo de nuevo.» |

## Reglas y límites

| Mensaje que ves | Por qué | Qué hacer |
|---|---|---|
| «Hay errores por corregir antes de generar el archivo.» | Alguien pidió generar con errores. Nunca se puede forzar. | Corrige o excluye las filas con error. |
| «El periodo cambió desde que viste el previo. Se recargó el previo: revísalo y vuelve a generar.» | Entre que abriste el previo y pulsaste «Generar», alguien cambió una fila (o excluyó o restauró una venta). ContApp no genera algo distinto de lo que viste. | Revisa el previo recargado y vuelve a pulsar «Generar». |
| «El estado del periodo cambió desde que viste el previo. Se recargó el previo: revísalo y vuelve a generar.» | Otra persona marcó revisado, generó o reabrió el periodo mientras tanto. | Revisa el estado y repite. |
| «No se pudo generar el archivo. Se recargó el previo: revisa su estado.» | El trabajo falló (por ejemplo, una fila cambió justo después de encolar). El periodo vuelve a su estado anterior y no queda versión. | Lee el previo recargado: muestra la causa vigente. |
| «La generación se canceló.» | Alguien canceló el trabajo en «Trabajos». | Vuelve a generar. |
| «El periodo ya está generado: reábrelo para generar de nuevo.» | Ya hay una versión vigente. | «Reabrir» (con `sire.aprobar_generar`). |
| «El cliente está archivado y es de solo lectura.» | Cliente archivado. | Reactívalo si necesitas generar ([módulo 05](05-clientes.md)). Descargar sí se puede. |
| «El archivo guardado no coincide con su huella: no se puede descargar.» | El ZIP guardado se alteró. ContApp no entrega un archivo distinto del que generó. | Avisa al administrador del sistema. Puedes reabrir y generar una versión nueva. |
| «No se pudo calcular el resumen del archivo: hay montos fuera de rango.» | Algún monto excede el rango permitido. | Revisa las filas con montos enormes. |
| «Escribe un motivo de 1 a 200 caracteres en una sola línea.» | Excluir una venta exige motivo. | Escríbelo. |
| «Esta venta la agregaste a mano: usa «Quitar».» | Intentaste excluir una venta agregada a mano. | Usa «Quitar». |
| «La venta ya está excluida.» | Otra persona la excluyó antes. | Recarga la pantalla. |

Además:

- Compras y ventas se generan **por separado**, cada uno desde su pantalla. Un archivo es de un cliente, un periodo y un libro.
- Las versiones son inmutables: nadie las edita ni las borra. Corregir una venta después no cambia un archivo ya generado: hay que reabrir y generar de nuevo.
- La generación no usa las credenciales del cliente ni se conecta con SUNAT. El envío sí, y es otro paso ([módulo 20](20-enviar-a-sunat.md)).
- Las versiones antiguas, generadas con el formato provisional, se siguen descargando y conservan su marca. Al volver a generar, el archivo nuevo sale en el formato oficial.
- Un previo que tenías abierto antes de esta mejora puede decir una vez «El periodo cambió desde que viste el previo.»: ábrelo de nuevo y genera.
- El formato provisional ya no es el de siempre: solo existe en desarrollo y pruebas del sistema.

## Enviar el archivo a SUNAT

Con la versión generada, ContApp puede enviarla por ti. Es un paso aparte, con su propio módulo: [20 · Enviar a SUNAT y seguir el ticket](20-enviar-a-sunat.md). Aquí va lo esencial.

- Debajo de «Versiones generadas» aparece la sección «Envío a SUNAT» con el botón «Enviar a SUNAT». Solo lo ves si tienes `sire.enviar` (Dueño y Administrador por defecto) y el envío está encendido para tu estudio.
- Al pulsarlo se abre «Confirmar envío a SUNAT» con el resumen, y tienes que escribir el periodo (AAAAMM) para confirmar. Es una **doble confirmación**: no se puede deshacer.
- Después ves el estado del envío y su ticket, que avanzan solos, hasta «Procesado por SUNAT» o «Procesado con errores». Si no hay errores, el periodo pasa a «Enviado a SUNAT».
- **Se envía lo corregido.** Si corregiste la fecha o el tipo de cambio de una compra, o los montos de una venta, el archivo lleva los valores corregidos, los mismos que ves en el previo. Ese punto todavía no está confirmado con un envío real: el primer envío que tenga correcciones hay que revisarlo en el SIRE (fecha y tipo de cambio de esas compras, montos de esas ventas).
- Con ventas corregidas o en 0.00 no aparece «Aceptar propuesta en SUNAT»: esas ventas cuentan en «Modificadas» ([módulo 20](20-enviar-a-sunat.md)).
- Una versión «Provisional» no se envía. Con un envío en curso no puedes reabrir ni generar.
- El envío viene **apagado de fábrica**. En desarrollo solo funciona con un simulador. Para enviar de verdad, hace falta encenderlo en el servidor y en el estudio, y se recomienda un piloto supervisado antes del primer cliente real.

Si tu estudio no tiene el envío encendido, sigue valiendo el camino de siempre:

- Descarga el ZIP y súbelo tú por la vía de SUNAT que uses. Antes, revisa el TXT contra tu registro.
- Guarda el ZIP junto con su SHA-256 como respaldo de la revisión del mes.
- Un archivo vacío (periodo sin operaciones) se presenta igual.

## Pruébalo con los datos de prueba

Usa el cliente `20700000002`, periodo `202610`, con un usuario que tenga `sire.aprobar_generar` (por ejemplo, el Dueño del estudio de prueba).

**Compras: previo con errores**

1. Antes de corregir la mixta, abre «Generar archivo» en compras.
2. Debes ver «El archivo no se puede generar todavía. Hay errores por corregir antes de generar.» y, en «Errores», F001-2056 con `IGV` y la explicación «1.61 no es 18 % ni 10.5 % de 21.48». «Generar» está deshabilitado.
3. En «Avisos» debe aparecer F001-1040 (San Juan) con `R-ISC`. Puede haber también avisos `R-NEW` o `R-GP`. Ninguno bloquea.

**Compras: corregir y generar la versión 1**

4. Pulsa «Ubicar en la grilla» en el error de F001-2056 y acepta su sugerencia R-MIX (8.97 gravado, 12.51 no gravado). Si quieres, acepta también la de San Juan (770.00 a ISC).
5. El previo debe decir «Sin errores.» y «El archivo está listo para generarse.». El resumen cuenta las filas que modificaste.
6. Pulsa «Generar». Verás «En cola…», «Generando el archivo…» y «Archivo generado.».
7. En «Versiones generadas»: «Versión 1», `LE2070000000220261000080400021112.zip`, «5 líneas» y la huella SHA-256 completa, sin marca de «Provisional». El estado del periodo es «Generado».
8. Pulsa «Descargar» y abre el ZIP: dentro hay `LE2070000000220261000080400021112.TXT` con 5 líneas, cada una con 37 campos separados por `|`.

**Compras: reabrir y generar de nuevo**

9. Pulsa «Reabrir» y confirma. El panel muestra «Reabierto después de la última versión».
10. Sin cambiar nada, pulsa «Generar». Termina con «Archivo generado.», pero **no** aparece una versión 2: no hubo cambios.
11. Pulsa «Reabrir» otra vez. Excluye la compra F001-5070 (zapatilla) con un motivo, desde la grilla. El resumen debe contar 1 en «Excluidas».
12. Pulsa «Generar». Ahora sí aparece «Versión 2» con «4 líneas». Descarga la versión 1: el archivo se guarda como `LE2070000000220261000080400021112_v1.zip` y su huella sigue siendo la original.

**Compras: resumen cambiado**

13. Reabre el periodo. Abre la misma pantalla de compras en dos ventanas del navegador. En la ventana A abre el panel «Generar archivo». En la ventana B edita cualquier monto y guárdalo. Vuelve a A y pulsa «Generar»: debe salir «El periodo cambió desde que viste el previo. Se recargó el previo: revísalo y vuelve a generar.».

**Ventas: excluir para poder generar**

14. Ve a las ventas del mismo periodo y abre «Generar archivo».
15. En «Errores» debe estar F002-2 con «Falta el tipo de cambio de un comprobante en USD» y, arriba de la lista, «Corrige los montos en la grilla (menú «Más») o excluye la venta con un motivo. Una venta en USD se corrige escribiendo los montos en soles y necesita tipo de cambio; si está «Por confirmar», confírmala primero.» (esta no tiene tipo de cambio: no se corrige). En «Avisos», «Falta B001-291» y «Faltan B003-402 a B003-404».
16. Pulsa «Excluir» en F002-2, escribe un motivo (por ejemplo «Sin tipo de cambio: se corrige en facturación») y «Confirmar».
17. El previo queda listo para generarse, con F002-2 en «Ventas excluidas» y 1 en «Excluidas». Pulsa «Generar»: nace la «Versión 1» del RVIE, con `LE2070000000220261000140400021112.zip`.

**Sin permiso**

18. Entra con un usuario de rol Asistente asignado al cliente. Abre «Generar archivo»: ves el previo y las versiones, puedes descargar, y en lugar del botón dice «No tienes permiso para generar el archivo.».

## Problemas frecuentes

| Síntoma | Causa | Solución |
|---|---|---|
| La descarga de una versión (o «Descargar XML» en la lupa) falla con un error, aunque la versión aparece en la lista | Tu `.env` tiene `STORAGE=mock`: el worker guardó el archivo en su memoria y el backend no lo encuentra (`archivo_alterado`). | Configura `STORAGE=local` con una ruta completa ([módulo 01](01-preparar-entorno.md)). Lo generado antes del cambio no se recupera: reabre y genera de nuevo. |
| No veo el botón «Generar», solo «No tienes permiso para generar el archivo.» | Tu rol no tiene `sire.aprobar_generar` (Asistente o Lectura). | Pide a un Contador, Administrador o Dueño que genere. |
| «Generar» está gris aunque no hay errores. | El periodo ya está `generado`, el cliente está archivado, o el previo se está recargando. | Lee el veredicto bajo el formato. Si es `generado`, reabre. |
| Se queda en «En cola». | El worker no está corriendo o hay otros trabajos antes. | Pulsa «Ver trabajos» y revisa el worker ([módulo 06](06-credenciales-y-trabajos.md)). |
| Generé otra vez y no salió una versión nueva. | No había cambios: ni en el TXT ni en la cantidad de modificadas, excluidas o agregadas. | Es lo esperado. La versión vigente es la última de la lista. |
| Salió una versión nueva con las mismas líneas que la anterior. | El TXT es idéntico, pero cambió la cantidad de modificadas, excluidas o agregadas. | Es lo esperado. Usa la última versión: sus cantidades son las de ahora. |
| No puedo editar compras después de generar. | El periodo está `generado`. | «Reabrir». |
| El previo dice «Falta la fecha de vencimiento o de pago», «Falta el nombre del cliente» u otro dato para SUNAT. | La propuesta no trajo el dato o el periodo se descargó antes del formato oficial. | Vuelve a descargar la propuesta o complétalo con «Editar datos para SUNAT» (módulos [07](07-ventas.md) y [08](08-compras.md)). |
| Un dato que borré con «Editar datos para SUNAT» volvió. | Al volver a descargar, ContApp completa los datos vacíos con lo que trae SUNAT. | Vuelve a borrarlo después de la descarga, o corrígelo en origen. |
| El archivo tiene 0 bytes. | El periodo no tenía operaciones: se avisó con «Sin operaciones». | Es lo esperado. El nombre del archivo lleva `0` en el indicador de operaciones. |
| Quiero enviar el archivo a SUNAT desde ContApp y no veo «Enviar a SUNAT». | Falta el permiso `sire.enviar`, o el envío está apagado en el servidor o en tu estudio, o la versión es provisional. | Mira [módulo 20](20-enviar-a-sunat.md), «Cómo se enciende el envío». Mientras tanto, descarga el ZIP y preséntalo tú. |
| No puedo reabrir ni generar, y dice que hay un envío en curso. | Hay un envío a SUNAT que aún no terminó. | Espera a que termine, o verifícalo si quedó incierto ([módulo 20](20-enviar-a-sunat.md)). |
| En producción dice que el formato no es el oficial. | Solo ocurre con una configuración errónea del servidor. | Avisa al administrador del sistema. |
| No encuentro cómo corregir una venta con error. | La corrección está en la grilla, no en este panel. Una venta en dólares sin tipo de cambio no se corrige aquí. | En la fila: «Más» → «Corregir montos» ([módulo 07](07-ventas.md)). Si no tiene tipo de cambio, exclúyela con motivo. |

## Comprueba lo aprendido

1. El previo muestra un aviso `R-ISC` y ningún error. ¿Puedes generar?
2. Generaste la versión 1, reabriste y volviste a generar sin tocar nada. ¿Cuántas versiones ves y en qué estado queda el periodo?
3. Pulsas «Generar» y sale «El periodo cambió desde que viste el previo.». ¿Qué pasó y qué haces?
4. Una venta en USD sin tipo de cambio bloquea el RVIE. ¿Cuáles son tus dos caminos?
5. Un auditor te pide «el archivo que generaste en octubre, la primera versión». ¿Cómo se lo das y cómo puede comprobar que es el mismo?
6. Una factura de ventas tiene el error «Falta el nombre del cliente». ¿Qué haces, y qué haces si la propuesta es de antes del formato oficial?
7. Un cliente no tuvo ventas en el mes. ¿Puedes generar el RVIE? ¿Cómo se ve el nombre del archivo?
8. Una nota de crédito de compras sale con «Falta el documento que modifica la nota». ¿Qué datos debes completar?

<details>
<summary>Soluciones</summary>

1. Sí. Los avisos (`R-ISC`, `R-NEW`, `R-GP`, saltos de correlatividad, notas de una venta excluida, descuento sin IGV, razón social recortada) no bloquean. Solo los errores bloquean.
2. Una sola versión: no se crea una nueva si no cambió nada. El periodo vuelve a `generado`.
3. Alguien cambió una fila (o excluyó o restauró una venta) después de que abriste el previo. ContApp no genera algo distinto de lo que viste: revisa el previo recargado y vuelve a pulsar «Generar».
4. Corregirla en el sistema de facturación (ContApp no corrige una venta en dólares sin tipo de cambio, y ponerla en 0.00 no quita ese error). Para generar ahora, exclúyela con un motivo («Excluir» en su error o en la grilla). Ojo: así el IGV del archivo baja. Se puede restaurar después.
5. Abres «Generar archivo» del periodo, en «Versiones generadas» pulsas «Descargar» en la «Versión 1» (se guarda con `_v1` si ya hay otras) y le das también el «SHA-256 del ZIP» que muestra la lista. El auditor calcula el SHA-256 del ZIP y debe coincidir.
6. En ventas, abre «Datos SUNAT» en la fila de la factura y escribe el «Nombre o razón social del cliente». Si el periodo se descargó antes del formato oficial, también puedes volver a descargar la propuesta: ContApp completa los datos vacíos con lo que trae SUNAT.
7. Sí. Con 0 filas, ContApp genera un TXT vacío y avisa «Sin operaciones: se enviará un archivo vacío». El nombre es `LE{RUC}{AAAAMM}00140400021012.zip`: lleva `0` en el indicador de operaciones.
8. La fecha, el tipo, la serie y el número del documento modificado (en «Editar datos para SUNAT», sección «Documento que modifica»); y, si lo modificado es una DAM o DSI, también el código de la dependencia aduanera.

</details>

## Para saber más

- Curso técnico: [10 · Prevalidación y archivo SIRE: del periodo corregido al ZIP](../curso/10-prevalidacion-y-archivo-sire.md)
- Specs: [`docs/specs/043-formatos-importacion-sire/spec.md`](../specs/043-formatos-importacion-sire/spec.md) · [`docs/specs/060-exportaciones-ivap-descuentos/spec.md`](../specs/060-exportaciones-ivap-descuentos/spec.md) · [`docs/specs/012-prevalidacion-archivos/spec.md`](../specs/012-prevalidacion-archivos/spec.md) · [`docs/specs/012b-generar-archivo/spec.md`](../specs/012b-generar-archivo/spec.md) · [`docs/specs/020-deuda-r1/spec.md`](../specs/020-deuda-r1/spec.md) (T6 y T7: panel a 1440 px, horas de Lima, versiones con autor, SHA-256 y `_vN`)
- Envío a SUNAT: [20 · Enviar a SUNAT y seguir el ticket](20-enviar-a-sunat.md) · [`docs/specs/032-envio-sire-ticket/spec.md`](../specs/032-envio-sire-ticket/spec.md).
- Requisitos: RF-071, RF-088, RF-100 a RF-103, RF-179 · HU-25, HU-26.
