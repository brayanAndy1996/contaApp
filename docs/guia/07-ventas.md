# 07 · Ventas (RVIE)

> Anterior: [06 · Credenciales y trabajos](06-credenciales-y-trabajos.md) · Siguiente: [08 · Compras (RCE)](08-compras.md) · Índice: [00-indice.md](00-indice.md)

Al terminar este módulo vas a poder traer las ventas de un periodo (descargándolas o importándolas desde un archivo), también las de exportación, IVAP y descuentos, revisar su resumen en soles, encontrar las boletas o facturas que faltan en la numeración y decidir qué hacer con cada salto. También vas a saber marcar el periodo como revisado, corregir los montos de una venta (o ponerla en 0.00 si está anulada), apartar del archivo una venta del SIRE con un motivo (y volver a incluirla después), sacar el periodo a Excel, abrir la lupa de una venta para ver su XML y cruzar el periodo con lo que tu cliente emitió en SOL para encontrar los comprobantes que el SIRE no trajo.

## Para qué sirve

El Registro de Ventas e Ingresos Electrónico (RVIE) lo arma SUNAT con lo que tu cliente emitió. Antes de aceptarlo o reemplazarlo, el contador revisa tres cosas: que estén todos los comprobantes, que los importes cuadren y que el total del mes tenga sentido. Esa revisión, hecha a mano en Excel, es lenta y es fácil que se escape una boleta.

La pantalla **Ventas** hace esa revisión por ti, una vez por periodo, normalmente en la primera semana del mes siguiente:

- **Descarga la propuesta** del periodo (o la importa desde un archivo) y la guarda tal como llegó.
- **Acepta exportaciones, IVAP y descuentos**, cada monto en su columna ([ver](#exportación-ivap-y-descuentos)).
- **Resume** las ventas por tipo de comprobante, todo en soles: las notas de crédito restan. Las ventas en dólares que agregaste a mano y aún no confirmaste se convierten con su tipo de cambio; las del SIRE con tipo de cambio ya vienen en soles.
- **Revisa la correlatividad**: si tienes la B001-290 y la B001-292, te avisa «Falta B001-291». Puedes justificar el salto con un comentario (por ejemplo, «boleta anulada») o agregar la venta que falta.
- **Controla el estado del periodo** (abierto, revisado, generado), igual que en compras.
- **Abre la lupa** de cada venta: la cabecera del comprobante, su XML (si lo subes) y la comparación con lo que dice el SIRE ([módulo 09](09-lupa-y-xml.md)).
- **Cruza con SOL** (tarjeta «Cruce con SOL»): lista los comprobantes que tu cliente emitió y que el SIRE no trajo, para que los agregues con un botón. Anota aparte los que están anulados.
- **Corrige** los montos de una venta y guarda lo que llegó del SIRE. En una venta en dólares escribes los montos en soles. Puedes volver al original y ver el historial.
- **Pone en 0.00** una venta anulada o de baja, que sigue en el archivo.
- **Excluye** una venta del SIRE del archivo, con un motivo, si necesitas generar. Ojo: excluir una venta válida declara menos IGV.
- **Exporta a Excel** el periodo entero, con las ventas que van en el archivo y las excluidas en otra hoja.

Piensa en ella como la hoja de control de correlativos que muchos estudios llevan aparte, pero alimentada sola desde el SIRE.

> Recuerda: ContApp todavía no se conecta con SUNAT. La «descarga» devuelve datos de prueba (ver [Índice](00-indice.md)). Lo mismo pasa con el cruce: la lista de **emitidos en SOL** la entrega hoy una simulación (`SOL_PORTAL=mock`), no el portal real. Verás comprobantes de prueba, no los de tu cliente.

## Quién puede usarlo

Los permisos salen de `packages/shared/src/acceso/roles.ts`. Dueño y Administrador ven todos los clientes; los demás roles, solo los clientes que tienen asignados.

| Rol | Permisos que usa esta pantalla | Qué puede hacer en Ventas |
|---|---|---|
| Dueño, Administrador | todos | Todo, en todos los clientes: descargar, importar, exportar a Excel, cruzar con SOL, abrir la lupa, subir XML, justificar, agregar, quitar, corregir montos, poner en 0.00, volver al original, excluir, restaurar, marcar revisado, reabrir, modificar un periodo revisado y generar. |
| Contador | `clientes.ver`, `sire.descargar`, `sire.clasificar`, `sire.aprobar_generar` | Lo mismo que el Dueño, pero solo en sus clientes asignados. |
| Asistente | `clientes.ver`, `sire.descargar`, `sire.clasificar` | Descargar, importar, exportar a Excel, cruzar con SOL, subir XML, justificar, revertir, agregar, quitar, corregir montos, poner en 0.00, volver al original, excluir, restaurar y marcar revisado. Las que cambian ventas, mientras el periodo esté **abierto**. No puede reabrir ni tocar un periodo revisado. |
| Lectura | `clientes.ver` | Solo mirar: grilla, lupa de cada venta, historial de cada venta, resumen, correlatividad, el último cruce con SOL, diferencias, el Excel y el panel «Generar archivo» (sin generar). No ve botones de escritura: ni «Cruzar con SOL», ni «Agregar», ni «Subir XML». En el menú «Más» solo ve «Historial». |

| Permiso | Para qué |
|---|---|
| `clientes.ver` | Abrir la pantalla, abrir la lupa de una venta, descargar su XML, ver su «Historial», ver el último cruce con SOL y bajar el Excel. |
| `sire.descargar` | Botón «Descargar», enlace «Importar propuesta» y botón «Cruzar con SOL». |
| `sire.clasificar` | «Justificar», «Revertir», «Agregar venta», «Agregar venta manual», «Agregar» (desde el cruce con SOL), «Subir XML» (en la lupa), «Quitar», «Corregir montos», «Poner en 0.00», «Volver al original», «Excluir», «Restaurar», «Datos SUNAT» (editar los datos para SUNAT) y «Marcar como revisado». |
| `sire.aprobar_generar` | «Reabrir», escribir en un periodo revisado y «Generar» (módulo 10). |

Si un botón no aparece, casi siempre es por el rol. Ocultarlo es solo comodidad: el servidor vuelve a comprobar el permiso en cada acción.

Para **cruzar con SOL** necesitas `sire.descargar`; para **agregar** lo que el cruce encuentre, `sire.clasificar`. Un Asistente tiene los dos. La lupa y el cruce funcionan **en cualquier estado del periodo**, pero «Agregar» sigue las reglas de siempre: con el periodo revisado o generado, el servidor lo rechaza.

## Antes de empezar

- Haber levantado el entorno ([01](01-preparar-entorno.md)) y entrar con un usuario ([02](02-entrar-a-contapp.md)).
- Tener creado el cliente de prueba RUC `20700000002` ([05](05-clientes.md)).
- Haber guardado su credencial SIRE con una clave inventada ([06](06-credenciales-y-trabajos.md)). Sin credencial, «Descargar» responde «Primero guarda la credencial.».
- Para **cruzar con SOL**, tener guardada la clave SOL del cliente (módulo 06). Con la clave de prueba `CLAVEPRUEBA1` basta. Para descargar solo hace falta la credencial SIRE.
- Saber el periodo a revisar, en formato `AAAAMM`. Para probar: `202610`.

Cómo llegar: «Clientes» → el cliente → enlace «Ventas» del encabezado de su ficha (junto a «Compras» y «Reglas aprendidas»). Desde «Compras», el enlace «Ventas» del encabezado te lleva con el mismo periodo ya escrito. También puedes escribir la dirección `/clientes/<id del cliente>/ventas?periodo=202610`. Al revés, el botón «Compras» del encabezado de Ventas te devuelve a las compras.

## Paso a paso

### Descargar la propuesta del periodo

1. En la pantalla **Ventas**, escribe el periodo en «Periodo (AAAAMM)», por ejemplo `202610`. Si escribes algo inválido verás «Ingresa un periodo válido (AAAAMM).».
2. En la sección «Descarga», haz clic en «Descargar».
3. La descarga es un **trabajo en cola**: verás «En cola · posición N» o «En cola» y luego «Descargando la propuesta…». Mientras tanto el botón queda deshabilitado. El enlace «Ver en el panel de trabajos» te lleva a `/trabajos` (módulo 06).
4. No hace falta recargar: al terminar, la pantalla vuelve a pedir la grilla, el resumen y la correlatividad.

**Resultado esperado:** debajo del botón aparece el conteo de la descarga, por ejemplo «11 nuevos, 0 difieren», y «Última descarga: <fecha>». Si nunca descargaste el periodo, antes verías «Aún no hay descargas de este periodo.».

Si el trabajo falla verás «La descarga falló: <motivo>» (por ejemplo «SUNAT no responde» o «Credencial inválida») y un botón «Reintentar».

Si la propuesta trae comprobantes agrupados por rango, no se guarda nada y el motivo es «La propuesta trae comprobantes agrupados por rango (columna «Nro Final (Rango)»), que ContApp aún no maneja. No se guardó nada.». Reintentar no cambia el resultado.

### Volver a descargar (descarga complementaria)

Volver a descargar un periodo **no borra ni pisa nada**. ContApp compara lo que trae SUNAT con lo que ya tienes, comprobante por comprobante (tipo, serie y número):

| Lo que llega | Qué hace ContApp |
|---|---|
| Un comprobante que no tenías | Lo agrega. Cuenta en «nuevos». |
| Uno idéntico al que ya tienes | No hace nada. Solo lo cuenta. |
| Uno que ya tienes pero con otro valor (otro total, otra fecha…) | **No lo cambia.** Lo cuenta en «difieren» y lo lista en «Diferencias de la última descarga». |

Lo que tú trabajaste (ventas agregadas a mano, montos corregidos, justificaciones, exclusiones) se queda como estaba.

Si **corregiste** una venta, la descarga la compara con lo que llegó la primera vez, no con tu corrección. Si SUNAT trae lo mismo de antes, no la cuenta como distinta. Tu corrección no se pisa.

Si SUNAT cambia la venta y tú ya habías puesto esos mismos montos, la diferencia igual vuelve a salir en cada descarga, porque se compara con lo que llegó la primera vez. Es solo un aviso: tus montos no cambian.

1. Haz clic otra vez en «Descargar».
2. Revisa el conteo («N nuevos, M difieren»).
3. Baja hasta «Diferencias de la última descarga». Cada fila muestra el «Comprobante», el «Origen guardado» («SIRE» o «Manual») y el «Valor del SIRE» de cada campo que difiere (por ejemplo «Total: 120.00»).

**Resultado esperado:** si nada cambió, «0 nuevos, 0 difieren» y «La última descarga no trajo diferencias.».

### Importar la propuesta desde un archivo (TXT o ZIP del SIRE)

Sirve cuando tienes la propuesta en un archivo en vez de descargarla con «Descargar». El archivo es el que baja el contador del portal SIRE: la propuesta de ventas del RUC y del periodo que vas a revisar. Súbelo **tal como lo entrega el portal**, el TXT o el ZIP que lo contiene, sin abrirlo ni volver a guardarlo desde Excel o el Bloc de notas. Se hace en **dos fases**: primero ves una vista previa sin guardar nada y luego confirmas.

1. Haz clic en «Importar propuesta» (junto al periodo). Se abre «Importar propuesta de ventas».
2. Revisa el periodo y elige el archivo en «Archivo (.xlsx, .csv o .txt)». También acepta el `.zip` del portal.
3. Haz clic en «Revisar archivo». Verás:
   - «Filas válidas: N», «Filas con error: N» y, si hay, «Filas con advertencia: N».
   - Una tabla «Fila | Estado | Motivos», con el número de fila del archivo (la cabecera es la fila 1) y el estado «Válida», «Válida con advertencia» o «Con error».
4. Si hay filas con error, corrige el archivo y vuelve a elegirlo. La importación es **todo o nada**: «Corrige las filas con error: si alguna falla no se guarda nada.».
5. Si solo hay advertencias, puedes seguir: «Las filas con advertencia se pueden confirmar: se guardan tal cual.».
6. Haz clic en «Confirmar importación». Para descartar, «Cancelar».

**Resultado esperado:** «N nuevos, M difieren» y el enlace «Ver ventas del periodo». La importación usa la misma regla complementaria que la descarga, y la propuesta queda registrada como importada, no como descargada. La auditoría registra que importaste, sin montos ni contenido del archivo.

**Qué acepta y qué rechaza.** Es el mismo lector que usa la descarga, así que ve lo mismo:

- **Las columnas se leen por nombre.** Si el archivo trae las mismas columnas en otro orden, se acepta igual; si le falta una, se rechaza entero con «Al archivo le faltan columnas del archivo del SIRE. Descárgalo de nuevo del portal sin modificarlo.».
- **Solo del cliente y del periodo elegidos.** Si **una sola** fila trae otro RUC u otro periodo, se rechaza todo el archivo con «El archivo no corresponde a este cliente o a este periodo. Descarga del portal SIRE el archivo del RUC y del periodo elegidos.». No se guarda nada, aunque las demás filas estén bien.
- **Exportación, IVAP y descuentos.** Se importan, cada monto en su columna ([ver](#exportación-ivap-y-descuentos)). Es lo mismo que pasa en la descarga.
- **Montos en dólares.** Una fila en USD con tipo de cambio se guarda con sus montos en soles: ContApp no los convierte. La vista previa lo avisa: «Los montos del archivo se toman en soles, también en las ventas en dólares (así los entrega el SIRE). Si tu archivo las trae en dólares, no lo importes.»
- **Comprobantes agrupados por rango.** Si alguna fila trae en «Nro Final (Rango)» algo distinto de vacío o 0, se rechaza **todo** el archivo con «La propuesta trae comprobantes agrupados por rango (columna «Nro Final (Rango)»), que ContApp aún no maneja. No se guardó nada.».
- **Filas ilegibles.** Un monto, una fecha o una moneda que no se pueden leer, también en las columnas de exportación, IVAP, descuentos, FOB y gratuitas, dan «El archivo tiene filas que no se pueden leer. No se importó nada.».
- **Codificación.** El TXT debe estar en UTF-8, como lo baja el portal. Si lo guardaste de nuevo en otra codificación (por ejemplo «Unicode» del Bloc de notas), ves «El archivo no es válido. Usa el TXT o el ZIP tal como lo descargaste del portal SIRE (en desarrollo también sirve el .xlsx o .csv del formato de ContApp).».
- **Topes.** El archivo pesa como máximo **8 MB**; un ZIP no puede expandirse a más de **16 MiB** y debe traer un solo TXT; y la propuesta admite hasta **20.000 filas**. Si te pasas: «El archivo supera el tamaño permitido.» o «La propuesta supera las 20.000 filas permitidas.». Un ZIP dañado o fuera de esos topes da «El archivo no es válido…».
- **Estado del periodo.** Con el periodo generado, o revisado sin `sire.aprobar_generar`, el botón queda deshabilitado con el motivo; el servidor lo vuelve a comprobar.

**El formato provisional (solo en desarrollo).** Antes de este soporte, «Importar propuesta» solo entendía un CSV o Excel con nombres de columna inventados por ContApp. Ese formato sigue funcionando **solo en desarrollo y pruebas**, porque SUNAT no lo define y no se importan datos tributarios con un diseño inventado. En cualquier otro entorno, ese archivo recibe «Este formato solo existe para pruebas. Importa el archivo que descargaste del portal SIRE.». El archivo real del portal se acepta en todos los entornos.

La primera fila del formato provisional lleva estos nombres de columna (no importan mayúsculas ni tildes): `tipo`, `serie`, `numero`, `tipoDocContraparte`, `docContraparte`, `fechaEmision`, `moneda`, `tipoCambio`, `baseGravada`, `igv`, `exonerada`, `inafecta`, `isc`, `icbper`, `otros`, `total`. Solo `tipoDocContraparte` y `tipoCambio` pueden quedar vacías. Además puede llevar `exportacion`, `descuentoBase`, `descuentoIgv`, `baseIvap` e `ivap`: si faltan o quedan vacías, valen 0.00. La fecha va como `AAAA-MM-DD`, la moneda `PEN` o `USD`, el documento `-` para el consumidor final, y los montos con punto decimal. En CSV o TXT separa con coma o punto y coma.

### Leer la grilla y buscar

1. Baja a «Ventas del periodo». Las ventas salen ordenadas por tipo, serie y número.
2. Para buscar, usa «Buscar» (serie-número o documento del cliente), «Tipo» (por ejemplo `03`), «Serie», «Monto mínimo» y «Monto máximo» (comparan el total que ves en la grilla, sin convertir: si corregiste la venta, el corregido). Haz clic en «Filtrar».
3. Abajo eliges «Filas por página» (10, 25, 50 o «todas») y te mueves con «Anterior» y «Siguiente». Verás «Página 1 · N comprobantes».

**Resultado esperado:** solo las filas que cumplen el filtro. Con más de 5.000 filas, «todas» muestra las primeras 5.000 y un aviso para usar la paginación.

### Exportación, IVAP y descuentos

No todas las ventas son solo base e IGV. ContApp trae estas columnas del SIRE, cada monto en la suya:

| Columna del SIRE | En ContApp | ¿Suma al total? | Campo del archivo RVIE |
|---|---|---|---|
| «Valor Facturado Exportación» | «Exportación» | Sí | 14 |
| «Dscto BI» | «Dscto. base» | Sí, en negativo | 16 |
| «Dscto IGV / IPM» | «Dscto. IGV» | Sí, en negativo | 18 |
| «BI Grav IVAP» | «Base IVAP» | Sí | 22 |
| «IVAP» | «IVAP» | Sí | 23 |
| «Valor FOB Embarcado» | «Valor FOB embarcado», solo en la lupa y el Excel | No | No va |
| «Valor OP Gratuitas» | «Operaciones gratuitas», solo en la lupa y el Excel | No | No va |

En las cinco que suman, una celda vacía vale 0.00. En FOB y gratuitas, una celda vacía es «Sin dato»; esas dos no se corrigen ni se comparan al volver a descargar. Las ventas guardadas antes de esta mejora dicen «Sin dato» en las dos, y volver a descargar no lo completa.

**Reglas:**

- **El total cuadra exacto.** Total = base gravada + dscto. base + IGV + dscto. IGV + exportación + exonerada + inafecta + ISC + base IVAP + IVAP + ICBPER + otros.
- **Signos.** Los descuentos van en negativo en cualquier comprobante: un descuento en positivo impide generar el archivo. Una nota de crédito va toda en negativo.
- **IGV del descuento.** En una factura o boleta, el descuento de IGV se revisa contra su descuento de base, aparte del IGV de la base. Con un descuento de base de -100.00, un descuento de IGV de -18.01 cuadra y uno de -18.02 bloquea. En una nota de crédito de un periodo anterior se revisa la suma ([abajo](#nota-de-crédito-de-un-periodo-anterior)).
- **Descuento de base sin descuento de IGV.** Sale el aviso «Hay descuento de base y no hay descuento de IGV. Revisa si corresponde.», al corregir y en el previo del archivo. No bloquea.
- **IVAP.** Si el IVAP no es el 4 % de su base (con 0.01 de margen), sale un aviso. No bloquea. La tasa está por confirmar con el contador.
- **Cliente en una exportación.** Si la venta tiene exportación mayor que 0, el documento y el nombre del cliente son opcionales.

**Dónde las ves.** En la grilla y en el resumen, las cinco columnas que suman salen **solo si el periodo las usa** (alguna venta, también una excluida, con un monto distinto de 0.00). El Excel las lleva siempre, con las dos informativas. Al agregar y al corregir están en el grupo «Exportación, IVAP y descuentos», plegado si todo está en 0.00.

**IGV y prorrata.** El IGV de ventas estimado y las ventas gravadas de la prorrata restan sus descuentos. El IVAP no se suma al IGV. **La prorrata aún no toma las exportaciones del SIRE**: si el cliente exportó, ingresa ese mes a mano ([módulo 15](15-prorrata-igv.md)).

**Si antes anotaste una exportación como «Inafecta»** en una venta agregada a mano, ContApp no la mueve sola: pásala a «Exportación» con «Corregir montos». Si el SIRE trae ese mismo comprobante, sale en «Diferencias de la última descarga»; no se duplica.

> **Ojo: falta comprobarlo con SUNAT.** Todavía no se vio una propuesta real con estas columnas. Se supone que las notas de periodos anteriores llegan en «Dscto» y en negativo, y que el total del SIRE suma el IVAP y no las operaciones gratuitas. Si el total no viniera así, la venta saldría «No cuadra» y bloquearía el archivo. Los campos 14, 16, 18, 22 y 23 sí se validaron en el PVSIRE, con datos inventados.

#### Nota de crédito de un periodo anterior

Es la nota que modifica un comprobante de un mes anterior (se mira la fecha del documento modificado). En el archivo, su base y su IGV van como descuento:

| Campo | Qué lleva |
|---|---|
| 16 (descuento de la base) | Base gravada + dscto. base |
| 18 (descuento del IGV) | IGV + dscto. IGV |
| 15 y 17 (base e IGV) | 0.00 |

La exportación y el IVAP van en los campos 14, 22 y 23, como siempre. Por eso da la misma línea que la nota llegue en las columnas de descuento o que la escribas a mano en base e IGV. Por ejemplo, con base -100.00 e IGV -18.00, o con esas cifras en los descuentos, el archivo lleva -100.00 en el campo 16, -18.00 en el 18 y 0.00 en el 15 y el 17. Al volver a descargar, tampoco se señala distinta si la base con su descuento suma lo mismo, y aparte el IGV con el suyo.

**El IGV de esta nota se revisa sobre la suma**, porque es lo que lleva el archivo: base gravada + dscto. base contra IGV + dscto. IGV, con 0.01 de margen. No importa en qué columna esté cada monto:

| Base gravada | IGV | Dscto. base | Dscto. IGV | Resultado |
|---|---|---|---|---|
| 0.00 | 0.00 | -100.00 | -18.00 | Cuadra |
| -100.00 | 0.00 | 0.00 | -18.00 | Cuadra: -100.00 contra -18.00 |
| -100.00 | -10.00 | -100.00 | -26.00 | Cuadra: -200.00 contra -36.00 |
| -100.00 | -18.01 | -100.00 | -18.01 | No cuadra: -200.00 contra -36.02. Bloquea, con un solo error |

En esta nota, el aviso de descuento sin IGV sale si hay dscto. base y el IGV más su descuento suman 0.00. Las notas del mismo periodo se revisan como una factura: la base con su IGV y el descuento con el suyo.

### Exportar el periodo a Excel

1. Junto al periodo, haz clic en «Exportar a Excel». El botón queda gris si el periodo no es válido. Mientras prepara el archivo dice «Exportando…».
2. Se baja el archivo `ventas-202610.xlsx`, con el periodo que elegiste.

**Resultado esperado:** un Excel con **todo el periodo**, sin importar los filtros, la página ni la búsqueda que tengas puestos. Tiene dos hojas:

- **Ventas**: las ventas que van en el archivo.
- **Excluidas**: las que excluiste, con su motivo en la última columna.

Las columnas salen en este orden: Fecha, Tipo, Serie, Número, Tipo doc. cliente, N.º doc. cliente, Nombre del cliente, Moneda del comprobante, Tipo de cambio, Base gravada, Dscto. base, IGV, Dscto. IGV, Exportación, Exonerada, Inafecta, ISC, Base IVAP, IVAP, ICBPER, Otros, Total, Valor FOB embarcado, Operaciones gratuitas, Moneda de los montos, Origen, Versión y Motivo de exclusión.

- En el consumidor final (documento `-`), las dos columnas del documento quedan vacías.
- «Valor FOB embarcado» y «Operaciones gratuitas» sin dato quedan vacías, no en 0.00.
- Los montos son los de ahora (los corregidos, si los cambiaste) y no se convierten en el Excel.
- «Moneda de los montos» dice «Soles»; «Por confirmar», si es una agregada en dólares que aún no confirmaste (sus montos están en dólares); o «Dólares (sin tipo de cambio)», si es una venta en dólares sin tipo de cambio (sus montos están en dólares y no se suman).
- «Origen» dice «SIRE» o «Manual».
- «Versión» es 1 si nunca cambiaste sus montos. Cada corrección, «Poner en 0.00» o «Volver al original» le suma 1. Por eso una venta puede estar en la versión 3 y volver a sus montos originales.
- Un texto que empieza con `=` se ve como texto, no como fórmula.

Si el Excel no se puede bajar, aparece «No se pudo exportar el Excel.». Bajarlo no cambia nada del periodo. Lo puede bajar también quien solo tiene permiso de lectura, y en cualquier estado del periodo.

### Revisar la correlatividad y justificar un salto

1. Mira la sección «Correlatividad». Arriba dice «Saltos por revisar: N».
2. Cada serie sale en su propio recuadro, «Tipo 03 · serie B001». Verás «Numeración completa», o los faltantes: «Falta B001-291» (uno) o «Faltan B003-402 a B003-404» (un rango).
3. Para justificar, haz clic en «Justificar» junto al faltante.
4. Escribe el «Comentario» (de 1 a 500 caracteres), por ejemplo «Boleta anulada en el sistema de facturación», y haz clic en «Guardar».

**Resultado esperado:** el faltante muestra «Justificado» con tu comentario, deja de contar en «Saltos por revisar» y aparece el botón «Revertir».

Una venta que excluiste cuenta como presente: no es un salto. Su serie dice «Numeración completa · 1 excluida: F001-11».

### Revertir una justificación

1. Junto al salto justificado, haz clic en «Revertir».
2. Lee la confirmación («¿Revertir la justificación del salto B001-291? Quedará registro de quién la revirtió y cuándo.») y haz clic en «Confirmar».

**Resultado esperado:** «Justificación revertida.» y el salto vuelve a contar como pendiente. La justificación no se borra: queda el registro de quién la revirtió.

### Agregar la venta que falta

1. Junto al faltante, haz clic en «Agregar venta». El formulario ya trae el tipo, la serie y el primer número del salto. Para una venta sin salto, usa «Agregar venta manual» (arriba, junto al periodo).
2. Completa «Fecha de emisión», «Moneda» (si eliges USD aparece «Tipo de cambio»), «Tipo de documento» y «Documento» (deja `-` para consumidor final) y los montos. La exportación, el IVAP y los descuentos están en el grupo «Exportación, IVAP y descuentos», plegado. En el celular, los montos de una nota de crédito y los dos descuentos abren un teclado con el signo «-».
3. El «Total» debe ser **exactamente** la suma de los doce montos: base gravada, dscto. base, IGV, dscto. IGV, exportación, exonerada, inafecta, ISC, base IVAP, IVAP, ICBPER y otros. ContApp no lo calcula por ti en este formulario.
4. Haz clic en «Agregar».

**Venta en dólares.** Escribe los montos en dólares, tal como figuran en el comprobante, y pon el tipo de cambio: es obligatorio. Antes de guardar, la pantalla muestra «Se guardará en soles» con cada monto convertido y el total. Revisa estos montos: si no coinciden, corrige el tipo de cambio o los montos en dólares. Mientras se calcula, «Agregar» no guarda. Por ejemplo, US$ 100.00 de base y 18.00 de IGV con tipo de cambio 3.750 se guardan como 375.00 y 67.50, con total 442.50.

**Resultado esperado:** «Venta agregada.»; la venta aparece en la grilla con la marca «Manual», el resumen la suma y el salto desaparece. La propuesta original del SIRE no cambia.

### Quitar una venta agregada a mano

1. En la grilla, en la fila con la marca «Manual», haz clic en «Quitar».
2. Confirma: «¿Quitar la venta B001-291 agregada a mano? Esta acción no se puede deshacer.».

**Resultado esperado:** «Venta quitada.». Solo se quitan las ventas agregadas a mano: las que vinieron del SIRE no tienen ese botón.

Si habías corregido esa venta, al quitarla se borra también su **historial de versiones**. En «Auditoría» queda que se cambiaron sus montos, sin cifras.

### Marcar el periodo como revisado y reabrirlo

1. En «Estado del periodo» verás la insignia «Abierto», «Revisado» o «Generado» y, si se marcó, «Marcado el <fecha> por <usuario>».
2. Con el periodo abierto, haz clic en «Marcar como revisado» y confirma («¿Marcar el periodo como revisado? Solo quien puede aprobar y generar podrá modificarlo después.»).
3. Para volver atrás, quien tiene `sire.aprobar_generar` hace clic en «Reabrir» y confirma («¿Reabrir el periodo revisado? Volverá a quedar abierto para modificarlo.»). Si estaba generado, el aviso agrega «Habrá que generar el archivo de nuevo.».

**Resultado esperado:** «Periodo marcado como revisado.» o «Periodo reabierto.» y la insignia cambia.

### Completar los datos para SUNAT de una venta

El archivo oficial del RVIE pide datos que no son montos: el **nombre del cliente**, la **fecha de vencimiento** (comprobantes tipo 14) y, en las notas de crédito y débito, el **documento que modifica**. ContApp los guarda al descargar o importar la propuesta, cuando SUNAT los trae, y también los puedes escribir tú.

1. En la grilla, en la fila de la venta, haz clic en «Datos SUNAT».
2. Se abre «Datos para SUNAT de B001-290» (con la serie y el número de la venta). Dice: «Los pide el formato oficial de importación del SIRE según el tipo de comprobante. Si faltan, el previo del archivo lo advierte.»
3. Completa lo que el tipo pida:
   - «Nombre o razón social del cliente» (hasta 200 caracteres). En facturas y en boletas de S/ 700.00 o más, salvo en exportaciones, lleva un `*`. La ayuda dice «Obligatorio en facturas y en boletas de S/ 700.00 o más, salvo en exportaciones.».
   - «Fecha de vencimiento o pago», solo en comprobantes tipo 14.
   - «Documento que modifica»: «Fecha del documento modificado», «Tipo del documento modificado», «Serie del documento modificado» y «Número del documento modificado», solo en notas de crédito y débito (07, 08, 87, 88). Se piden los cuatro o ninguno: «Completa fecha, tipo, serie y número del documento modificado, o déjalos todos vacíos.»
4. Haz clic en «Guardar». Si no cambiaste nada: «No hay cambios que guardar.»

**Resultado esperado:** «Datos para SUNAT guardados.»; la fila se actualiza y el panel «Generar archivo» vuelve a revisar el periodo. Vaciar un dato lo borra de la venta («Vaciar un dato lo borra de la venta.»). Si el tipo no pide ningún dato, el diálogo lo dice: «Este tipo de comprobante no pide datos adicionales para SUNAT.»

![Diálogo «Datos para SUNAT de F001-10» con el nombre o razón social del cliente, obligatorio en facturas](web/img/datos-sunat.png)

Reglas del nombre: no puede quedar solo en espacios ni llevar «|», «/» o «\», y se limita a letras, números y signos comunes. Si no cumple, lo ves junto al campo: «El nombre del cliente no es válido: no puede quedar solo en espacios ni llevar «|», «/» o «\», y se limita a letras, números y signos comunes (hasta 200 caracteres).»

Quién puede: quien tiene `sire.clasificar` (Dueño, Administrador, Contador y Asistente). Sigue el estado del periodo: con el periodo **generado**, el botón está deshabilitado («El periodo ya está generado: reábrelo para modificar las ventas.»); con el periodo **revisado**, solo lo cambia quien tiene `sire.aprobar_generar`. El rol Lectura no ve el botón. Aquí no se cambian los **montos**: para eso está «Más» → «Corregir montos» (abajo). Cada cambio queda en la auditoría del periodo.

Cuando descargas o importas de nuevo, ContApp **completa solo los datos que estaban vacíos** con lo que trae SUNAT: no pisa lo que ya tenías ni toca los montos. Si el mismo comprobante aparece varias veces con valores distintos para un dato, ese dato no se completa y lo pide el previo. Un dato que borraste a propósito puede volver en la siguiente descarga si SUNAT lo trae.

Al agregar una venta a mano (formulario «Agregar venta»), también ves la sección «Datos para SUNAT» con los mismos campos.

<!-- VERIFICAR: que «Cada cambio queda en la auditoría del periodo» se vea como un evento en el módulo 11 (nombre exacto del evento). -->

### Corregir los montos de una venta

Úsalo cuando un monto de la venta está mal. Sirve para las ventas del SIRE y las agregadas a mano, también en dólares si tienen tipo de cambio y sus montos ya están confirmados (ver [Corregir una venta en dólares](#corregir-una-venta-en-dólares)). Lo que trajo SUNAT se guarda aparte y no cambia.

1. En la grilla, en la fila de la venta, pulsa «Más» y luego «Corregir montos».
2. Se abre «Corregir montos F001-11» (con la serie y el número de la venta). Tiene 7 campos a la vista: «Base gravada», «IGV», «Exonerada», «Inafecta», «ISC», «ICBPER» y «Otros». Los otros 5, «Exportación», «Dscto. base», «Dscto. IGV», «Base IVAP» e «IVAP», están en el grupo «Exportación, IVAP y descuentos», plegado si todos están en 0.00. El total no se escribe: es la suma de los 12.
3. Escribe los montos correctos, con punto y hasta 2 decimales, sin separador de miles. Si un monto está mal escrito sale «Escribe cada monto con punto y hasta 2 decimales, por ejemplo 1234.50.».
4. Espera un momento («Calculando cómo quedará…»). Verás «Total actual» y «Total nuevo», y los avisos que correspondan (tabla de abajo).
5. Pulsa «Guardar». El botón se activa cuando cambiaste algo y el cálculo ya está listo. «Cancelar» o la tecla Esc cierran sin guardar. Un clic fuera del cuadro no lo cierra.

**Resultado esperado:** «Venta corregida.». La fila muestra los montos nuevos y la insignia «Corregida».

![Diálogo «Corregir montos F001-11» con base 320.00, IGV 57.70, el total actual y el nuevo, y el aviso de que el IGV no cuadra](web/img/ventas-corregir.png)

*El total y el cuadre se calculan mientras escribes. Aquí el IGV no corresponde a ninguna tasa: «Guardar» sigue activo, pero con esos montos no podrías generar el archivo.*

**Antes de guardar, lee los avisos.** Ninguno te impide guardar.

| Lo que ves | Qué significa |
|---|---|
| «57.70 no es 18 % ni 10.5 % de 320.00» (con tus cifras) | El IGV no corresponde a ninguna tasa. Si guardas, la venta queda con la insignia «IGV no cuadra» y no podrás generar el archivo hasta arreglarlo. |
| Otros textos en rojo, por ejemplo que falta el nombre del cliente o que un descuento quedó en positivo | Igual: puedes guardar, pero esa venta no dejará generar el archivo. |
| «El IVAP no es el 4 % de su base. Revisa los dos montos.» | La base IVAP y el IVAP no guardan el 4 % (margen de 0.01), por ejemplo porque llenaste uno y dejaste el otro en 0.00. |
| «Hay descuento de base y no hay descuento de IGV. Revisa si corresponde.» | Llenaste «Dscto. base» y «Dscto. IGV» quedó en 0.00. Si el descuento no lleva IGV, puedes guardar así. |
| «Una nota de crédito va con montos negativos: en positivo suma en vez de restar.» | Sale en las notas de crédito (07 y 87) que quedan con algún monto positivo. |
| «Un comprobante que no es nota de crédito lleva montos positivos: en negativo resta ventas e IGV.» | Sale en facturas, boletas y demás comprobantes que quedan con algún monto en negativo, sin contar los descuentos. |

Cosas que conviene saber:

- **IGV.** Cuadra si es el de una tasa vigente en la fecha de la venta (en una nota, también en la del comprobante que modifica), con 0.01 de margen. En 2026: 18 % o 10.5 %. También se acepta IGV 0.00.
- **Nota de crédito de un periodo anterior.** Si la nota modifica un comprobante de un mes anterior y queda con base o IGV en positivo, además no podrás generar el archivo.
- **Venta en soles con «No cuadra».** Aunque no cambies ningún monto, puedes pulsar «Guardar»: el total pasa a ser la suma y la marca «No cuadra» desaparece.
- **Boleta que llega a 700.00.** Desde ese monto, la boleta pide el nombre y el documento del cliente para generar. En una boleta en dólares, el umbral se mira en soles, con su tipo de cambio. El nombre se escribe con «Datos SUNAT», pero el documento no se puede cambiar en ContApp: si la boleta del SIRE no lo trae, vuelve al original o exclúyela. Si la agregaste a mano, quítala y agrégala de nuevo con el documento.
- **Otra persona la cambió mientras escribías.** Sale «Otra persona cambió esta venta. Revisa los montos y vuelve a intentarlo.». Lo que escribiste se queda. Revisa y pulsa «Guardar» otra vez.

#### Corregir una venta en dólares

- Escribes los montos **en soles**, como los declara el archivo. El diálogo lo dice: «Escribe los montos en soles (S/), como los declara el archivo. El comprobante está en dólares, tipo de cambio 3.750: la moneda y el tipo de cambio no cambian.». La moneda y el tipo de cambio de la venta no cambian.
- Hace falta que la venta tenga tipo de cambio y que sus montos ya estén confirmados. Si está «Por confirmar», el menú «Más» ofrece «Convertir a soles» o «Ya están en soles» en lugar de «Corregir montos»: confírmala primero.
- Sin tipo de cambio, el menú no ofrece «Corregir montos». Si aun así llegas a guardar, el servidor responde «La venta está en dólares y no tiene tipo de cambio: no se puede corregir. Exclúyela o corrígela en el origen.».
- Ejemplo con las cifras de la spec: una venta de US$ 100.00 + 18.00 con tipo de cambio 3.750 está guardada como 375.00 + 67.50. Si el archivo dice 370.00 + 66.60, escribes esas cifras en soles: la venta queda en 436.60, en USD y con tipo de cambio 3.750, y el IGV baja de 67.50 a 66.60.

### Poner en 0.00 una venta anulada o de baja

Una venta anulada o de baja debe ir en el archivo con importe 0.00, **no excluida**. ContApp no sabe sola si una venta está anulada: compruébalo en SOL o en el sistema de facturación. El cruce con SOL solo lista los anulados que **no** están en tu propuesta.

1. En la fila de la venta, pulsa «Más» y luego «Poner en 0.00». También puedes llegar desde el diálogo de «Excluir», con su botón «Poner en 0.00».
2. Se abre «Poner en 0.00 F001-10». Lee: «La venta sigue en el archivo, con todos sus montos en 0.00. Úsalo si está anulada o de baja. Puedes volver al original.».
3. Si una nota de crédito o débito modifica esa venta, sale además: «Esta venta tiene notas vigentes: F001-1. Seguirán sumando aunque la venta quede en 0.00. Revisa si también están de baja.».
4. Mira la tabla «Antes» y «Después» y pulsa «Confirmar».

**Resultado esperado:** «Venta puesta en 0.00.». La venta sigue en la grilla, con todos sus montos en 0.00 y la insignia «Corregida». La numeración no cambia.

![Diálogo «Poner en 0.00 F001-10» con el aviso de que sigue en el archivo, el aviso de su nota F001-1 y la tabla «Antes» y «Después»](web/img/ventas-cero.png)

*Antes de confirmar ves cada monto como está y como quedará. La F001-10 tiene una nota de crédito vigente, la F001-1, y el diálogo la nombra.*

- Sirve en soles y en dólares.
- La nota no se toca sola. Si también está de baja, ponla en 0.00. Una nota en 0.00 ya no suma y deja de salir en estos avisos.
- El aviso no bloquea.
- Una venta en dólares **sin tipo de cambio** sigue dando el error «Falta el tipo de cambio de un comprobante en USD», aunque quede en 0.00.
- Si la venta ya estaba en 0.00, sale «La venta ya tiene esos montos: no hay nada que cambiar.».

#### ¿Poner en 0.00 o excluir?

| | «Poner en 0.00» | «Excluir» |
|---|---|---|
| Cuándo | La venta está **anulada o de baja**. | No quieres que vaya en el archivo y no puedes arreglar su error. |
| ¿Va en el archivo? | Sí, con todos sus montos en 0.00. | No. |
| Numeración | La venta sigue en el archivo: no deja un salto. | SUNAT puede ver un salto. |
| IGV | Deja de sumar. | Deja de sumar. |
| Para deshacerlo | «Más» → «Volver al original». | «Restaurar». |

### Volver al original

1. En una venta con la insignia «Corregida», pulsa «Más» y luego «Volver al original».
2. Mira la tabla «Antes» y «Después» y pulsa «Confirmar».

**Resultado esperado:** «Venta devuelta al original.». Vuelven exactamente los montos que llegaron, también si su total no cuadraba. Se quita la insignia «Corregida» y el historial se conserva. En una venta agregada a mano, el original son los montos con que se guardó al agregarla: en soles, si la agregaste en dólares con su tipo de cambio. Si era una agregada en dólares que aún no confirmaste, vuelve a «Por confirmar» y no podrás generar el archivo hasta confirmarla.

### Ver el historial de una venta

1. En la fila de la venta, pulsa «Más» y luego «Historial».
2. Se abre «Historial de F001-11». Cada línea es una versión:
   - «Versión 1» · «Original»: los montos que llegaron. Si vino del SIRE dice «SIRE»; si la agregaste a mano, el nombre de quien la agregó. Al lado salen la fecha y la hora en que se guardó.
   - Las siguientes dicen «Corrección», «Puesta en 0.00», «Vuelta al original», «Convertida a soles» o «Confirmada en soles», con la persona, la fecha y la hora, y cada monto que cambió: por ejemplo «Base gravada: 300.00 → 320.00». En una venta en dólares, cada cifra lleva «US$» o «S/», según su versión.
3. Pulsa «Cerrar».

Lo ve cualquiera que pueda ver las ventas, también con el rol Lectura, en ventas excluidas y con el periodo cerrado.

![Diálogo «Historial de F001-11» con la versión 1 original del SIRE, una corrección y la vuelta al original, cada una con su autor, fecha y montos](web/img/ventas-historial.png)

*Nada se borra: la corrección y la vuelta al original quedan como versiones 2 y 3, con quién las hizo y cuándo.*

### Qué cambia cuando corriges

| Dónde | Qué pasa |
|---|---|
| Grilla, filtro por monto, lupa y resumen | Muestran los montos de ahora. |
| Prorrata e IGV estimado | Usan los montos de ahora, salvo en un mes declarado o ingresado a mano. La prorrata aún no toma la exportación. |
| «Generar archivo» | El archivo lleva los montos de ahora. Una venta del SIRE corregida cuenta en «Modificadas», con su efecto en el IGV; una agregada a mano sigue en «Agregadas». |
| Excel | Montos de ahora y la columna «Versión». |
| Volver a descargar o importar | Compara con lo que llegó la primera vez. No pisa tu corrección. |
| «Aceptar propuesta en SUNAT» | No aparece mientras haya una venta corregida o en 0.00. |
| Un archivo ya generado o enviado | No cambia. Para incluir la corrección, reabre el periodo y genera otra versión. |
| «Auditoría» | Queda «Cambió los montos de una venta» con «Corrección», «Puesta en 0.00» o «Vuelta al original», sin cifras. |

> **Ojo: falta comprobarlo con SUNAT.** Todavía no se ha probado con un envío real que SUNAT acepte montos corregidos. En el primer envío con correcciones, revisa en el SIRE cómo quedaron esas ventas.

### Lo que no se puede corregir

| Caso | Qué hacer |
|---|---|
| Venta en **dólares** «Por confirmar» | Confírmala primero con «Convertir a soles» o «Ya están en soles». Mientras tanto puedes ponerla en 0.00, ver el historial y excluirla. |
| Venta en **dólares** sin tipo de cambio | No se corrige en ContApp. Ponla en 0.00 si está anulada, o exclúyela con un motivo. La corrección de fondo va en tu sistema de facturación. |
| Venta **excluida** | Restáurala primero. En su menú «Más» solo sale «Historial». |
| Periodo **generado** o **enviado a SUNAT** | Reábrelo primero. Las opciones del menú salen apagadas, salvo «Historial». |
| Periodo **revisado** | Solo lo hace quien tiene `sire.aprobar_generar`. Si no lo tienes, pide que lo reabran. |
| Venta agregada a mano que vas a **quitar** | Al quitarla se borra también su historial de versiones. |
| Fecha, tipo de cambio o documento del cliente | No se corrigen en ventas. |
| Valor FOB embarcado y operaciones gratuitas | No se corrigen: solo se muestran. |

### Excluir y restaurar una venta del SIRE

Puedes excluir **cualquier venta que vino del SIRE**, tenga error o no. Una venta excluida no va en el archivo. Sigue en la grilla y en el Excel, marcada como «Excluida», y el resumen la cuenta aparte. Las ventas que agregaste a mano no se excluyen: se quitan con «Quitar».

> **Ojo: excluir una venta válida declara menos IGV.** Si excluyes una factura que sí está bien, el IGV del archivo baja por lo que tiene esa factura. Por eso el diálogo te pide un motivo y te avisa antes de confirmar.

> **Antes de excluir.** Si la venta solo tiene un monto mal, [corrígelo](#corregir-los-montos-de-una-venta). Si está anulada o de baja, [ponla en 0.00](#poner-en-000-una-venta-anulada-o-de-baja).

1. En la grilla, en la fila de la venta, haz clic en «Excluir». Si la venta aparece como error en el panel «Generar archivo», sirve también el «Excluir» de ese error.
2. Se abre el diálogo «Excluir venta F001-11». Lee los dos avisos:
   - «La venta no irá en el archivo y SUNAT puede ver un salto en la numeración. Puedes restaurarla después.»
   - «Si está anulada o de baja, no la excluyas: debe ir en 0.00.» A su lado está el botón «Poner en 0.00», que cierra este diálogo y abre el otro sin excluir ni pedir motivo.

   Si una nota de crédito o débito modifica la venta, sale un tercer aviso (ver «Aviso: una nota modifica la venta que excluyes»).
3. Escribe el «Motivo (obligatorio, hasta 200 caracteres)» en una sola línea. No vale un motivo vacío, ni solo con espacios, ni con caracteres invisibles.
4. Haz clic en «Confirmar».

**Resultado esperado:** «Venta excluida del archivo.»; la fila muestra «Excluida» y «Motivo: …», y el resumen dice «1 venta excluida del archivo.». La numeración sigue completa: la venta cuenta como presente.

![Pantalla de ventas con la F001-11 excluida: el aviso en el resumen, la numeración completa y la marca «Excluida» en la grilla](web/img/ventas-excluida.png)

*La F001-11 excluida: el «Resumen» no la suma y dice «1 venta excluida del archivo.», la correlatividad la cuenta como presente y la grilla la muestra atenuada, con su motivo y «Restaurar».*

Para deshacerlo, haz clic en «Restaurar» en la fila o en la lista «Ventas excluidas» del panel, y confirma («¿Restaurar la venta F002-2? Volverá a validarse y a incluirse en el archivo.»). Resultado: «Venta restaurada.».

**Anuladas y de baja.** Una venta anulada o de baja debe ir en el archivo con importe 0.00, no excluida: [ponla en 0.00](#poner-en-000-una-venta-anulada-o-de-baja). Para cambiar los montos de una venta excluida, restáurala antes.

### Aviso: una nota modifica la venta que excluyes

Si una nota de crédito o débito del mismo periodo modifica la venta que vas a excluir, ContApp te avisa. El aviso sale en dos lugares:

- **En el diálogo «Excluir venta»**, antes del motivo: «FC01-1 modifica a F001-11, que vas a excluir. Revisa si también va excluida.». Si son varias, las nombra: «FC01-1 y FD01-1 modifican a F001-11, que vas a excluir. Revisa si también van excluidas.». Si una de las notas es a mano, dice «(a mano: se quita)» después de su número, y la última frase cambia:

  - Con una sola a mano: «FC01-1 (a mano: se quita) modifica a F001-11, que vas a excluir. Revisa si también la quitas.».
  - Con varias, todas a mano: «… Revisa si también las quitas.».
  - Con notas de los dos tipos: «… Revisa si también van excluidas o las quitas.».
- **En el previo de «Generar archivo»**, en «Avisos»: «FC01-1 · Nota de una venta excluida · Modifica a F001-11, que excluiste. Revisa si también va excluida.». Si la nota es a mano, termina con «Revisa si también la quitas.».

El aviso **no bloquea**: no cambia ningún monto y no impide generar. Es una pregunta: si excluiste la factura, ¿la nota también debe salir? Esa decisión es tuya.

**Cuándo no avisa:**

- La nota no trae el tipo, la serie o el número del comprobante que modifica, o los trae con «-».
- La nota dice que modifica varios comprobantes a la vez, por ejemplo «F001-10,11».
- El comprobante que modifica es de otro periodo, así que no está en la lista que estás revisando.
- La nota ya está excluida. Si excluyes la nota, el aviso desaparece.

La venta se reconoce por tipo, serie y número, igual que en la numeración: `f001` y `F001`, o `0011` y `11`, son el mismo comprobante.

**Ejemplo con las cifras inventadas de la spec.** La factura F001-11 tiene 200.00 de base y 36.00 de IGV. La nota de crédito FC01-1 la anula con −200.00 y −36.00. Con las demás ventas de ese ejemplo, el resumen queda en 1500.00 de base y 270.00 de IGV. Si excluyes F001-11, baja a 1300.00 y 234.00, y el previo avisa de la nota y muestra −36.00 de impacto en el IGV. Si después excluyes también la nota, el aviso desaparece. Si la restauras, el aviso vuelve.

### Abrir la lupa de una venta

La lupa te muestra el comprobante completo de una venta y, si tienes su XML, lo compara con lo que dice el SIRE. Es la misma lupa de compras ([módulo 09](09-lupa-y-xml.md)), con la cabecera y las columnas de una venta.

1. En la grilla «Ventas del periodo», busca la fila. Junto a la serie y el número hay un botón con una lupa (al pasar el ratón dice «Ver comprobante B001-290»).
2. Haz clic en él. Se abre una ventana con el título «Comprobante de venta B001-290».
3. Lee de arriba abajo: «Cabecera», «XML del comprobante», «Ítems del XML» y la comparación «Comparación por columna entre el SIRE y el XML».
4. Para pasar a otra venta sin cerrar, usa «Venta anterior» y «Venta siguiente», o las flechas ← y →. Verás «Venta 2 de 11». La lupa recorre las ventas **en el orden en que las mostraba la grilla** al abrirla, solo las de esa página.
5. Para cerrar, pulsa «Cerrar comprobante» o presiona Esc. El foco vuelve a la fila.

**Resultado esperado:** en una venta que aún no tiene XML ves la cabecera completa y, en «XML del comprobante», «Sin XML» con la explicación «Este comprobante todavía no tiene XML. Súbelo para ver los ítems y compararlo con el SIRE.».

La lupa de ventas **no tiene acciones de fila**: no puedes excluir, restaurar ni quitar desde ella. Eso se sigue haciendo en la grilla. Tampoco hay «Obtener XML»: ContApp no pide los XML de ventas solo; los subes tú.

### Subir el XML de una venta

1. Abre la lupa de la venta.
2. En «XML del comprobante», pulsa «Subir XML» y elige el archivo, o arrástralo a la zona punteada («o arrastra el archivo XML aquí»).
3. Espera «Subiendo…».

**Resultado esperado:** «XML subido.» La lupa se completa sin recargar: aparece la etiqueta «XML subido el [fecha y hora]», «Descargar XML», la tabla «Ítems del XML» y la comparación columna por columna.

Antes de guardarlo, ContApp comprueba que el XML sea de **ese** comprobante: el RUC del emisor debe ser el de tu cliente, y deben coincidir tipo, serie y número. El receptor también debe coincidir, salvo en las ventas a consumidor final (documento `-`), donde no se compara.

- La comparación usa estas columnas: «Base gravada (DG)», «IGV», «Exportación», «Exonerada + inafecta (DGNG + DNG)», «ISC», «Base IVAP», «IVAP», «ICBPER», «Otros» y «Total». El XML junta lo exonerado y lo inafecto en una sola cifra, por eso el SIRE se compara con la suma de las dos.
- «Base gravada» e «IGV» se comparan ya restado su descuento. «Exportación», «Base IVAP» e «IVAP» dicen «No se compara»: ContApp no toma esos totales del XML.
- Las demás filas dicen «Coincide» o «Difiere» («Sin XML» si no hay XML). Las que difieren salen resaltadas. En ventas no hay reglas ni sugerencias: solo ves la diferencia.
- Debajo, «Otros datos del SIRE» muestra «Valor FOB embarcado» y «Operaciones gratuitas», o «Sin dato».
- Una nota de crédito se compara en negativo. Si el comprobante y su XML están en dólares y la venta ya está en soles (el SIRE con tipo de cambio, o una agregada que ya confirmaste), ContApp convierte el XML con el tipo de cambio de la venta y compara en soles. La columna del XML sale como «XML (S/)», con sus dólares debajo («US$ …»), y arriba dice «Convertido con el tipo de cambio 3.750». Los ítems siguen en dólares, con la nota «Los montos de los ítems están en dólares (US$).». Si la venta está «Por confirmar», la comparación es en dólares, como están sus montos. Solo si el tipo de cambio no sirve o el cálculo se sale de rango, sale «No se compara: XML en dólares, venta en soles. El XML y sus ítems se muestran en dólares.».
- Si el XML está en otra moneda que la venta, ves el aviso «La moneda del XML (USD) no coincide con la de la venta (PEN). Se muestran sin convertir.».
- Subir un XML **no cambia nada** de la venta ni del resumen. Solo te deja ver y comparar.
- «Subir XML» se puede usar en cualquier estado del periodo. Solo lo impide un cliente archivado.
- Un XML ya subido no se reemplaza. El archivo se puede bajar con «Descargar XML».
- Solo las facturas, boletas y notas de crédito y de débito (tipos `01`, `03`, `07` y `08`) admiten XML. En otro tipo ves «Este tipo de comprobante no tiene XML que subir: solo las facturas, boletas y notas de crédito y de débito (01, 03, 07 y 08) lo admiten.».

> En ventas todavía **no existe «Agregar venta desde XML»**: para sumar una venta que falta, usa el formulario manual o el cruce con SOL (más abajo). Solo las compras se pueden agregar desde su XML.

### Cruzar el periodo con los emitidos en SOL

El SIRE a veces no trae un comprobante que tu cliente sí emitió. Si lo emitió, está en SOL. El cruce compara los dos y te lista lo que falta en la propuesta.

1. En la pantalla **Ventas**, baja a la tarjeta «Cruce con SOL» (está debajo del resumen y encima de «Correlatividad»). Antes del primer cruce dice «Aún no se cruzó este periodo con SOL.».
2. Haz clic en «Cruzar con SOL». Es un trabajo en cola: verás «Cruzando con SOL…» y el botón queda deshabilitado.
3. No hace falta recargar: al terminar, la tarjeta se actualiza sola.

**Resultado esperado:** la tarjeta muestra «Último cruce: [fecha y hora]» y estas listas:

- «Emitidos en SOL que faltan en la propuesta»: cada fila trae serie y número, fecha de emisión, el nombre del cliente del comprobante (o «—» si SOL no lo da), el total y un botón «Agregar». Entran también las notas de crédito.
- «Emitidas y excluidas por ti: N»: comprobantes que SOL tiene vigentes y que tú excluiste del archivo. Son solo informativos y **no tienen «Agregar»**, porque ya cuentan como presentes. Aparece solo si hay alguno.
- «Anulados en SOL»: comprobantes que SOL marca como anulados y que no están en la propuesta. Son solo informativos y **no tienen «Agregar»**. Si no hay ninguno, dice «No hay comprobantes anulados en SOL.».

Si todo lo emitido ya está en la propuesta, en lugar de la primera lista verás «Todo lo emitido en SOL está en la propuesta».

Cómo decide ContApp que un comprobante «falta»:

- Compara por tipo, serie y número. `B001-291` y `B001-00000291` son el mismo comprobante.
- Una venta que ya tienes cuenta como presente, venga del SIRE o la hayas agregado a mano. **También si la excluiste del archivo.**
- Solo mira en un sentido: lo que está en SOL y no en la propuesta. No te dice qué hay en la propuesta que SOL no tenga, ni si los montos difieren.
- El cruce corre **solo cuando tú lo pides**. No hay cruce automático ni programado.
- Cada vez que cruzas se guarda un cruce nuevo. La tarjeta siempre muestra el último, comparado con las ventas de **ahora**: lo que agregues después desaparece de la lista sin volver a cruzar.

### Agregar un comprobante que el cruce encontró

1. En la fila del faltante, haz clic en «Agregar». Se abre el mismo formulario «Agregar venta» de siempre, **ya lleno** con lo que dio SOL: tipo, serie, número, fecha, moneda, tipo de cambio (en USD), documento y montos.
2. Revisa los datos. Lo que SOL no informa queda en `0.00` para que lo completes. En una nota de crédito los montos ya vienen en negativo. Si el comprobante es en dólares, los montos que trae SOL están en dólares: antes de agregar, mira la vista «Se guardará en soles».
3. Recuerda la regla de siempre: el «Total» debe ser exactamente la suma de los componentes.
4. Haz clic en «Agregar».

**Resultado esperado:** «Venta agregada.» La venta aparece en la grilla con la marca «Manual», el resumen la suma, el salto de correlatividad desaparece y el comprobante sale de la lista de faltantes, sin volver a cruzar.

El formulario es el de [«Agregar la venta que falta»](#agregar-la-venta-que-falta): tiene los mismos controles y los mismos mensajes de error. La venta queda con origen «Manual», aunque el dato venga de SOL.

## Qué ves en pantalla

![Tarjeta «Cruce con SOL» con los emitidos que faltan en la propuesta y los anulados](web/img/cruce-sol.png)

![Pantalla de ventas con el periodo, el estado, el resumen en soles y la correlatividad](web/img/ventas.png)

![Resumen de ventas con las columnas de exportación, descuentos e IVAP](web/img/ventas-exportacion.png)

*La pantalla «Ventas» de un cliente: arriba, el periodo, «Importar propuesta», «Exportar a Excel» y «Agregar venta manual»; debajo, el estado del periodo, «Generar archivo», la descarga, el resumen en soles, el cruce con SOL, la correlatividad y la grilla, con «Más» en cada fila.*

**Grilla «Ventas del periodo»**

| Columna | Qué muestra |
|---|---|
| Tipo | Código del comprobante: `01` factura, `03` boleta, `07` nota de crédito, `08` nota de débito (el nombre aparece al pasar el ratón). |
| Comprobante | Serie-número, el botón de la lupa («Ver comprobante B001-290») y sus marcas: «Manual», «Por confirmar» (una agregada en dólares que falta confirmar), «No cuadra», «Corregida», «IGV no cuadra», «Excluida» con su motivo. Botones: «Quitar» en las manuales, «Datos SUNAT», «Excluir» en cada venta del SIRE que no está excluida, «Restaurar» en las excluidas y «Más» (corregir, 0.00, volver al original e historial; en una «Por confirmar», además «Convertir a soles» y «Ya están en soles»). |
| Fecha | Fecha de emisión. |
| Documento | Tipo y número del documento del cliente (`6 20700000011`) o `-` para consumidor final. |
| Moneda / T. cambio | `PEN` o `USD`, y el tipo de cambio si lo trae. En una venta en dólares con tipo de cambio, bajo cada monto dice «en soles» o, si está «Por confirmar», «en dólares»; el total dice «en US$» mientras esté por confirmar. |
| Base gravada, IGV, Exonerada, Inafecta, ISC, ICBPER, Otros, Total | Montos **de ahora** (los corregidos, si los cambiaste). Están en soles, salvo en una venta en dólares: si está «Por confirmar» o no tiene tipo de cambio, sale con sus dólares. La grilla no convierte nada. |
| Dscto. base, Dscto. IGV, Exportación, Base IVAP, IVAP | Igual. Cada una sale solo si el periodo la usa. |

**Marcas de una fila**

| Marca | Significado |
|---|---|
| «Manual» | La agregaste tú. Se puede quitar. |
| «No cuadra» | Llegó del SIRE con un total distinto de la suma de sus componentes. ContApp no lo arregla solo: en una venta en soles, usa «Corregir montos» (el total pasa a ser la suma). |
| «Corregida» | Algún monto es distinto del que llegó. También la que pusiste en 0.00. Se quita con «Volver al original». Convertir a soles o confirmar una agregada en dólares no la marca como «Corregida», aunque sí tiene «Volver al original». |
| «IGV no cuadra» | Solo en una venta corregida: su IGV no corresponde a ninguna tasa. No podrás generar el archivo hasta arreglarlo. |
| «Excluida» + «Motivo: …» | No irá en el archivo. Se puede restaurar. Si una exclusión vieja no tiene texto visible en el motivo, dice «Motivo: Sin motivo registrado». |

**Lupa de la venta**

| Sección | Qué muestra |
|---|---|
| «Cabecera» | «RUC del emisor» (tu cliente), «Cliente del comprobante» (documento y nombre, o «Consumidor final» si el documento es `-`), «Tipo de comprobante», «Serie y número», «Fecha de emisión», «Moneda» (en una venta en dólares con tipo de cambio, debajo dice «Montos en soles» o «Montos en dólares, por confirmar»), «Tipo de cambio», «Origen» («SIRE» o «Manual»), «Origen de la serie» («Electrónica» o «Física») y «Marcas» («Sin marcas», «No cuadra» o «Excluida»). |
| «XML del comprobante» | «Sin XML» con «Subir XML», o la etiqueta del XML con «Descargar XML»: «XML subido el [fecha y hora]» (en ventas no se muestra el nombre de quien lo subió, solo la fecha), «XML subido», «XML simulado» o «XML real». |
| «Ítems del XML» | Descripción, cantidad, unidad, precio unitario, valor, afectación (por ejemplo «Gravado (10)»), IGV, ISC e ICBPER de cada línea. Sin XML dice «Sin XML: no hay ítems que mostrar.». |
| «Comparación por columna entre el SIRE y el XML» | Diez columnas con la cifra del SIRE, la del XML y «Coincide», «Difiere», «Sin XML» o, en «Exportación», «Base IVAP» e «IVAP», «No se compara». En una venta corregida, la columna «SIRE» se titula «Corregida» y muestra los montos de ahora; si el XML se convirtió a soles, «Corregida (S/)». Sin XML dice «Sin XML: no hay con qué comparar el SIRE.». |
| «Otros datos del SIRE» | «Valor FOB embarcado» y «Operaciones gratuitas», o «Sin dato». |

**Tarjeta «Cruce con SOL»**

| Texto | Significado |
|---|---|
| «Aún no se cruzó este periodo con SOL.» | Nunca cruzaste este periodo. |
| «Cruzando con SOL…» | El trabajo está en cola o corriendo. |
| «Último cruce: [fecha y hora]» | Cuándo se hizo el cruce que estás viendo (hora de Lima). |
| «Emitidos en SOL que faltan en la propuesta» | Lo que SOL tiene vigente y tu propuesta no. Cada fila lleva «Agregar» si tienes `sire.clasificar`. |
| «Todo lo emitido en SOL está en la propuesta» | No falta nada. |
| «Emitidas y excluidas por ti: 1» | SOL tiene vigente esa venta y tú la excluiste del archivo. Solo informativo, sin «Agregar». No es un faltante. |
| «Anulados en SOL» | Lo que SOL marca como anulado y no está en la propuesta. Sin «Agregar». |

**Resumen** («Importes en soles»): una fila por tipo con «Cantidad», «Base gravada», «IGV», «Exonerada», «Inafecta», «ISC», «ICBPER», «Otros» y «Total», y la fila «Total». Si el periodo las usa, salen además «Dscto. base», «Dscto. IGV», «Exportación», «Base IVAP» e «IVAP». Las notas de crédito restan. Las ventas en dólares «Por confirmar» se convierten columna por columna con su tipo de cambio. Las del SIRE con tipo de cambio y las que ya confirmaste están en soles y no se convierten. Una venta en dólares **sin** tipo de cambio no se suma y aparece el aviso «Hay ventas en USD sin tipo de cambio: no se incluyen en el resumen.».

Si hay agregadas en dólares que aún no confirmaste, el resumen muestra además este aviso: «1 venta en dólares tiene los montos por confirmar. Mientras tanto, el resumen los convierte con el tipo de cambio y no podrás generar el archivo. Búscalas por la marca «Por confirmar» y elige en «Más» «Convertir a soles» o «Ya están en soles».». Con varias, dice «N ventas en dólares tienen los montos por confirmar.» y el resto es igual. Cuando las confirmes, el aviso desaparece.

**Correlatividad**

| Texto | Significado |
|---|---|
| «Numeración completa» | No faltan números entre el menor y el mayor del periodo. |
| «Numeración completa · 1 excluida: F001-11» | Igual, y además hay ventas excluidas en esa serie. Una excluida cuenta como presente. Con más de 10, dice «y N más». |
| «Falta B001-291» / «Faltan B003-402 a B003-404» | Hueco en la numeración. Solo alerta: nunca bloquea nada. |
| «Justificado» | Todo el rango tiene una justificación vigente. |
| «Justificado en parte» | Una justificación cubre solo una parte del rango; el resto sigue alertando. |
| «No evaluable» | Hay números que no son de 1 a 8 dígitos y no se pueden ordenar. |

ContApp solo compara **dentro del periodo**: no mira el último número del mes anterior, así que el primer comprobante de una serie nunca genera faltantes «hacia atrás».

**Estados del periodo**

| Estado | Quién puede modificar ventas |
|---|---|
| Abierto | Cualquiera con el permiso de la acción. |
| Revisado | Solo quien tiene `sire.aprobar_generar`. Los demás ven «El periodo está revisado: solo quien puede aprobar y generar modifica las ventas.». |
| Generado | Nadie, hasta reabrir. Todos ven «El periodo ya está generado: reábrelo para modificar las ventas.». |

Con el periodo bloqueado, los botones siguen visibles pero deshabilitados; al pasar el ratón ves el motivo.

## Reglas y límites

| Mensaje que ves | Por qué | Qué hacer |
|---|---|---|
| «Primero guarda la credencial.» | El cliente no tiene credencial SIRE guardada. | Guárdala en el detalle del cliente (módulo 06). |
| «El cliente está archivado y es de solo lectura.» | El cliente está archivado. | Reactívalo si necesitas trabajar (módulo 05). |
| «La descarga falló: SUNAT no responde» | El servicio no respondió después de los reintentos. | «Reintentar» más tarde. |
| «La descarga falló: Credencial inválida» | La credencial guardada fue rechazada. | Corrige la credencial y vuelve a descargar. |
| «Escribe un comentario de 1 a 500 caracteres.» | Justificaste sin comentario o con uno demasiado largo. | Escribe el motivo del salto. |
| «Revisa los datos de la venta.» | Falta un dato, un monto tiene más de 2 decimales o el total no cuadra. | Revisa fecha, montos y que el total sea la suma exacta. |
| «Ya existe una venta con ese tipo, serie y número en el periodo.» | Ese comprobante ya está (del SIRE o agregado a mano). | Búscalo en la grilla. |
| «Escribe un motivo de 1 a 200 caracteres en una sola línea.» | Intentaste excluir sin motivo. | Escribe el motivo. |
| «Esta venta la agregaste a mano: usa «Quitar».» | Intentaste excluir una venta que agregaste a mano. | Usa «Quitar». |
| «La venta ya está excluida.» | Otra persona la excluyó antes. | Recarga la pantalla. |
| «Escribe cada monto con punto y hasta 2 decimales, por ejemplo 1234.50.» | En «Corregir montos» hay un monto vacío o mal escrito. | Usa punto decimal, sin separador de miles. |
| «Restaura la venta antes de cambiar sus montos.» | La venta está excluida. | «Restaurar» y vuelve a intentarlo. |
| «La venta está en dólares y no tiene tipo de cambio: no se puede corregir. Exclúyela o corrígela en el origen.» | Intentaste corregir una venta en dólares sin tipo de cambio. | Ponla en 0.00 si está anulada, o exclúyela con un motivo. |
| «Primero confirma si los montos están en dólares o en soles.» | Intentaste corregir una venta «Por confirmar». | En «Más», elige «Convertir a soles» o «Ya están en soles»; luego corrígela. |
| «Otra persona cambió esta venta. Revisa los montos y vuelve a intentarlo.» | Alguien la cambió mientras la tenías abierta. | Revisa los montos nuevos y repite. |
| «La venta ya tiene esos montos: no hay nada que cambiar.» | Por ejemplo, pusiste en 0.00 una venta que ya estaba en 0.00. | Nada que hacer. |
| «El periodo ya se envió a SUNAT: reábrelo para modificar las ventas.» | El periodo está «Enviado a SUNAT». | Reábrelo (pide confirmar el aviso de que SUNAT ya tiene esa versión). |
| «No se pudo exportar el Excel.» | La descarga del Excel falló o el servidor no respondió. | Vuelve a intentar. |
| «El periodo ya está generado: reábrelo para modificarlo.» | Intentaste escribir en un periodo generado. | Pide a quien aprueba que lo reabra. |
| «El periodo está revisado: solo quien puede aprobar y generar lo modifica.» | Tu rol no puede escribir en un periodo revisado. | Pide a un Contador o al Dueño. |
| «El estado del periodo cambió. Se recargó la pantalla.» | Otra persona cambió el estado mientras mirabas. | Revisa el estado nuevo y repite. |
| «Este formato solo existe para pruebas. Importa el archivo que descargaste del portal SIRE.» | Subiste el CSV o Excel provisional y el servidor no corre en desarrollo. | Importa el TXT o el ZIP del portal SIRE, o usa «Descargar». |
| «El archivo está vacío.» / «El archivo pesa más de 1 MiB: no se envió.» | Al subir un XML en la lupa. | Elige el XML correcto. |
| «El archivo no es un XML válido.» / «El XML no trae todos los datos del comprobante.» | El archivo no es XML, está dañado o le faltan datos (por ejemplo, el total). | Baja otra vez el XML desde la fuente original. |
| «El XML no corresponde a este comprobante: no coincide el RUC del emisor y el número.» | Subiste el XML de otra venta. El mensaje nombra los campos que no coinciden. | Sube el XML de esa venta. |
| «Este comprobante ya tiene un XML guardado.» | Ya hay un XML subido o real. No se reemplaza. | Nada: el XML vigente se queda. |
| «Aún no se cruzó este periodo con SOL.» | Todavía no pediste el cruce. | Haz clic en «Cruzar con SOL». |
| «No se pudo cruzar con SOL. Inténtalo de nuevo.» | El trabajo falló (por ejemplo, SOL rechazó la clave, no respondió o devolvió datos ilegibles). El cruce es todo o nada: no se guarda nada a medias. | Vuelve a cruzar. Si sigue, revisa la clave SOL (módulo 06). |
| «No se pudo cargar el cruce con SOL. Inténtalo de nuevo.» | Falló la lectura de la tarjeta. | Recarga la pantalla. |
| «Primero guarda la credencial.» | Al cruzar, el cliente no tiene credencial guardada. | Guárdala en la ficha del cliente (módulo 06). |
| «Si cambió la clave SOL, guarde o verifique de nuevo la credencial SIRE.» | La credencial guardada fue rechazada al pedir el cruce. | Corrige la clave y vuelve a cruzar. |
| «No tienes permiso para realizar esta acción.» | Intentaste cruzar sin `sire.descargar`. | Pide a un Contador, Administrador o Dueño que lo haga. |
| «El archivo no es válido. Usa el TXT o el ZIP tal como lo descargaste del portal SIRE (en desarrollo también sirve el .xlsx o .csv del formato de ContApp).» | El archivo no es el TXT o el ZIP del SIRE: está dañado, de otro libro, o en una codificación distinta de UTF-8. | Descárgalo de nuevo del portal y súbelo sin abrirlo ni guardarlo. |
| «El archivo no corresponde a este cliente o a este periodo. Descarga del portal SIRE el archivo del RUC y del periodo elegidos.» | Una fila trae otro RUC u otro periodo que los elegidos. No se guarda nada. | Revisa el cliente y el periodo, y descarga el archivo correcto. |
| «Al archivo le faltan columnas del archivo del SIRE. Descárgalo de nuevo del portal sin modificarlo.» | Falta una columna del encabezado del SIRE (alguien borró una columna, o es el archivo de compras). | Descárgalo de nuevo y no lo edites. |
| «La propuesta trae comprobantes agrupados por rango (columna «Nro Final (Rango)»), que ContApp aún no maneja. No se guardó nada.» | Al descargar o importar, alguna fila trae un número final de rango. | Ese periodo hoy no se puede traer con ContApp; trabájalo en el portal. |
| «El IVAP no es el 4 % de su base. Revisa los dos montos.» | Aviso al corregir los montos: el IVAP no corresponde a su base. No impide guardar. | Revisa la base IVAP y el IVAP. |
| «Hay descuento de base y no hay descuento de IGV. Revisa si corresponde.» | Aviso al corregir los montos y en el previo: falta el descuento de IGV. No impide guardar ni generar. | Revisa si el descuento lleva IGV y, si lo lleva, escríbelo en «Dscto. IGV». |
| «El archivo tiene filas que no se pueden leer. No se importó nada.» | Un monto, una fecha o una moneda ilegibles. | Descarga el archivo de nuevo. |
| «El archivo supera el tamaño permitido.» / «La propuesta supera las 20.000 filas permitidas.» | Límites de una importación: 8 MB, 16 MiB ya descomprimido y 20.000 filas. | Divide la propuesta o descárgala por «Descargar». |

Otros límites: una descarga o importación admite hasta 20.000 filas; «todas» muestra como máximo 5.000. Puedes corregir los montos de una venta en dólares si tiene tipo de cambio y ya confirmaste sus montos; los escribes en soles. La fecha, el tipo de cambio y el documento del cliente no se corrigen. En una venta del SIRE también puedes completar sus «Datos para SUNAT» y excluirla con un motivo.

Sobre la lupa y el cruce:

- El XML pesa como máximo 1 MiB. La lupa no verifica la firma digital del XML ni su CDR.
- Un cruce admite hasta 20.000 comprobantes emitidos. Si SOL devolviera más, el cruce falla y no guarda nada.
- «Agregar» desde el cruce **crea la venta como «Manual»**, no como del SIRE. Si luego descargas de nuevo y el SIRE la trae, la descarga complementaria no la pisa: se cuenta en «difieren» si el valor es distinto.
- Con el periodo **generado**, «Cruzar con SOL» sí corre, pero «Agregar» responde «El periodo ya está generado: reábrelo para modificarlo.». Con el periodo revisado y sin `sire.aprobar_generar`, «El periodo está revisado: solo quien puede aprobar y generar lo modifica.».

## Pruébalo con los datos de prueba

Usa el cliente `20700000002` con su credencial SIRE guardada (clave inventada) y el periodo `202610`. La propuesta de prueba es `fixtures/sire/20700000002-ventas-202610.json`.

1. **Descarga.** Escribe `202610` y haz clic en «Descargar». Debes ver «11 nuevos, 0 difieren» y «Página 1 · 11 comprobantes».
2. **Grilla.** Verás las facturas F001-10, F001-11 y F001-12 (esta con 150.00 en «Exonerada»), las F002-1 y F002-2 en USD (la primera con «T. cambio» 3.300 y sus montos «en soles»; la segunda sin «T. cambio»), las boletas B001-290 y B001-292, las B003-400, B003-401 y B003-405, y la nota de crédito `07` F001-1 con montos negativos (-50.00, -9.00, -59.00). Ninguna sale «No cuadra».
3. **Resumen.** Debe decir:

   | Tipo | Cantidad | Base gravada | IGV | Exonerada | Total |
   |---|---|---|---|---|---|
   | 01 | 4 | 1160.00 | 208.80 | 150.00 | 1518.80 |
   | 03 | 5 | 275.00 | 49.50 | 0.00 | 324.50 |
   | 07 | 1 | -50.00 | -9.00 | 0.00 | -59.00 |
   | Total | 10 | 1385.00 | 249.30 | 150.00 | 1784.30 |

   Son 10 y no 11 porque la F002-2 (USD sin tipo de cambio) no se suma: arriba aparece «Hay ventas en USD sin tipo de cambio: no se incluyen en el resumen.». La F002-1 entra en soles, como la trae el SIRE: 660.00 de base, 118.80 de IGV y 778.80 de total, sin convertir. La nota de crédito resta.
4. **Correlatividad.** «Saltos por revisar: 2». Tipo 01 · serie F001, Tipo 01 · serie F002 y Tipo 07 · serie F001 dicen «Numeración completa». Tipo 03 · serie B001 dice «Falta B001-291». Tipo 03 · serie B003 dice «Faltan B003-402 a B003-404» (un solo rango, no tres líneas).
5. **Agregar la boleta 291.** En «Falta B001-291» haz clic en «Agregar venta». Pon fecha 2026-10-04, base gravada `100.00`, IGV `18.00` y total `118.00`, y haz clic en «Agregar». Verás «Venta agregada.», la B001-291 con «Manual», «Saltos por revisar: 1», y en el resumen la fila 03 pasa a cantidad 6, base 375.00, IGV 67.50, total 442.50 (total general: 11 ventas, 1902.30).
6. **Probar el error de duplicado.** Vuelve a «Agregar venta manual» con tipo `03`, serie `B001`, número `290`, montos que cuadren y «Agregar»: debe salir «Ya existe una venta con ese tipo, serie y número en el periodo.». Y si pones total `119.00` en vez de `118.00`, «Revisa los datos de la venta.».
7. **Justificar el rango.** En «Faltan B003-402 a B003-404», «Justificar», comentario «Boletas anuladas antes de entregarse», «Guardar». Verás «Justificado», el comentario y «Saltos por revisar: 0». Luego «Revertir» → «Confirmar»: «Justificación revertida.» y vuelve a «Saltos por revisar: 1».
8. **Quitar.** En la B001-291, «Quitar» → «Confirmar»: «Venta quitada.» y reaparece «Falta B001-291».
9. **Descarga complementaria.** Haz clic otra vez en «Descargar»: «0 nuevos, 0 difieren» y «La última descarga no trajo diferencias.».
10. **Excluir la venta USD sin tipo de cambio.** Abre «Generar archivo». En «Errores» aparece la F002-2 por la falta de tipo de cambio. Haz clic en «Excluir», escribe el motivo «Se corrige en facturación con su tipo de cambio» y «Confirmar». Verás «Venta excluida del archivo.», la fila F002-2 con «Excluida» y su motivo, y en el resumen «1 venta excluida del archivo.». Luego «Restaurar» → «Confirmar»: «Venta restaurada.».
11. **Estado.** «Marcar como revisado» → «Confirmar»: insignia «Revisado». Si entras con un Asistente asignado, verás el aviso de periodo revisado y los botones deshabilitados. Con el Dueño, «Reabrir» → «Confirmar»: vuelve a «Abierto».
12. **Lupa de una venta.** En la fila de la B001-290, haz clic en el botón de la lupa («Ver comprobante B001-290»). Se abre «Comprobante de venta B001-290». En «Cabecera» verás RUC del emisor `20700000002`, «Cliente del comprobante»: «Consumidor final», «Tipo de comprobante»: «Boleta de venta (03)», fecha 2026-10-03, moneda PEN, «Origen»: «SIRE» y «Marcas»: «Sin marcas». En «XML del comprobante» dice «Sin XML» con «Subir XML», y la comparación dice «Sin XML: no hay con qué comparar el SIRE.».
    - Arriba debe decir «Venta 6 de 11» (las cinco facturas van antes, en el orden de la grilla).    - Presiona → y ← para ir a la B001-292 y volver; Esc cierra y el foco vuelve a la fila.
    - **Un XML ajeno.** Sube `fixtures/xml/20700000045-01-F001-2056.xml` (es una compra, no esta venta). Debe salir «El XML no corresponde a este comprobante: no coincide el RUC del emisor, el tipo de comprobante, la serie y el número.». No se guarda nada.
    - **El XML correcto.** Guarda este texto como `b001-290.xml` y súbelo con «Subir XML»:

      ```xml
      <?xml version="1.0" encoding="UTF-8"?>
      <Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
               xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
               xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
        <cbc:ID>B001-290</cbc:ID>
        <cbc:IssueDate>2026-10-03</cbc:IssueDate>
        <cbc:InvoiceTypeCode listID="0101">03</cbc:InvoiceTypeCode>
        <cbc:DocumentCurrencyCode>PEN</cbc:DocumentCurrencyCode>
        <cac:AccountingSupplierParty>
          <cac:Party>
            <cac:PartyIdentification>
              <cbc:ID schemeID="6">20700000002</cbc:ID>
            </cac:PartyIdentification>
          </cac:Party>
        </cac:AccountingSupplierParty>
        <cac:AccountingCustomerParty>
          <cac:Party>
            <cac:PartyIdentification>
              <cbc:ID schemeID="0">-</cbc:ID>
            </cac:PartyIdentification>
          </cac:Party>
        </cac:AccountingCustomerParty>
        <cac:TaxTotal>
          <cbc:TaxAmount currencyID="PEN">18.00</cbc:TaxAmount>
          <cac:TaxSubtotal>
            <cbc:TaxableAmount currencyID="PEN">100.00</cbc:TaxableAmount>
            <cbc:TaxAmount currencyID="PEN">18.00</cbc:TaxAmount>
            <cac:TaxCategory>
              <cbc:ID>S</cbc:ID>
              <cbc:Percent>18.00</cbc:Percent>
              <cbc:TaxExemptionReasonCode>10</cbc:TaxExemptionReasonCode>
              <cac:TaxScheme>
                <cbc:ID>1000</cbc:ID>
                <cbc:Name>IGV</cbc:Name>
                <cbc:TaxTypeCode>VAT</cbc:TaxTypeCode>
              </cac:TaxScheme>
            </cac:TaxCategory>
          </cac:TaxSubtotal>
        </cac:TaxTotal>
        <cac:LegalMonetaryTotal>
          <cbc:LineExtensionAmount currencyID="PEN">100.00</cbc:LineExtensionAmount>
          <cbc:TaxInclusiveAmount currencyID="PEN">118.00</cbc:TaxInclusiveAmount>
          <cbc:PayableAmount currencyID="PEN">118.00</cbc:PayableAmount>
        </cac:LegalMonetaryTotal>
        <cac:InvoiceLine>
          <cbc:ID>1</cbc:ID>
          <cbc:InvoicedQuantity unitCode="NIU">1</cbc:InvoicedQuantity>
          <cbc:LineExtensionAmount currencyID="PEN">100.00</cbc:LineExtensionAmount>
          <cac:TaxTotal>
            <cbc:TaxAmount currencyID="PEN">18.00</cbc:TaxAmount>
            <cac:TaxSubtotal>
              <cbc:TaxableAmount currencyID="PEN">100.00</cbc:TaxableAmount>
              <cbc:TaxAmount currencyID="PEN">18.00</cbc:TaxAmount>
              <cac:TaxCategory>
                <cbc:ID>S</cbc:ID>
                <cbc:Percent>18.00</cbc:Percent>
                <cbc:TaxExemptionReasonCode>10</cbc:TaxExemptionReasonCode>
                <cac:TaxScheme>
                  <cbc:ID>1000</cbc:ID>
                  <cbc:Name>IGV</cbc:Name>
                  <cbc:TaxTypeCode>VAT</cbc:TaxTypeCode>
                </cac:TaxScheme>
              </cac:TaxCategory>
            </cac:TaxSubtotal>
          </cac:TaxTotal>
          <cac:Item>
            <cbc:Description>Venta de prueba (PRUEBA)</cbc:Description>
          </cac:Item>
          <cac:Price>
            <cbc:PriceAmount currencyID="PEN">100.00</cbc:PriceAmount>
          </cac:Price>
        </cac:InvoiceLine>
      </Invoice>
      ```

      Debe salir «XML subido.», la etiqueta «XML subido el [fecha y hora]», «Descargar XML», un ítem «Venta de prueba (PRUEBA)» con «Gravado (10)» y siete filas de la comparación en «Coincide» («Exportación», «Base IVAP» e «IVAP» dicen «No se compara»). «Subir XML» ya no aparece: un XML subido no se reemplaza.
13. **Cruce con SOL.** Entra con un usuario con `sire.descargar` (el Dueño `ua@seed.contapp.test`) y guarda la clave SOL de prueba del cliente si no la tienes (módulo 06). En la tarjeta «Cruce con SOL», haz clic en «Cruzar con SOL». Verás «Cruzando con SOL…» y, en unos segundos, «Último cruce: [fecha y hora]».
    - **Faltantes.** Debes ver, en «Emitidos en SOL que faltan en la propuesta», estos comprobantes simulados, cada uno con «Agregar»: la factura F002-3 (2026-10-10, «PRUEBA PROVEEDOR MIXTO S.A.C.», 118.00), la boleta B001-291 (2026-10-04, «—», 118.00), que el simulador trae dos veces y por eso sale también como B001-00000291, y la nota de crédito F001-5 (2026-10-08, «PRUEBA PROVEEDOR ISC S.A.C.», -59.00).    - **Anulados.** En «Anulados en SOL» debe estar la factura F001-20 (2026-10-12, 236.00), sin botón.
    - **Lo que no sale.** Las demás ventas de la propuesta (F001-10, B001-290, la 07 F001-1…) no aparecen: SOL las tiene y el SIRE también. Si excluyes una venta del archivo, tampoco aparecería como faltante.
    - **Agregar la boleta.** En la B001-291, «Agregar». El formulario viene con tipo `03`, serie `B001`, número `291`, fecha 2026-10-04, moneda PEN, base gravada `100.00`, IGV `18.00` y total `118.00`. Haz clic en «Agregar»: «Venta agregada.», la B001-291 con «Manual», «Saltos por revisar: 1», la serie B001 en «Numeración completa», y la boleta fuera de la lista de faltantes **sin volver a cruzar**.
    - **La nota de crédito.** En la F001-5, «Agregar»: los tres montos ya vienen en negativo (-50.00, -9.00, -59.00). Al guardar, la venta entra en negativo y resta en el resumen.
    - **La factura en USD.** En la F002-3, «Agregar»: moneda USD y tipo de cambio `3.752`, base `100.00`, IGV `18.00`, total `118.00`. Antes de guardar, la vista «Se guardará en soles» muestra 375.20 de base, 67.54 de IGV y 442.74 de total. Se guarda así, en soles, sin perder decimales.
    - **Sin permiso.** Entra con un usuario de rol Lectura asignado al cliente: ves la tarjeta y el último cruce, pero no «Cruzar con SOL» ni «Agregar».
    - **Clave rechazada.** Con la clave SOL guardada como `clave-errada`, «Cruzar con SOL» termina en «No se pudo cruzar con SOL. Inténtalo de nuevo.» y no cambia nada. <!-- VERIFICAR: el mensaje exacto que ve el usuario cuando SOL rechaza la clave (el trabajo falla, y 409 credencial_invalida solo aplica si la credencial ya estaba marcada inválida) -->
    - Para repetir, quita las ventas «Manual» que agregaste («Quitar») y vuelve a cruzar: las ventas quitadas reaparecen como faltantes.
14. **Importar (opcional, solo en desarrollo).** Si ya agregaste la F002-3 desde el cruce (paso 13), quítala antes: el archivo trae esa misma factura. Guarda este texto como `ventas.csv`:

    ```text
    tipo,serie,numero,tipoDocContraparte,docContraparte,fechaEmision,moneda,tipoCambio,baseGravada,igv,exonerada,inafecta,isc,icbper,otros,total
    03,B001,293,,-,2026-10-21,PEN,,40.00,7.20,0.00,0.00,0.00,0.00,0.00,47.20
    03,B001,294,,-,2026-10-22,PEN,,10.00,1.80,0.00,0.00,0.00,0.00,0.00,12.00
    01,F002,3,6,20700000096,2026-10-23,USD,,100.00,18.00,0.00,0.00,0.00,0.00,0.00,118.00
    ```

    En «Importar propuesta» elige el archivo y «Revisar archivo». Debes ver «Filas válidas: 3», «Filas con error: 0» y «Filas con advertencia: 2»: la fila 3 dice «El total no cuadra con la suma de los componentes; se guardará tal cual.» y la fila 4 «Falta el tipo de cambio de la venta en USD; no se incluirá en el resumen.». «Confirmar importación» da «3 nuevos, 0 difieren». La vista previa muestra además el aviso de que los montos del archivo se toman en soles. En la grilla, la B001-294 sale «No cuadra». Si importas el mismo archivo otra vez: «0 nuevos, 0 difieren».

15. **Importar el archivo real del SIRE.** Usa `fixtures/sire/http/ventas-propuesta-202610.txt`, un TXT con el formato del portal (40 columnas separadas por `|`) del contribuyente de prueba, periodo `202610`. A diferencia del paso 14, este formato funciona **en cualquier entorno**. Hazlo en un periodo sin ventas (por ejemplo antes del paso 1); si ya hay ventas, rige la regla complementaria y verás «difieren» en lo que no coincida.
    - En «Importar propuesta», elige el archivo y «Revisar archivo»: «Filas válidas: 8» y «Filas con error: 0». «Confirmar importación» da «8 nuevos, 0 difieren».
    - En la grilla verás las boletas B001-290 y B001-292 (y «Falta B001-291» en la correlatividad), las facturas F001-10, F001-11, F001-12 y F001-13, la F002-1 en USD con «T. cambio» 3.300 y sus montos en soles, y la nota de crédito `07` F001-1 con montos negativos.
    - **El mismo archivo en ZIP.** Comprime el TXT en un `.zip` y súbelo: debe dar las mismas 8 filas; si ya importaste el TXT, «0 nuevos, 0 difieren».
    - **Otro orden de columnas.** `fixtures/sire/http/ventas-propuesta-202610-permutado.txt` trae las mismas columnas en otro orden y da lo mismo.
    - **Rechazos.** `ventas-propuesta-202610-ruc-ajeno.txt` y `ventas-propuesta-202610-periodo-ajeno.txt` muestran «El archivo no corresponde a este cliente o a este periodo…» y no dejan guardar nada; `ventas-propuesta-202610-columna-faltante.txt` muestra «Al archivo le faltan columnas del archivo del SIRE…».

16. **Excluir una venta válida y ver el aviso de la nota.** En la grilla, busca la F001-10, que no tiene error, y haz clic en «Excluir». El diálogo avisa: «F001-1 modifica a F001-10, que vas a excluir. Revisa si también va excluida.». Escribe el motivo «Prueba del aviso de notas» y haz clic en «Confirmar». Verás «Venta excluida del archivo.», la fila F001-10 con «Excluida», y el total del resumen baja 200.00 de base, 36.00 de IGV y 236.00 de total. En «Generar archivo», «Avisos» muestra «F001-1 · Nota de una venta excluida · Modifica a F001-10, que excluiste. Revisa si también va excluida.». Ese aviso no impide generar.
17. **Excel.** Antes de restaurar, haz clic en «Exportar a Excel» y abre `ventas-202610.xlsx`. En la hoja «Excluidas» está la F001-10 con el motivo «Prueba del aviso de notas»; en «Ventas», no. Después restáurala: «Restaurar» → «Confirmar»: «Venta restaurada.». El resumen vuelve a como estaba antes del paso 16.
18. **Corregir montos.** Usa las ventas de la descarga del paso 1. En la F001-11 (300.00 de base y 54.00 de IGV), «Más» → «Corregir montos». Escribe «Base gravada» `320.00` e «IGV» `57.70`: sale «57.70 no es 18 % ni 10.5 % de 320.00». No impide guardar. Cambia el IGV a `57.60`: el texto rojo desaparece y «Total nuevo» dice 377.60. Pulsa «Guardar»: «Venta corregida.». La fila muestra «Corregida» y, en el resumen, la fila 01 sube 20.00 de base, 3.60 de IGV y 23.60 de total.
19. **Historial.** En la F001-11, «Más» → «Historial»: la «Versión 1» · «Original» dice «SIRE», con base 300.00, IGV 54.00 y total 354.00; la «Versión 2» · «Corrección» lleva tu nombre y «Base gravada: 300.00 → 320.00», «IGV: 54.00 → 57.60» y «Total: 354.00 → 377.60». Pulsa «Cerrar».
20. **Volver al original.** En la F001-11, «Más» → «Volver al original» → «Confirmar»: «Venta devuelta al original.». Se quita «Corregida» y el resumen vuelve a como estaba. El «Historial» tiene ahora 3 versiones.
21. **Poner en 0.00, con nota.** En la F001-10, «Más» → «Poner en 0.00». Debe salir «Esta venta tiene notas vigentes: F001-1. Seguirán sumando aunque la venta quede en 0.00. Revisa si también están de baja.». Pulsa «Confirmar»: «Venta puesta en 0.00.». La F001-10 queda en 0.00 y con «Corregida»; en el resumen la fila 01 baja 200.00 de base, 36.00 de IGV y 236.00 de total. La F001-1 sigue en -59.00.
22. **El previo y el Excel.** Abre «Generar archivo»: en «Resumen de cambios del archivo», «Modificadas» dice 1 (la F001-10; la F001-11 ya volvió al original). En el Excel, la columna «Versión» dice 2 en la F001-10, 3 en la F001-11 y 1 en las demás de la descarga.
23. **Volver a descargar.** Pulsa «Descargar»: «0 nuevos, 0 difieren». La F001-10 sigue en 0.00.
24. **Avisos sin guardar.** En la F001-1 (nota de crédito), «Corregir montos», base `50.00` e IGV `9.00`: sale «Una nota de crédito va con montos negativos: en positivo suma en vez de restar.». Pulsa «Cancelar». En la F001-11, base `-300.00` e IGV `-54.00`: sale «Un comprobante que no es nota de crédito lleva montos positivos: en negativo resta ventas e IGV.». Pulsa «Cancelar».
25. **Dólares.** En la F002-1, el menú «Más» trae «Corregir montos», «Poner en 0.00» e «Historial». Abre «Corregir montos»: dice «Escribe los montos en soles (S/), como los declara el archivo. El comprobante está en dólares, tipo de cambio 3.300: la moneda y el tipo de cambio no cambian.». Pulsa «Cancelar». En la F002-2, sin tipo de cambio, no sale «Corregir montos».
26. **Dejarlo como estaba.** En la F001-10, «Más» → «Volver al original» → «Confirmar».
27. **Exportación, IVAP y descuentos.** Usa `fixtures/sire/http/ventas-propuesta-202610-060.txt`, en un periodo sin ventas (como en el paso 15). Importa el archivo: «Filas válidas: 5» y «5 nuevos, 0 difieren».
    - En «Resumen» aparecen las columnas nuevas: base gravada 1000.00 e IGV 180.00 en la fila 01, con exportación 2000.00, base IVAP 500.00 e IVAP 20.00; dscto. base -100.00 y dscto. IGV -18.00 en la fila 07. El total es 3882.00.
    - La F001-2 es una exportación sin cliente. En su lupa, «Otros datos del SIRE» dice «1,950.00» en «Valor FOB embarcado».
    - La FC01-1 es una nota de un periodo anterior (modifica una factura de septiembre). En el archivo generado lleva -100.00 en el campo 16, -18.00 en el 18 y 0.00 en el 15 y el 17.

**Para ver los errores de descarga** (los «centinelas» del simulador, módulo 06):

- Sin credencial SIRE guardada, «Descargar» responde «Primero guarda la credencial.».
- Con un cliente cuyo RUC termine en **9** (por ejemplo `20700000029`) y su credencial guardada: «La descarga falló: Credencial inválida», con «Reintentar». La credencial SIRE del cliente pasa a «Inválida».
- Con RUC terminado en **8** (`20700000088`): «La descarga falló: Datos inválidos». Con RUC terminado en **7** (`20700000037`): el trabajo se reintenta solo y, en alrededor de medio minuto, termina en «La descarga falló: SUNAT no responde».

En los tres casos no se guarda ninguna venta.

## Problemas frecuentes

| Síntoma | Causa | Solución |
|---|---|---|
| No veo «Descargar» ni «Importar propuesta». | Tu rol no tiene `sire.descargar`, o el cliente está archivado. | Pide el rol adecuado o reactiva el cliente. |
| «Descargar» está gris. | El periodo es inválido, hay una descarga en curso o el periodo está revisado/generado. | Revisa el periodo; pasa el ratón para ver el motivo. |
| La descarga se queda «En cola». | El worker no está corriendo. | Revisa que el worker esté levantado (módulo 01). |
| Agregué una venta y el total «no cuadra». | El total debe ser la suma exacta de los doce montos. | Suma base, dscto. base, IGV, dscto. IGV, exportación, exonerada, inafecta, ISC, base IVAP, IVAP, ICBPER y otros. |
| No veo las columnas de exportación, IVAP o descuentos. | En la grilla y el resumen salen solo si alguna venta del periodo tiene un monto distinto de 0.00. | Es lo esperado. El Excel las lleva siempre. |
| Tras una actualización, corregir montos da «Revisa los datos: la solicitud no es válida.». | La pestaña estaba abierta desde antes y envía menos montos. | Recarga la página. |
| No veo «Excluir» en una venta. | Solo aparece en las ventas del SIRE que no están excluidas. Las agregadas a mano no se excluyen: se quitan con «Quitar». | Revisa que la venta sea del SIRE y que tu rol tenga `sire.clasificar`. |
| El Excel no tiene los filtros que puse en la grilla. | Es lo esperado: el Excel es el periodo entero, sin filtros. | Filtra dentro de Excel si lo necesitas. |
| Una venta USD no aparece en el resumen. | No tiene tipo de cambio. | Corrígela en origen y descarga de nuevo, o exclúyela para generar. |
| «Generar archivo» dice «Falta confirmar si los montos están en soles». | Hay una venta agregada en dólares que aún no confirmaste. | En la grilla, busca la marca «Por confirmar», abre «Más» y elige «Convertir a soles» o «Ya están en soles». Después vuelve a generar. |
| Volví a descargar y una venta sigue con el valor viejo. | La descarga complementaria nunca pisa lo existente. | Revisa «Diferencias de la última descarga» y decide. Si el valor nuevo es el correcto, usa «Más» → «Corregir montos» (en una venta en dólares, escribe los montos en soles). |
| En «Más» no veo «Corregir montos». | La venta está excluida, está «Por confirmar» (en su lugar sale «Convertir a soles»), es en dólares sin tipo de cambio, tu rol no tiene `sire.clasificar` o el cliente está archivado. | Ver «Lo que no se puede corregir». |
| Las opciones de «Más» están apagadas. | El periodo está generado, enviado a SUNAT, o revisado y no tienes `sire.aprobar_generar`. | Lee el aviso amarillo y reabre el periodo si corresponde. «Historial» sí funciona. |
| «Guardar» está apagado en «Corregir montos». | No cambiaste ningún monto, hay un monto mal escrito o todavía está calculando. | Cambia el monto, corrígelo o espera un momento. |
| Aparece «Corregida» y yo no escribí montos. | La venta se puso en 0.00. | «Más» → «Historial» dice quién y cuándo. «Volver al original» la deja como llegó. |
| El botón «Datos SUNAT» está gris. | El periodo está generado, o revisado y no tienes `sire.aprobar_generar`. | Pasa el ratón para ver el motivo; reabre el periodo si corresponde. |
| No veo «Datos SUNAT». | Tu rol no tiene `sire.clasificar` (Lectura). | Pide a un Asistente, Contador, Administrador o Dueño que lo complete. |
| Volví a descargar y un dato para SUNAT que había borrado reapareció. | La descarga completa los datos vacíos con lo que trae SUNAT. | Vuelve a borrarlo, o corrígelo en origen. |
| Al importar el TXT del portal sale «El archivo no corresponde a este cliente o a este periodo…». | El archivo es de otro RUC o de otro periodo que los de la pantalla (basta una fila). | Revisa el cliente y el periodo escritos y descarga del portal el archivo correcto. |
| Importo y sale «Al archivo le faltan columnas…». | Se editó el archivo, o es el de compras. | Descárgalo de nuevo del portal y súbelo sin abrirlo. |
| Descargo o importo y sale «La propuesta trae comprobantes agrupados por rango…». | Alguna fila trae «Nro Final (Rango)». | Hoy ese periodo no se puede traer; ContApp no maneja rangos. |
| Importo mi CSV o Excel de ContApp y sale «Este formato solo existe para pruebas…». | Ese formato solo existe en desarrollo y pruebas. | Importa el archivo del portal SIRE. |
| Mi TXT del portal da «El archivo no es válido…». | Se guardó de nuevo en otra codificación (por ejemplo «Unicode») o el ZIP está dañado. | Descárgalo otra vez y súbelo sin guardarlo. |
| La lupa no ofrece «Subir XML». | Ya hay un XML subido o real, el tipo no admite XML (`01`, `03`, `07` y `08` sí), no tienes `sire.clasificar` o el cliente está archivado. | Revisa el tipo y tu rol. Un XML subido no se reemplaza. |
| Subí el XML y salió «El XML no corresponde a este comprobante…». | El XML es de otro comprobante: no coincide el RUC del emisor, el tipo, la serie, el número o el receptor. | Sube el XML correcto. El mensaje dice qué campos no coinciden. |
| No veo «Cruzar con SOL». | Tu rol no tiene `sire.descargar`, el cliente está archivado o el periodo escrito es inválido. | Pide el rol adecuado o corrige el periodo. |
| Cruzo y no sale ningún faltante. | Todo lo emitido en SOL ya está en la propuesta (o lo agregaste después), o solo hay anulados. | Es lo esperado: lee «Todo lo emitido en SOL está en la propuesta». |
| Agregué la venta y sigue saliendo en «Emitidos en SOL…». | Estás viendo un cruce anterior sin recargar. | Recarga la pantalla: la lista se compara siempre con las ventas de ahora. |
| Un comprobante que veo en SOL no sale como faltante. | Ya lo tienes en la propuesta (del SIRE, a mano o excluido), o SOL lo marca como anulado. | Búscalo en la grilla; si es anulado, mira «Anulados en SOL». |
| «Agregar» desde el cruce me da error de periodo. | El periodo está revisado o generado. | Pide que lo reabran (módulo 10). |

## Comprueba lo aprendido

1. Volviste a descargar octubre y SUNAT trae la B001-290 con otro total. ¿Qué pasa con la que ya tenías?
2. Tienes B001-290 y B001-292 y sabes que la 291 se anuló. ¿Qué haces para que deje de alertar?
3. Un asistente intenta agregar una venta, pero el periodo está revisado. ¿Qué ve y quién puede hacerlo?
4. La F002-2 está en USD sin tipo de cambio y no te deja generar el archivo. ¿Puedes editarla? ¿Qué opciones tienes?
5. ¿Por qué el total del resumen de prueba tiene 10 ventas si la grilla muestra 11?
6. Subiste a la lupa de la B001-292 el XML de la B001-290. ¿Qué pasa y por qué?
7. El cruce con SOL lista la F001-5 (nota de crédito) y la F001-20 como anulada. ¿Qué puedes hacer con cada una?
8. Cruzaste, agregaste la B001-291 y no volviste a cruzar. ¿Sigue en la lista de faltantes? ¿Con qué origen quedó la venta?
9. El previo del archivo dice «Falta el nombre del cliente» en una factura. ¿Cómo lo corriges, y qué otro camino hay si el periodo es de antes del formato oficial?
10. Vas a excluir la F001-10, que es una venta válida, y el diálogo te avisa de una nota de crédito que la modifica. ¿El aviso bloquea algo? ¿Qué pasa con el IGV del archivo?
11. Una factura del mes está anulada. ¿La excluyes?
12. Corregiste una venta y vuelves a descargar. ¿Se pierde tu corrección?
13. Una factura de exportación llega sin cliente. ¿Impide generar el archivo?

<details>
<summary>Soluciones</summary>

1. No cambia. La descarga la cuenta en «difieren» y la lista en «Diferencias de la última descarga» con el «Valor del SIRE». Tú decides qué hacer.
2. En «Falta B001-291», «Justificar» con un comentario como «Boleta anulada». Queda «Justificado» y deja de contar en «Saltos por revisar».
3. Los botones están deshabilitados y ve «El periodo está revisado: solo quien puede aprobar y generar modifica las ventas.». Puede hacerlo quien tiene `sire.aprobar_generar` (Contador, Administrador o Dueño), o se reabre el periodo.
4. No: sin tipo de cambio no se corrige aquí, y ponerla en 0.00 no quita el error del tipo de cambio. La corrección de fondo se hace en el sistema de facturación. Para generar ya, puedes excluirla con un motivo y restaurarla después.
5. Porque la F002-2 está en USD sin tipo de cambio: no se puede convertir a soles, así que no se suma y aparece el aviso.
6. No se guarda. ContApp responde «El XML no corresponde a este comprobante…» y nombra el campo que no coincide, aquí el número. Solo acepta el XML con el mismo emisor, tipo, serie y número.
7. La F001-5 tiene «Agregar»: abre el formulario prellenado, con los montos en negativo, y se guarda como venta «Manual». La F001-20 es solo informativa: SOL la marca como anulada y no se puede agregar.
8. No, ya salió de la lista: el cruce se compara con las ventas actuales sin volver a cruzar. Quedó con origen «Manual», aunque el dato viniera de SOL.
9. En la fila de la factura, «Datos SUNAT», escribe el «Nombre o razón social del cliente» y «Guardar». El otro camino es volver a descargar o importar la propuesta: ContApp completa los datos que estaban vacíos con lo que trae SUNAT.
10. Sí baja el IGV del archivo: al excluir F001-10 salen 200.00 de base y 36.00 de IGV. El aviso no bloquea: solo te pide revisar si la nota F001-1 también debe salir. Por eso el motivo y el aviso importan.
11. No. Debe ir en el archivo en 0.00: «Más» → «Poner en 0.00». Si una nota la modifica, el diálogo te lo avisa.
12. No. La descarga compara con lo que llegó la primera vez y no pisa lo corregido. Si SUNAT trae otro valor, sale en «Diferencias de la última descarga».
13. No. Con exportación mayor que 0, el documento y el nombre del cliente son opcionales. Una factura sin exportación sí los pide.

</details>

## Para saber más

- Curso técnico: [11 · Ventas y correlatividad](../curso/11-ventas-y-correlatividad.md) · [10 · Prevalidación y archivo SIRE](../curso/10-prevalidacion-y-archivo-sire.md)
- Specs: [`docs/specs/013-ventas/spec.md`](../specs/013-ventas/spec.md) · [`docs/specs/012b-generar-archivo/spec.md`](../specs/012b-generar-archivo/spec.md) (estado del periodo y excluir ventas, D5 y D12) · [`docs/specs/034-lupa-ventas/spec.md`](../specs/034-lupa-ventas/spec.md) (lupa de ventas) · [`docs/specs/035-cruce-emitidos-sol/spec.md`](../specs/035-cruce-emitidos-sol/spec.md) (cruce con SOL) · [`docs/specs/044-importar-archivo-sire/spec.md`](../specs/044-importar-archivo-sire/spec.md) (importar el archivo real del SIRE)
- Spec 059 (excluir cualquier venta, Excel, aviso de notas y corrección de montos): [`docs/specs/059-ventas-corregir-excluir-exportar/spec.md`](../specs/059-ventas-corregir-excluir-exportar/spec.md).
- Spec 060 (exportación, IVAP y descuentos en ventas): [`docs/specs/060-exportaciones-ivap-descuentos/spec.md`](../specs/060-exportaciones-ivap-descuentos/spec.md).
- Spec 072 (montos en soles de las ventas en dólares): [`docs/specs/072-montos-usd-soles/spec.md`](../specs/072-montos-usd-soles/spec.md).
- Requisitos: RF-050, RF-051, RF-052, RF-053, RF-055, RF-056, RF-071 (ventas) · RF-054 (cruce con SOL) · RF-178 (excluir cualquier venta, Excel y corregir montos) · RF-179 (exportación, IVAP y descuentos) · RF-051 (formato real de SUNAT) · RF-090 a RF-093, RF-096, RF-098, RF-099 (lupa de ventas) · HU-11, HU-12, HU-13, HU-20, HU-22.
- La lupa y el XML, con más detalle: [09 · La lupa y el XML](09-lupa-y-xml.md).
- Siguiente paso: [08 · Compras (RCE)](08-compras.md). Para generar el archivo de ventas: [10 · Generar el archivo SIRE](10-generar-archivo.md).
