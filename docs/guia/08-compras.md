# 08 · Compras (RCE)

> Anterior: [07 · Ventas (RVIE)](07-ventas.md) · Siguiente: [09 · La lupa y el XML](09-lupa-y-xml.md) · Índice: [00-indice.md](00-indice.md)

Al terminar este módulo vas a poder traer las compras de un periodo (descargándolas o importándolas desde el archivo del portal SIRE), revisarlas en una grilla tipo Excel, corregir montos con el teclado viendo el cuadre en vivo, clasificar, aplicar las sugerencias de las reglas, excluir lo que no es deducible, agregar compras que faltan, deshacer y exportar a Excel. Cómo hacer que ContApp recuerde la clasificación de un proveedor está en el [módulo 13](13-reglas-aprendidas.md).

## Para qué sirve

La propuesta del Registro de Compras Electrónico (RCE) que arma SUNAT casi nunca está lista para aceptarse tal cual. Los errores típicos que corrige un contador cada mes:

- Un **ISC registrado como base gravada** (el caso «San Juan»: una base de 770.00 con IGV 0.00).
- Una **compra mixta** con todo en base gravada, aunque una parte no está gravada (21.48 de base con 1.61 de IGV, cuando el 18 % de 21.48 sería 3.87).
- **Redondeos** que hacen que la suma de columnas no dé el total.
- **Proveedores nuevos** que hay que clasificar (¿crédito fiscal en DG, DGNG o DNG?).
- **Gastos personales** que no deben entrar al registro (unas zapatillas).

La pantalla **Compras** reúne todo eso. Es una hoja de cálculo con reglas de contador: cada fila muestra sus alertas, te propone la corrección y tú decides. Nada se aplica solo, y la propuesta original de SUNAT nunca se modifica: cada cambio crea una versión nueva de la fila, así que siempre puedes ver qué había antes y deshacer.

Se usa una vez por periodo y por cliente, después de descargar la propuesta y antes de generar el archivo de reemplazo (módulo 10).

## Quién puede usarlo

Los permisos salen de `packages/shared/src/acceso/roles.ts`. Dueño y Administrador ven todos los clientes; los demás roles, solo los asignados.

| Rol | Qué puede hacer en Compras |
|---|---|
| Dueño, Administrador | Todo, en todos los clientes (descargar e importar incluidos). |
| Contador | Todo en sus clientes: descargar, importar, editar, corregir fecha y tipo de cambio, clasificar, aceptar sugerencias, excluir, agregar, deshacer, marcar revisado, **reabrir** y seguir editando un periodo **revisado**. También «Recordar» la clasificación de un proveedor ([módulo 13](13-reglas-aprendidas.md)). |
| Asistente | Descargar, importar, editar, corregir fecha y tipo de cambio, clasificar, aceptar, excluir, restaurar, agregar, descartar, deshacer y marcar revisado, solo con el periodo **abierto**. No ve el aviso «Recordar». |
| Lectura | Ver la grilla, filtrar, abrir el «Historial», ver el resumen y «Exportar a Excel». No ve «Acciones» ni puede editar; arriba aparece «No tienes permiso para modificar las compras.». |

| Permiso | Para qué |
|---|---|
| `clientes.ver` | Abrir la pantalla, ver, filtrar, ver los totales al pie, «Historial» y «Exportar a Excel». Sin él: «No tienes permiso para ver las compras de este cliente.». |
| `sire.descargar` | Botón «Descargar» y enlace «Importar propuesta». |
| `sire.clasificar` | Editar celdas, «Acciones» (clasificar, aceptar sugerencias, «Corregir fecha y tipo de cambio», «Editar datos para SUNAT», excluir, restaurar, descartar), acciones sobre la selección, «Agregar compra», «Deshacer», «Rehacer» y «Marcar como revisado». |
| `sire.aprobar_generar` | «Reabrir», modificar un periodo revisado y generar el archivo. |
| `reglas.gestionar` | El aviso «¿Recordar para este proveedor en este cliente?» al clasificar ([módulo 13](13-reglas-aprendidas.md)). |

## Antes de empezar

- Entorno levantado ([01](01-preparar-entorno.md)), sesión iniciada ([02](02-entrar-a-contapp.md)), cliente `20700000002` creado ([05](05-clientes.md)) y su credencial SIRE guardada con una clave inventada ([06](06-credenciales-y-trabajos.md)).
- Mejor una pantalla de al menos 1366 px de ancho: la grilla tiene muchas columnas. En un celular también se puede usar: la grilla se desplaza hacia los lados y «Generar archivo» queda fijo abajo (ver «Qué ves en pantalla»).
- Cómo llegar: «Clientes» → el cliente → enlace «Compras» del encabezado de su ficha. Desde Ventas, botón «Compras» del encabezado.

## Paso a paso

### Descargar la propuesta

1. Escribe el periodo en «Periodo (AAAAMM)», por ejemplo `202610`.
2. Haz clic en «Descargar». Verás «En cola · posición N» y luego «Descargando la propuesta…». El enlace «Ver en el panel de trabajos» lleva a `/trabajos`.
3. Espera. La grilla se carga sola al terminar.

**Resultado esperado:** «5 nuevas, 0 distintas», «Última descarga: <fecha>» y la grilla con las compras. Si falla: «La descarga falló: <motivo>» y «Reintentar». Volver a descargar **complementa**, como en ventas: agrega solo las compras nuevas, no toca las que ya trabajaste y lista las que llegaron con otros valores en «Diferencias de la última descarga» (comprobante, «Origen guardado» y «Valor del SIRE»). Si ya corregiste la fecha o el tipo de cambio de una compra, la descarga tampoco la pisa: sigue con tu corrección y no la cuenta como distinta. Ver el [módulo 07](07-ventas.md#volver-a-descargar-descarga-complementaria).

### Importar la propuesta desde un archivo

Sirve cuando tienes la propuesta de compras en un archivo en vez de descargarla con «Descargar». Es el archivo que baja el contador del portal SIRE: la propuesta de compras del RUC y del periodo que vas a revisar. Súbelo **tal como lo entrega el portal**, el TXT o el ZIP que lo contiene, sin abrirlo ni volver a guardarlo desde Excel o el Bloc de notas. A diferencia de ventas, aquí **no se guarda en el momento**: la importación corre como un trabajo en cola, igual que la descarga.

1. En la pantalla **Compras**, con el periodo escrito, haz clic en «Importar propuesta» (junto al periodo). Se abre «Importar propuesta de compras» con el periodo ya puesto. Si cambias el periodo, la vista previa se descarta.
2. Elige el archivo en «Archivo del SIRE (.txt o .zip)».
3. Haz clic en «Revisar archivo». Verás «Filas válidas: N», «Filas con error: N» y la tabla «Fila | Estado | Motivos», con el estado «Válida» o «Con error». Una fila ilegible dice «La fila no tiene el formato del archivo del SIRE.». Si pasan de 200 las válidas, la lista omite algunas y lo avisa; las filas con error se muestran siempre todas.
4. Si hay filas con error, corrige el archivo (mejor: descárgalo de nuevo del portal) y vuelve a elegirlo. La importación es **todo o nada**: «Corrige las filas con error: si alguna falla no se guarda nada.».
5. Haz clic en «Confirmar importación». Para descartar, «Cancelar».
6. Verás «La importación quedó en cola. Cuando termine verás las compras del periodo.» y el enlace «Ver compras del periodo».
7. El trabajo se ve en **«Trabajos»** (menú, `/trabajos`) con el nombre `sire.propuesta.importar`: «En cola», «Ejecutando» y «Completado» (o «Con error» con su motivo). Mientras está en cola puedes «Cancelar» desde ahí.

**Resultado esperado:** al completarse, las compras aparecen en la grilla de «Ver compras del periodo» con **las mismas alertas y sugerencias que una descarga** del mismo contenido (R-ISC, R-MIX, R-NEW, R-GP…, ver [«Entender los hallazgos de las reglas»](#entender-los-hallazgos-de-las-reglas)), las clasificaciones de las reglas aprendidas y las marcas de gasto no deducible. También se piden los XML, igual que tras una descarga. Es el mismo camino que la descarga: las compras que ya tenías no se pisan (complemento) y la propuesta queda registrada como importada. La auditoría guarda que importaste, sin montos ni contenido del archivo.

**Qué acepta y qué rechaza.** Es el mismo lector de la descarga, así que ve lo mismo que en [ventas](07-ventas.md#importar-la-propuesta-desde-un-archivo-txt-o-zip-del-sire):

- Las columnas se leen **por nombre**: otro orden se acepta; si falta una, se rechaza entero con «Al archivo le faltan columnas del archivo del SIRE. Descárgalo de nuevo del portal sin modificarlo.» (también si subiste el de ventas).
- **Solo del cliente y del periodo elegidos:** si una sola fila trae otro RUC u otro periodo, se rechaza todo con «El archivo no corresponde a este cliente o a este periodo. Descarga del portal SIRE el archivo del RUC y del periodo elegidos.».
- Una fila con un monto en «IMB», o con un número en «Nro Final (Rango)», se rechaza con «El archivo trae importes o datos en la columna «IMB», que ContApp aún no maneja en compras. No se importó nada.» (o con «Nro Final (Rango)», la que sea). Si la columna no se puede nombrar, dice «El archivo trae importes o datos en una columna que ContApp aún no maneja en compras. No se importó nada.». La exportación, el IVAP y los descuentos sí se admiten en [ventas](07-ventas.md#exportación-ivap-y-descuentos).
- UTF-8, como lo baja el portal. Otra codificación o un ZIP dañado: «El archivo no es válido. Usa el TXT o el ZIP tal como lo descargaste del portal SIRE (en desarrollo también sirve el .xlsx o .csv del formato de ContApp).». Aquí el CSV o Excel de ContApp **no se importa**: el formato provisional es solo de ventas.
- Topes: **8 MB** por archivo, **16 MiB** ya descomprimido y **20.000 filas**: «El archivo supera el tamaño permitido.» o «La propuesta supera las 20.000 filas permitidas.».

**Quién y cuándo.** Hace falta `sire.descargar` (el enlace no aparece sin él) y las mismas condiciones que descargar: el cliente **no está archivado** («El cliente está archivado: las compras son de solo lectura.») y el periodo **no está generado** («El periodo ya está generado: reábrelo para modificarlo.»; en un periodo revisado, solo con `sire.aprobar_generar`: «El periodo está revisado: solo quien puede aprobar y generar lo modifica.»). Un cliente de otro estudio o que no tienes asignado responde «No se encontró lo que buscas.».

**Qué pasa con tu archivo.** Al confirmar se guarda **temporalmente** en un área privada de tu estudio y del cliente, y se borra al terminar el trabajo, si falla, si lo cancelas y al eliminar el cliente. No va a logs, a la auditoría ni a ninguna respuesta. Si el trabajo falla, hay que volver a subir el archivo.

### Recorrer la grilla, filtrar y buscar

1. Arriba de la grilla elige la vista: «Con IGV» (la de entrada), «Sin IGV» o «Excluidas». Una compra va a «Sin IGV» cuando la suma de sus tres IGV es 0.00.
2. Marca «Con alertas» para ver solo las filas con hallazgos, «Proveedor nuevo» para las de proveedores sin historial en el cliente, «Según historial» para las que ContApp clasificó sola con una regla aprendida, o «DNG por perfil del cliente» para las que tienen la sugerencia del modo estándar R-STD ([módulo 13](13-reglas-aprendidas.md)).
3. En «Buscar por RUC, razón social o serie-número» escribe, por ejemplo, `CALZADO`, `20700000061` o `F001-2056`. Busca solo al dejar de teclear; Enter busca de inmediato.
4. Muévete con el teclado: flechas, Tab y Shift+Tab, Re Pág / Av Pág, Inicio y Fin (con Ctrl, a la primera o la última celda). La barra espaciadora marca o desmarca la fila.

**Resultado esperado:** el contador debajo de los filtros dice «N compras cargadas», o «Ninguna compra coincide con los filtros.». Los filtros piden los datos al servidor: con miles de filas, la grilla se puede usar desde el primer bloque mientras dice «Cargando…».

### Ordenar la grilla y elegir las columnas

1. **Ordenar:** haz clic en el encabezado de una columna, por ejemplo «Total» o «Proveedor». La primera vez ordena de forma ascendente; si ya ordenas por esa columna, otro clic invierte el sentido. También puedes usar las listas «Ordenar por» y «Sentido» (Ascendente o Descendente), encima de la grilla.
2. **Columnas:** haz clic en «Columnas» y marca o desmarca cada casilla. Para cerrar la lista, pulsa Esc o haz clic fuera. «Tipo de cambio», «Glosa» y «Origen» vienen ocultas al empezar.

**Resultado esperado:** el servidor ordena todo lo filtrado, aunque la grilla siga cargando. Cada sección («Con IGV», «Sin IGV» y «Excluidas») se ordena por dentro y no se mezcla con las demás. Las celdas vacías van al final, en los dos sentidos. Una compra «Por confirmar» se ordena por su monto guardado, en dólares. Si tienes una fila abierta para editar, primero se guarda; si no se puede, no se ordena y la fila queda a la vista. Las columnas que elegiste se recuerdan **en este navegador**. Ordenar u ocultar columnas no cambia ningún dato.

### Editar una fila con el teclado (cuadre en vivo)

1. Ubícate en una celda de monto (por ejemplo «Base DG» de F001-3064) y pulsa Enter o F2, o haz doble clic.
2. Escribe el monto nuevo. Tab pasa a la siguiente celda de monto **sin guardar**.
3. Debajo de la grilla aparece «Editando F001-3064 · Total …»: el total se recalcula al instante. Unos 300 ms después de dejar de teclear, ContApp revisa el cuadre y marca en rojo la celda que no cuadra, con su explicación (por ejemplo «IGV DG: 18.00 no es 18 % ni 10.5 % de 200.00 (No cuadra)»).
4. Para guardar, pulsa Enter, o una flecha arriba/abajo para guardar y pasar a otra fila. Se envía **una sola** corrección con todas las celdas que cambiaste. Esc descarta todo.

**Resultado esperado:** «Cambios guardados.» y el resumen se actualiza. Un descuadre no impide guardar: se guarda y queda señalado (lo que bloquea es la prevalidación del módulo 10). El total no se edita: siempre es la suma de las 10 columnas.

### Clasificar una compra

1. En la fila, haz clic en «Acciones» (columna de la derecha).
2. Elige «Clasificar como DG», «Clasificar como DGNG» o «Clasificar como DNG».

**Resultado esperado:** «Compra clasificada.». El servidor mueve la base y el IGV al casillero elegido y la columna «Destino» pasa de «Por clasificar» a «Clasificada». Si el proveedor era nuevo, su alerta R-NEW desaparece.

Si tienes el permiso `reglas.gestionar`, abajo a la izquierda aparece además el aviso «¿Recordar para este proveedor en este cliente?» con el proveedor, el destino y el botón «Recordar» (o Alt+R). No toma el foco ni corta tu trabajo con el teclado, y se oculta solo a los 10 segundos. Si lo aceptas, las compras de ese proveedor que lleguen en las próximas descargas vendrán ya clasificadas. El detalle está en el [módulo 13](13-reglas-aprendidas.md).

### Entender los hallazgos de las reglas

Cada fila con hallazgos muestra «⚠ Con alerta: R-…» en la columna «Comprobante» y la explicación con cifras en la columna «Con alerta». Lo que significan, en lenguaje de contador:

| Regla | Nombre en pantalla | Cuándo aparece | Qué te sugiere |
|---|---|---|---|
| R-ISC | «ISC en la base» | Hay base gravada con IGV 0 en un destino: lo más probable es que sea ISC mal registrado. | Mover ese monto de la base a la columna ISC. El total no cambia. |
| R-MIX | «Compra mixta» | El IGV no corresponde a ninguna tasa vigente de la base: parte de la compra no está gravada. | Separar la base en gravado (con IGV) y no gravado. Sin XML te pide el monto gravado; con XML lo trae exacto. |
| R-RED | «Redondeo» | La suma de las columnas no da el total por céntimos. | Ajustar el total a la suma (o la columna que indique el XML). |
| R-NEW | «Proveedor nuevo» | El proveedor no aparece en otros periodos de este cliente. En el primer periodo de un cliente, todos son nuevos. | Elegir el destino (DG, DGNG o DNG). |
| R-STD | «DNG por perfil» | El cliente es de la Amazonía, vende exonerado y no tiene ventas mixtas, y la compra tiene base en DG o DGNG de un proveedor sin regla aprendida. Solo en esos clientes ([módulo 13](13-reglas-aprendidas.md)). | Pasar la compra a DNG. No pide dato ni confirmación. |
| R-GP | «Glosa de gasto personal» | Posible gasto no deducible: la compra suma puntos por señales como una palabra de consumo personal en la descripción del XML (zapatilla, polo, casaca…), un rubro del proveedor ajeno al giro del cliente o una fecha feriada. Si llega al umbral, la grilla muestra el chip «Posible gasto no deducible · N puntos». Es un indicio, no una prueba ([módulo 16](16-gastos-no-deducibles.md)). | Excluir la compra del registro. Si aceptas la sugerencia, el motivo queda como «Gasto personal (R-GP): zapatilla», con la palabra que la disparó. |

Las reglas que miran el XML (R-MIX exacta, R-ISC con el ISC del XML, R-GP) dependen de que el XML haya llegado. En tu entorno de prueba, el XML simulado entra en las reglas solo si `XML_SIMULADO_EN_REGLAS=1` (así viene en `.env.example`). Con un XML en dólares, sus importes se usan en soles, convertidos con el tipo de cambio de la compra, y la sugerencia siempre pide confirmación. Ver [09 · La lupa y el XML](09-lupa-y-xml.md).

### Aplicar una sugerencia

1. En la fila, «Acciones» → «Aceptar sugerencias».
2. El diálogo lista cada hallazgo («R-MIX · Compra mixta») con su explicación y un botón «Aceptar».
3. Según la regla, pasa una de tres cosas:
   - Se aplica directo (sugerencia exacta respaldada por el XML). Nunca si el XML está en dólares: en ese caso siempre te pide confirmar.
   - Te pide confirmar: «Esta sugerencia pide tu confirmación antes de aplicarse.» seguido de la explicación. Haz clic en «Confirmar».
   - Te pide un dato: «Monto gravado (base con IGV)» (R-MIX sin XML) o «Destino de la compra» (R-NEW). Complétalo y haz clic en «Aceptar sugerencia».

**Resultado esperado:** «Sugerencia aceptada.», la fila con los montos nuevos y el resumen actualizado. Si otra persona cambió la compra, verás «Otra persona cambió esta compra. Se recargó la fila: revisa y repite.». Si la sugerencia quedó desactualizada, verás «La sugerencia quedó desactualizada y no se aplicó. Cierra esta ventana, pulsa «Volver a evaluar» en la pantalla de compras y revisa la sugerencia nueva.»; con el periodo cerrado, el aviso pide reabrirlo antes. Ver «Volver a evaluar el periodo», más abajo.

### Aplicar en bloque

1. Marca las casillas «Seleccionar …» de varias filas, o haz clic en «Seleccionar las N del filtro» (cuando la carga terminó, hasta 5.000).
2. Aparece la barra «Acciones sobre la selección» con «N seleccionadas» y los botones «Clasificar como DG», «Clasificar como DGNG», «Clasificar como DNG», «Excluir», «Restaurar», «Aceptar R-RED», «Aceptar R-STD» y «Quitar selección».
3. Elige la acción. Para «Excluir», escribe el «Motivo» una sola vez: es obligatorio y vale para todas las seleccionadas (ver «Excluir y restaurar una compra»).

**Resultado esperado:** el diálogo «Resultado de la acción masiva» con «N aplicadas» y, si hubo, «N rechazadas» y la tabla «Compras rechazadas» (comprobante y motivo, por ejemplo «Otra persona la cambió; se recargó la fila.»). Cierra con «Cerrar». En bloque **solo** se acepta R-RED, y solo la que no pide confirmación; las demás sugerencias se aceptan fila por fila. Para «aplicar a todas las del proveedor», busca su RUC y usa «Seleccionar las N del filtro». Si todas las filas que clasificaste en bloque son del mismo proveedor, aparece también el aviso «¿Recordar para este proveedor en este cliente?» ([módulo 13](13-reglas-aprendidas.md)).

### Volver a evaluar el periodo

«Volver a evaluar» revisa de nuevo las compras del periodo con las reglas de hoy. No cambia montos ni crea versiones: solo actualiza los hallazgos y las sugerencias donde cambian.

1. Con el periodo **abierto**, ve a la pantalla de compras y pulsa **«Volver a evaluar»**.
2. Mientras trabaja verás «Volviendo a evaluar las compras del periodo…».

**Resultado esperado:** «Compras evaluadas de nuevo.». Si falla: «No se pudo volver a evaluar el periodo. Inténtalo de nuevo.». El botón lo ven quienes tienen el permiso `sire.clasificar`, y solo con el periodo abierto: en un periodo generado o revisado, reábrelo antes.

**Cuándo hacerlo.** Después de una actualización de ContApp, en cada periodo abierto con compras en dólares. Una sugerencia guardada antes de la actualización no se aplica sin revisarla: al aceptarla, si ya no vale, ContApp no la aplica y pide este paso.

### Excluir y restaurar una compra

1. «Acciones» → «Excluir».
2. En el diálogo, escribe el «Motivo» (**obligatorio**: de 1 a 200 caracteres, en una sola línea; los espacios solos no cuentan), por ejemplo «Gasto personal: zapatillas», y haz clic en «Excluir».
3. Para devolverla: vista «Excluidas» → «Acciones» → «Restaurar».

Si el motivo está vacío o solo tiene espacios, el diálogo dice «Escribe el motivo de la exclusión.» y no excluye nada.

**Excluir varias a la vez.** Marca las filas, pulsa «Excluir» en la barra «Acciones sobre la selección» y escribe **un solo** «Motivo»: se guarda en cada compra seleccionada. Sin motivo, la barra no excluye ninguna.

**Resultado esperado:** «Compra excluida.»; la compra sale de la vista principal y de los totales y aparece en «Excluidas» con la marca «Excluida» y, en la columna «Estado», su motivo. Al restaurar, «Compra restaurada.». Una compra excluida no se puede editar: primero se restaura. Descartar una agregada no pide motivo.

### Agregar una compra que falta

1. Haz clic en «Agregar compra» (encima de la grilla).
2. Completa «Tipo» (viene `01`), «Serie», «Número», «Tipo de documento del proveedor» (viene `6`), «Documento del proveedor», «Razón social», «Fecha de emisión», «Moneda» (en USD el «Tipo de cambio» es obligatorio) y las columnas de monto. El «Total» se calcula en vivo.
3. Haz clic en «Agregar». («Subir XML» llena el formulario desde un XML: módulo 09.)

**Resultado esperado:** «Compra agregada.»; la fila aparece resaltada con la marca «Agregada». Si el comprobante ya existe (aunque esté excluido), verás «Ya existe en la propuesta» y el botón «Ubicar la compra existente», que te lleva a esa fila. No hay un botón «Duplicar»: cada compra se agrega con su propio formulario.

### Agregar una compra en dólares

Si la factura está en dólares, en «Moneda» elige USD: aparece «Tipo de cambio» (obligatorio) y escribes los montos **en dólares**, tal como figuran en el comprobante.

1. Completa lo de siempre y el «Tipo de cambio», con hasta 3 decimales (por ejemplo `3.750`).
2. Mira el panel **«Se guardará en soles»**: muestra los montos que se guardarán en soles y su «Total». Cada monto se convierte con ese tipo de cambio, y el total en soles es la suma de los montos convertidos, no el total en dólares multiplicado por el tipo de cambio.
3. Revísalos. El formulario dice: «Revisa estos montos en soles antes de guardar. Si no coinciden, corrige el tipo de cambio o los montos en dólares.»
4. Haz clic en «Agregar» solo cuando veas los soles. Mientras tanto dice «Calculando los montos en soles…». Si falta el tipo de cambio o un monto: «Completa el tipo de cambio y los montos para ver cuánto se guardará en soles.». Si no se pueden calcular: «No se pudieron calcular los montos en soles, así que todavía no se puede guardar. Revisa tu conexión y pulsa «Reintentar».»

**Resultado esperado:** la compra se guarda en soles, y su fila dice «TC» y «en soles». Si cambias el tipo de cambio o un monto, los soles se vuelven a calcular: hasta verlos de nuevo, dice «Todavía no se puede guardar: espera a ver los montos en soles.».

### Completar los datos para SUNAT de una compra

El archivo oficial del RCE pide datos que no son montos: la **fecha de vencimiento o de pago**, el **año de la DAM o DSI**, el **documento que modifica** (en notas de crédito y débito) y el **CAR**. ContApp los guarda al descargar o importar la propuesta, cuando SUNAT los trae, y también los puedes escribir tú. Si faltan, el previo del archivo ([módulo 10](10-generar-archivo.md)) lo avisa.

1. En la fila, haz clic en «Acciones» → «Editar datos para SUNAT».
2. Se abre «Datos para SUNAT de F001-2056» (con el comprobante de la fila). Dice: «Los pide el formato oficial de importación del SIRE según el tipo de comprobante. Si faltan, el previo del archivo lo advierte.»
3. Completa lo que el tipo pida:
   - «Fecha de vencimiento o pago»: tipo 14, 46 y 50 a 54.
   - «Año de emisión de la DAM o DSI»: tipos 50 a 54, con 4 cifras (mayor que 1981 y no posterior al año del periodo).
   - «Documento que modifica»: «Fecha del documento modificado», «Tipo del documento modificado», «Serie del documento modificado» y «Número del documento modificado», en notas de crédito y débito (07, 08, 87, 88). Se piden los cuatro o ninguno. Si el documento modificado es una DAM o DSI (tipo 50 o 52), también «Código de la dependencia aduanera (DAM)».
   - «CAR (código de archivo de registro)»: solo se **muestra**. «Lo asigna SUNAT al descargar la propuesta: no se edita.» Si la compra no lo tiene, dice «Sin CAR».
4. Haz clic en «Guardar». Si no cambiaste nada: «No hay cambios que guardar.»

**Resultado esperado:** «Datos para SUNAT guardados.»; la fila y el resumen se recargan. Vaciar un dato lo borra de la compra («Vaciar un dato lo borra de la compra.»). Si el tipo no pide ningún dato, el diálogo dice: «Este tipo de comprobante no pide datos adicionales para SUNAT.»

Quién puede: quien tiene `sire.clasificar` (Dueño, Administrador, Contador y Asistente). Con el periodo **revisado**, solo quien tiene `sire.aprobar_generar`; con el periodo **generado**, nadie hasta reabrirlo («El periodo ya está generado: reábrelo para modificarlo.»). Una compra excluida no se edita: primero se restaura. El rol Lectura no ve «Acciones».

El cambio es una edición como las demás: crea una versión nueva de la fila y queda en el «Historial». Si alguien cambió la fila mientras tenías el diálogo abierto, te avisa en vez de pisar el cambio ajeno.

**Al volver a descargar o importar.** ContApp completa **solo los datos que estaban vacíos** con lo que trae SUNAT: no pisa lo que ya tenías ni cambia montos. Si el mismo comprobante aparece varias veces con valores distintos para un dato, ese dato no se completa y lo pide el previo. Un dato que borraste a propósito puede volver en la siguiente descarga si SUNAT lo trae.

Al «Agregar compra» a mano ves la misma sección «Datos para SUNAT» con los campos que pide el tipo.

<!-- VERIFICAR: el nombre exacto del evento que deja «Editar datos para SUNAT» en el «Historial» de la fila. -->

### Corregir la fecha y el tipo de cambio

Puedes corregir la **fecha de emisión** de una compra y, si es en dólares, su **tipo de cambio**. La propuesta del SIRE no se pierde: queda como estaba y cada corrección se ve en el «Historial». Esto es solo para compras: en una venta en dólares se corrigen los montos, no la fecha ni el tipo de cambio ([módulo 07](07-ventas.md)).

1. En la fila, haz clic en «Acciones» → **«Corregir fecha y tipo de cambio»**. En una compra en soles, la opción dice **«Corregir fecha»**.
2. Se abre el diálogo con el comprobante en el título. Cambia la **«Fecha de emisión»** y, en una compra en dólares, el **«Tipo de cambio»**. Debajo de cada campo ves cómo está hoy, por ejemplo «Ahora: 27/12/2026. Hasta el fin del periodo.» o «Ahora: 3.700. De 1.000 a 9.999.».
3. Antes de guardar, el diálogo muestra la tabla **«Antes y después»**, casillero por casillero. Mientras la calcula dice «Calculando cómo quedará…». «Guardar» se activa solo cuando la tabla está al día. Si los soles se recalculan, aparece también la columna **«Dólares»**.
4. Pulsa **«Guardar»**: verás «Compra corregida.». «Cancelar» (o Esc) cierra sin guardar.

![Diálogo «Corregir fecha y tipo de cambio» con la tabla en dólares, antes y después](web/img/compras-corregir.png)

*Tipo de cambio de 3.700 a 3.750: la tabla muestra los dólares y los soles de antes y después. El campo de la fecha usa el formato de tu navegador (aquí, mes/día/año); «Ahora:» siempre va en día/mes/año.*

**Qué acepta.**

- **Fecha:** desde el 1 de enero de 2000 hasta el último día del periodo. Una fecha posterior al periodo se rechaza («Revisa los datos: la solicitud no es válida.») y no se guarda nada.
- **Tipo de cambio:** de 1.000 a 9.999, con hasta 3 decimales. `3.750` sí; `0.375`, `10.000` o `3.7501` no. Con un tipo de cambio menor de 1.000, el redondeo haría perder céntimos al volver a corregirlo.
- En una compra en soles solo se corrige la fecha.

**Qué recalcula y qué no.**

- **La fecha** no cambia el tipo de cambio ni los montos. Sí vuelve a revisar el IGV con las tasas de la nueva fecha: si ya no cuadra, aparece «El IGV ya no cuadra con las tasas de esa fecha.». Es solo un aviso: no impide guardar.
- En una compra en dólares, si cambias solo la fecha, aparece «Cambiaste la fecha: revisa el tipo de cambio.». No aparece en las notas de crédito y débito. SUNAT usa el tipo de cambio de la emisión del comprobante (en las notas, el del documento que modifican), así que revisa también el tipo de cambio.
- **El tipo de cambio** recalcula los soles, casillero por casillero: los soles divididos entre el tipo de cambio anterior dan los dólares, con 2 decimales, y esos dólares multiplicados por el tipo de cambio nuevo dan los soles. Ejemplo: la propuesta trae 370.00 de base y 66.60 de IGV con tipo de cambio 3.700 (son 100.00 y 18.00 dólares). Al corregirlo a 3.750, quedan 375.00 y 67.50, y el resumen del periodo sube 5.90 (de 436.60 a 442.50).
- Si con el tipo de cambio nuevo el IGV deja de cuadrar, aparece «Con este tipo de cambio, el IGV deja de cuadrar.». Tampoco impide guardar.
- Una compra **«Por confirmar»** o **«Por revisar»** no admite corregir el tipo de cambio: «Primero confirma si los montos están en dólares o en soles.». Su fecha sí se corrige, y sigue en su lista.
- El cuadre, el resumen, el IGV estimado, el Excel y el archivo usan la fecha y el tipo de cambio corregidos.

**Cuándo te pide elegir.** Si cambias el tipo de cambio de una compra en dólares cuyos soles cambiaste a mano o confirmaste (con «Ya están en soles» o «Dejar los soles como están») desde la última vez que se calcularon, ContApp no decide por ti: pregunta «Los soles de esta compra ya se corrigieron o confirmaron a mano. ¿Qué hacemos con ellos?». Si después deshaces esos cambios, ya no cuentan. Hasta que elijas, no se guarda nada.

- **«Recalcular los soles»**: los soles que ves se pasan a dólares con el tipo de cambio anterior y de vuelta a soles con el nuevo.
- **«Dejar los soles como están»**: los soles no cambian; solo queda el tipo de cambio nuevo.
- Ejemplo: la propuesta trae 370.00 + 66.60 con tipo de cambio 3.700, y tú cambiaste los soles a mano a 375.00 + 67.50. Al corregir el tipo de cambio a 3.750, «Recalcular los soles» da 380.06 + 68.40 (375.00 ÷ 3.700 = 101.35 dólares; 101.35 × 3.750 = 380.06), y «Dejar los soles como están» deja 375.00 + 67.50. Usa «Dejar» si tus soles a mano son los correctos.
- Después de «Dejar los soles como están» o «Ya están en soles», el siguiente cambio de tipo de cambio vuelve a preguntar. Después de «Recalcular los soles», no.

**Compra sin tipo de cambio.** Si la compra en dólares no tenía tipo de cambio, el diálogo pregunta «Esta compra no tenía tipo de cambio. ¿Qué son los montos que tiene hoy?». «Antes» muestra los montos en dólares. Elige **«Convertir a soles»** (los montos son dólares y se pasan a soles con el tipo de cambio que escribiste) o **«Ya están en soles»** (no cambian). Ejemplo: 100.00 + 18.00 en dólares con tipo de cambio 3.750: «Convertir a soles» da 375.00 + 67.50; «Ya están en soles» deja 100.00 + 18.00.

**Historial y deshacer.**

- En el **«Historial»** de la fila, cada corrección muestra la fecha y el tipo de cambio como **antes → después**. La auditoría registra que corregiste, pero sin los valores ([módulo 11](11-auditoria-y-notificaciones.md)).
- **«Deshacer»** (o Ctrl+Z con el foco en la grilla) vuelve a la fecha y al tipo de cambio anteriores en un solo paso. Si la compra no tenía tipo de cambio, vuelve a no tenerlo y se ve en dólares.
- Si vuelves a escribir el tipo de cambio original, los soles quedan exactamente como en la propuesta del SIRE (en una compra agregada, como cuando se guardó en soles). La excepción es que, entre medio, hayas clasificado la compra en otro destino, editado un monto o aceptado una sugerencia que movió montos: entonces los soles se calculan y pueden diferir en céntimos (por ejemplo, 117.99 en lugar de 118.00). Si los habías cambiado o confirmado a mano, además te pide elegir. Para volver a la cifra exacta, usa «Deshacer» en lugar de escribir el tipo de cambio otra vez.
- Volver a descargar la propuesta no pisa la corrección (ver «Descargar la propuesta», arriba).

**Qué se envía a SUNAT.** Se envía lo corregido, tal como lo ves en el previo del archivo. El previo ([módulo 10](10-generar-archivo.md)) avisa, sin bloquear, de cada compra del SIRE con fecha o tipo de cambio distintos de la propuesta. Eso todavía no está confirmado con un envío real: el primer envío que lleve correcciones hay que revisarlo en el SIRE.

### Descartar una compra agregada

1. En una fila «Agregada», «Acciones» → «Descartar».
2. Confirma: «¿Descartar la compra F002-1234 agregada a mano?».

**Resultado esperado:** «Compra descartada.»; sale de la lista y del resumen y no cuenta como excluida. Solo las agregadas se descartan; las del SIRE se excluyen. Excluir una agregada equivale a descartarla (te avisa: «Esta compra se agregó a mano: excluirla equivale a descartarla. ¿Continuar?»).

### Deshacer y rehacer (Ctrl+Z / Ctrl+Y)

1. Con el foco en la grilla (no dentro de un campo en edición), pulsa Ctrl+Z para deshacer tu última operación y Ctrl+Y (o Ctrl+Shift+Z) para rehacerla. También están los botones «Deshacer» y «Rehacer».
2. Una acción en bloque es **un solo** paso.

**Resultado esperado:** «Se deshizo la operación (N compras).» o «Se rehízo la operación (N compras).»; las filas afectadas se recargan y muestran «Actualizada» un momento.

Detalles que conviene saber:

- El atajo solo funciona si hiciste algo en esta pantalla desde que la abriste. El botón «Deshacer» funciona siempre, pero entonces pide confirmar: «Se deshará la última operación del periodo, aunque no la hayas hecho en esta pantalla. ¿Continuar?».
- Si otra persona cambió alguna de esas filas, verás «Otra persona cambió estas filas» con los comprobantes y el botón «Ver filas»; no se reintenta solo.
- No se deshacen: agregar, descartar, excluir una agregada y los cambios de estado del periodo.
- Sin nada pendiente: «No hay nada que deshacer.».

### Ver el historial de una fila

1. En la fila, haz clic en «Historial».
2. El panel «Historial de la compra» muestra el «Valor original del SIRE» frente al «Valor vigente» por casillero (con «(cambió)»), las «Versiones» («Versión N · usuario · fecha» y la acción: «Original del SIRE», «Editada», «Clasificada», «Sugerencia aceptada», «Excluida», «Restaurada», «Deshecha», «Según historial»…) y los «Hallazgos». La versión que crea una regla aprendida no tiene usuario: dice «Según historial» en lugar del nombre. Una versión «Excluida» muestra su motivo; si no lo tiene (exclusiones hechas antes de que fuera obligatorio), dice «Sin motivo registrado». Una corrección de fecha o de tipo de cambio aparece con su antes → después (ver «Corregir la fecha y el tipo de cambio»).
3. Ciérralo con «Cerrar».

### Revisar el resumen y las diferencias con la propuesta

El panel «Resumen del periodo» es del **periodo entero** («no cambia con los filtros de la grilla»). Tiene dos tablas:

1. Por casillero: «Original del SIRE», «Vigente» y «Diferencia», con signo y texto: «+770.00 (aumenta)», «-177.00 (disminuye)», «0.00 (sin cambio)».
2. «Con IGV y sin IGV»: los mismos casilleros repartidos entre «N compras con IGV» y «N compras sin IGV».

Todo va en soles. Los montos que trae el SIRE ya están en soles y se suman tal cual, también los de una compra en dólares: no se vuelven a convertir. Solo las compras agregadas en dólares que siguen «Por confirmar» se convierten con su tipo de cambio, como antes, hasta que las confirmes (ver abajo). Una compra en dólares sin tipo de cambio no suma y verás «1 compra en USD no se incluye en el resumen: falta su tipo de cambio.». Las excluidas y las descartadas no suman en «Vigente». Ese aviso puede dar otro número que el pie de la grilla, porque el resumen también cuenta las excluidas. Si una compra no tenía tipo de cambio en la propuesta, no suma en «Original del SIRE», solo en «Vigente», cuando le pongas el tipo de cambio. Corregir la fecha o el tipo de cambio no cambia el «Original del SIRE».

### Totales al pie de la grilla

Debajo de la grilla hay una fila «Totales». Suma **solo la vista marcada** («Con IGV», «Sin IGV» o «Excluidas»), con los filtros que tengas puestos y en soles. Sin filtros, «Con IGV» más «Sin IGV» es igual a «Vigente» del resumen, casillero por casillero. Las excluidas solo suman en «Excluidas».

Lo que dice el pie:

- **«N compras»**: cuántas compras hay en el filtro, **todas**, también las que no suman.
- **«N por confirmar»**: cuántas de las compras «Por confirmar» ya suman en el pie, con su tipo de cambio.
- **«N sin tipo de cambio»**: cuántas compras en dólares no suman por no tener tipo de cambio. Cuentan en «N compras», pero no en las cifras.
- **«Calculando…»** mientras se pide. Si falla, aparece **«No se pudieron calcular los totales»** con **«Reintentar»** y sin cifras: el navegador nunca suma por su cuenta.

Si editas una compra y deja de tener IGV, la fila sigue a la vista hasta que recargues la pantalla, pero el pie ya no la suma.

**Resultado esperado:** en los datos de prueba (paso 14 de «Pruébalo»), «Con IGV» suma 320.19 en «Total» (4 compras) y «Sin IGV», 770.00 (1 compra): juntos, 1,090.19, igual que «Vigente».

### Compras en dólares: «Por confirmar» y «Por revisar»

Algunas compras en dólares llevan en la columna «Comprobante» la marca **«Por confirmar»** o **«Por revisar»**; una compra del SIRE en dólares sin esa marca ya está bien en soles. Pasa el cursor sobre la marca para leer su ayuda.

| Marca | Qué significa | Qué hacer |
|---|---|---|
| **Por confirmar** | Una compra agregada en dólares (a mano o desde XML) **antes de este cambio**. Sus montos siguen en dólares y no están convertidos. Su ayuda: «Compra agregada con los montos en dólares. Conviértela a soles o indica que ya están en soles.» | Elige **«Convertir a soles»** o **«Ya están en soles»**. Mientras quede alguna, no podrás generar el archivo. |
| **Por revisar** | Una compra del SIRE en dólares que, con la versión anterior de la app, aceptó una sugerencia con el XML en dólares o cambió de total. Sus montos ya están en soles. Su ayuda: «Compra del SIRE en dólares que se corrigió cuando la aplicación leía sus montos como dólares. Revísala.» | Comprueba sus montos en soles y marca **«Ya están en soles»**, o edítalos. Solo sale de la lista al editar sus montos, con «Ya están en soles» o al deshacer el cambio que alteró su total (así vuelve al total del SIRE). Ninguna otra acción la quita. |

**«Convertir a soles»** se usa cuando los montos guardados están en dólares: la app los pasa a soles con el tipo de cambio de la compra. El diálogo muestra cada casillero con su «Después (soles)» y pide confirmar con **«Sí, convertir a soles»**. Resultado: «Montos convertidos a soles.».

**«Ya están en soles»** se usa cuando las cifras guardadas ya son soles: no cambian y dejan de multiplicarse por el tipo de cambio. Pide confirmar con **«Sí, ya están en soles»**. Resultado: «Montos confirmados en soles.». En una compra «Por revisar», el diálogo explica: «Los montos no cambian. La compra deja de estar «Por revisar».».

Puedes marcar varias compras y aplicarlo en bloque. Si alguna no corresponde, el diálogo dice «Se aplica a N de las M seleccionadas; las demás no cambian.». Se puede revertir con «Deshacer».

El resumen te ayuda a encontrarlas:

- «N compras en dólares tienen los montos por confirmar. Mientras tanto, el resumen los convierte con el tipo de cambio y no podrás generar el archivo. Búscalas con el filtro «Montos por confirmar», en «Con IGV» y en «Sin IGV».» (con una sola: «1 compra en dólares tiene los montos por confirmar.»)
- «N compras en dólares están por revisar: comprueba que sus montos en soles sean correctos y marca «Ya están en soles». Búscalas con el filtro «Montos por revisar», en «Con IGV» y en «Sin IGV».»

Con compras en dólares, la grilla muestra la nota «Los montos están en soles (S/), también en las compras en dólares.» y, si hay compras por confirmar, añade «Las marcadas «Por confirmar» todavía tienen sus montos en dólares.».

### Marcar el periodo como revisado o reabrirlo

Igual que en ventas: en «Estado del periodo», «Marcar como revisado» → «Confirmar» («Periodo marcado como revisado.»); para volver, «Reabrir» → «Confirmar» («Periodo reabierto.»). Con el periodo revisado, quien no tiene `sire.aprobar_generar` ve la grilla en solo lectura; con el periodo generado, nadie edita hasta reabrir.

### Exportar a Excel

1. Haz clic en «Exportar a Excel» (junto al periodo). Mientras tanto dice «Exportando…».

**Resultado esperado:** se descarga `compras-202610.xlsx` con dos hojas: «Compras» (las vigentes) y «Excluidas». Exporta el periodo entero, no el filtro, y no añade las columnas nuevas de la grilla. En «Excluidas», una compra sin motivo dice «Sin motivo registrado». Si falla: «No se pudo exportar el Excel.».

## Qué ves en pantalla

![Pantalla de compras en escritorio, con los filtros, la grilla y los totales al pie](web/img/compras.png)

*La pantalla «Compras» en escritorio, a la altura de «Compras del periodo»: los filtros, «Ordenar por» y «Columnas», la grilla y los totales al pie. Más arriba, al subir, están el periodo y «Exportar a Excel», el estado del periodo, «Generar archivo», la descarga y el «Resumen del periodo».*

![Pantalla de compras en un celular, con la grilla y el botón «Generar archivo» fijo abajo](web/img/compras-movil.png)

*Compras en un celular: el menú pasa a la barra inferior, la grilla se desplaza hacia los lados y «Generar archivo» queda fijo abajo, sobre la barra.*

Qué columnas quedan fijas al desplazarte depende del ancho de la pantalla. Entre 1024 y 1440 px quedan fijas la casilla, el comprobante y el total; las demás se desplazan con la grilla. Por encima de 1440 px quedan fijas, además, el tipo y el proveedor a la izquierda, y la lupa y las acciones a la derecha. Por debajo de 1024 px no se fija ninguna, para que no tapen el resto. El orden de las columnas no cambia. En un celular (menos de 768 px), el botón «Generar archivo» se queda fijo al pie de la pantalla, a todo lo ancho.

**Columnas de la grilla.** Seleccionar, Tipo, Comprobante, Proveedor, Total, Lupa y Acciones no se pueden ocultar; las demás se marcan o desmarcan en «Columnas».

| Columna | Qué muestra |
|---|---|
| Seleccionar | Casilla para las acciones en bloque. |
| Tipo | Código del comprobante (`01` factura…). |
| Comprobante | Serie-número y sus marcas, en este orden: «Excluida», «Por confirmar» o «Por revisar» (en dólares), «⚠ Con alerta: R-…», el chip de gasto, «Actualizada» y «Agregada». Con más de dos marcas se ven dos y el resto va en «+N»; pasa el cursor sobre «+N» para leerlas. |
| Proveedor | Razón social (o «(sin razón social)»), tipo y número de documento y las marcas «Proveedor nuevo» o «Según historial» (la clasificó una regla aprendida, [módulo 13](13-reglas-aprendidas.md)). |
| Fecha | Fecha de emisión. Se corrige desde «Acciones», no en la celda. |
| Vencimiento | Fecha de vencimiento o de pago, la que trae SUNAT o la que escribiste en «Editar datos para SUNAT»; «—» si no hay. |
| Moneda | Moneda; en USD, «TC 3.300» con «en soles» (o «en dólares», si la compra está por confirmar). |
| Tipo de cambio | El tipo de cambio de una compra en USD; «—» en soles o si falta. Se corrige desde «Acciones». Oculta al empezar. |
| Glosa | Texto del primer ítem del XML (solo lectura), con «y N más» si el comprobante tiene varios ítems. «—» sin XML real. Oculta al empezar. |
| Origen | «A mano» (compra agregada), «SUNAT» (propuesta del SIRE) o «SUNAT · corregida» (sus montos, su fecha o su tipo de cambio cambiaron respecto de la propuesta del SIRE). Oculta al empezar. |
| Destino | «DG», «DGNG», «DNG», «Mixta» (base en más de un casillero) o «Sin base», y «Clasificada» / «Por clasificar». Es informativo: lo calcula la pantalla según qué bases tienen monto. |
| Estado | «OK», «Con observación» (hallazgos, o montos por confirmar o revisar) o «Excluida». En las excluidas, debajo, el motivo o «Sin motivo registrado». |
| Con alerta | Cada regla con su explicación. |
| DG (Base, IGV), DGNG (Base, IGV), DNG (Base, IGV), No gravado, ISC, ICBPER, Otros | Las 10 columnas de monto, editables. Están en soles; en una compra «Por confirmar» están en dólares y el total dice «en US$». |
| Total | Suma de las 10 columnas. No se edita ni se oculta. |
| Lupa | Botón «Ver comprobante» que abre la lupa (módulo 09). El encabezado dice «Lupa». |
| Acciones | Menú «Acciones» y botón «Historial». |

Los encabezados de la grilla separan las filas en «Con IGV (N)», «Sin IGV (N)» y «Excluidas (N)».

**Avisos de edición**

| Texto | Significado |
|---|---|
| «Editando F001-3064 · Total …» | Hay una fila abierta; el total es el que estás tecleando. |
| «Hay cambios sin guardar» | Tocaste celdas que aún no se enviaron. |
| «(No cuadra)» junto a una explicación | El IGV o el total de esa celda no cuadran. En un comprobante en dólares, el IGV tiene una tolerancia mayor: `0.015 × TC + 0.01`, redondeado hacia arriba (±0.07 con TC 3.750). |
| «Cuadre no verificado» | No se pudo consultar el cuadre; el total local sigue siendo correcto. |
| «El monto admite como máximo 2 decimales: corrígelo para guardarlo.» | La celda no se envía hasta corregirla. |

## Reglas y límites

| Mensaje que ves | Por qué | Qué hacer |
|---|---|---|
| «Faltan las credenciales SOL o SIRE del cliente: configúralas para descargar.» | No hay credencial guardada. | Módulo 06. |
| «El archivo no corresponde a este cliente o a este periodo. Descarga del portal SIRE el archivo del RUC y del periodo elegidos.» | Al importar, una fila trae otro RUC u otro periodo. No se guarda nada. | Revisa el cliente y el periodo y descarga el archivo correcto. |
| «Al archivo le faltan columnas del archivo del SIRE. Descárgalo de nuevo del portal sin modificarlo.» | Se editó el archivo, o es el de ventas. | Descárgalo de nuevo y súbelo sin abrirlo. |
| «El archivo trae importes o datos en la columna «IMB», que ContApp aún no maneja en compras. No se importó nada.» (o «… en la columna «Nro Final (Rango)» …») | Alguna fila trae un monto en «IMB» o un número en «Nro Final (Rango)». | Hoy no se puede importar ese periodo de compras. |
| «El archivo trae importes o datos en una columna que ContApp aún no maneja en compras. No se importó nada.» | Lo mismo, sin poder nombrar la columna. | Hoy no se puede importar ese periodo de compras. |
| «El archivo tiene filas que no se pueden leer. No se importó nada.» | Un monto, una fecha o una moneda ilegibles. | Descarga el archivo de nuevo. |
| «El archivo no es válido. Usa el TXT o el ZIP tal como lo descargaste del portal SIRE (en desarrollo también sirve el .xlsx o .csv del formato de ContApp).» | No es el TXT o ZIP del SIRE, está dañado o no está en UTF-8. | Descárgalo otra vez y súbelo sin guardarlo. |
| «El archivo supera el tamaño permitido.» / «La propuesta supera las 20.000 filas permitidas.» | Límites de la importación: 8 MB, 16 MiB descomprimido y 20.000 filas. | Descarga con «Descargar». |
| «Otra persona cambió esta compra. Se recargó la fila: revisa y repite.» | Alguien guardó otra versión de la fila mientras la tenías abierta. | Revisa lo que dejó y repite tu cambio. |
| «La compra está excluida: restáurala antes de modificarla.» | Intentaste editar una excluida. | «Restaurar» primero. |
| «Solo se pueden descartar las compras agregadas a mano.» | Intentaste descartar una del SIRE. | Exclúyela. |
| «Ya existe en la propuesta» | El comprobante ya está en el periodo. | «Ubicar la compra existente». |
| «El tipo de cambio es obligatorio en USD.» | Agregaste una compra en USD sin tipo de cambio. | Escríbelo. |
| «El periodo está revisado: solo quien puede aprobar y generar lo modifica.» | Periodo revisado y tu rol no aprueba. | Pide a un Contador o al Dueño, o que lo reabra. |
| «El periodo ya está generado: reábrelo para modificarlo.» | Ya se generó el archivo. | «Reabrir» (con `sire.aprobar_generar`); luego habrá que generar de nuevo. |
| «El cliente está archivado: las compras son de solo lectura.» | Cliente archivado. | Reactívalo (módulo 05). |
| «Hay más de 5000 compras en el filtro: filtra más para seleccionarlas.» | La selección en bloque tiene tope de 5.000. | Filtra más. |
| «Solo se puede pegar un valor en la celda; no se pegan varias celdas a la vez.» | Pegaste un rango copiado de Excel. | Pega celda por celda. |
| «Escribe el motivo de la exclusión.» | El motivo está vacío o solo tiene espacios (fila o lote). | Escribe el motivo. |
| «El motivo admite hasta 200 caracteres en una sola línea.» | El motivo pasa de 200 caracteres. | Acórtalo. |
| «El motivo tiene un carácter que no se puede guardar (un emoji incompleto, un salto de línea o una tabulación). Bórralo y vuelve a escribirlo.» | Pegaste un texto con un salto de línea, una tabulación o un emoji partido. | Bórralo y escribe el motivo otra vez. |
| «No se pudieron calcular los totales» | No llegó el cálculo del pie. | «Reintentar», en el pie. |

Otros límites: una importación admite hasta 20.000 filas; el total, el proveedor y la moneda no se editan en la grilla; la fecha y el tipo de cambio se corrigen con «Corregir fecha y tipo de cambio», y los «Datos para SUNAT», con «Editar datos para SUNAT». Las acciones se aplican con la versión de la fila que tienes en pantalla; si cambió, el sistema te avisa en vez de pisar el cambio ajeno.

## Pruébalo con los datos de prueba

Usa el cliente `20700000002`, su credencial SIRE guardada y el periodo `202610`. La propuesta es `fixtures/sire/20700000002-compras-202610.json` (5 compras). Haz los pasos en orden.

1. **Descarga.** «Descargar» → «5 nuevas, 0 distintas». En «Con IGV» hay 4 compras («4 compras cargadas»): F001-2056, F001-3064, F001-4062 y F001-5070. En «Sin IGV» está la quinta, F001-1040.
2. **Resumen inicial.** En «Resumen del periodo»: «Base DG» 1,041.98, «IGV DG» 46.71, «ICBPER» 1.50 y «Total» 1,090.19, con «Original del SIRE» igual a «Vigente» y «0.00 (sin cambio)». En la otra tabla: «4 compras con IGV» y «1 compra sin IGV».
3. **Alertas.** Es el primer periodo del cliente, así que todas las filas tienen R-NEW («Proveedor nuevo: elige la clasificación»). F001-1040 muestra además R-ISC y F001-2056, R-MIX («1.61 no es 18 % ni 10.5 % de 21.48»). Con `XML_SIMULADO_EN_REGLAS=1`, espera unos segundos a que lleguen los XML y **recarga la página** (F5). Al recargar, la pantalla olvida el periodo: vuelve a escribir `202610`, o abre directamente la dirección terminada en `/compras?periodo=202610`: F001-2056 dirá «…; el XML indica gravado 8.97», F001-1040 «Base gravada con IGV 0: el XML indica ISC» y F001-5070 tendrá R-GP («Posible gasto personal: la glosa dice "zapatilla"»).
4. **Editar con teclado (ICBPER).** En F001-3064 ve a «Base DG», Enter, escribe `200.00`, Tab. Verás «Editando F001-3064 · Total 219.50» y «IGV DG: 18.00 no es 18 % ni 10.5 % de 200.00 (No cuadra)». Escribe `36.00`: «Total 237.50» y desaparece «No cuadra». Enter: «Cambios guardados.»; el total del resumen pasa a «1,090.19 | 1,208.19 | +118.00 (aumenta)». Fíjate en que el ICBPER 1.50 sigue en su columna: no es base ni IGV. Ahora, con el foco en la grilla, Ctrl+Z: «Se deshizo la operación (1 compras).» y todo vuelve a 1,090.19.
5. **San Juan (R-ISC).** Vista «Sin IGV», F001-1040: Base DG 770.00, IGV DG 0.00, total 770.00. «Acciones» → «Aceptar sugerencias» → «Aceptar» en R-ISC. Sin XML te pide confirmar («…Base gravada 770.00 con IGV 0: posible ISC»): «Confirmar». Con XML se aplica directo. Resultado: «Sugerencia aceptada.», Base DG 0.00, ISC 770.00 y total 770.00. En el resumen: Base DG «1,041.98 | 271.98 | -770.00 (disminuye)», ISC «0.00 | 770.00 | +770.00 (aumenta)» y el Total sigue «0.00 (sin cambio)».
6. **Mixta (R-MIX).** Vista «Con IGV», F001-2056: Base DG 21.48, IGV DG 1.61, total 23.09. «Acciones» → «Aceptar sugerencias» → «Aceptar» en R-MIX. Sin XML aparece «Monto gravado (base con IGV)»: escribe `8.97` y haz clic en «Aceptar sugerencia» (el rango válido va de 8.92 a 8.97; fuera de él se rechaza). Con XML se aplica directo con 8.97. Resultado: Base DG 8.97, IGV DG 1.61, No gravado 12.51 y total 23.09. En el resumen, Base DG vigente 259.47 y No gravado «+12.51 (aumenta)».
7. **USD.** Mira F001-4062: «Moneda» USD con «TC 3.300» y, bajo el tipo de cambio, «en soles». El SIRE ya trae sus montos en soles: 0.50 de base, 0.10 de IGV y 0.60 de total. La app los muestra tal cual, sin convertirlos otra vez. En el resumen suma 0.60, por eso el total del periodo es 1,090.19. No sale ninguna marca «Por confirmar» ni el aviso de USD sin tipo de cambio.
8. **Zapatilla (R-GP o exclusión manual).** Si ves R-GP en F001-5070, «Aceptar sugerencias» → «Aceptar» → «Confirmar»: la compra pasa a «Excluidas», con el motivo «Gasto personal (R-GP): zapatilla» debajo de «Excluida». Si no lo ves (sin XML en las reglas), hazlo a mano: «Acciones» → «Excluir», motivo «Gasto personal: zapatillas», «Excluir». En ambos casos: «Con IGV» queda con 3 filas y el Total del resumen pasa a «1,090.19 | 913.19 | -177.00 (disminuye)». En «Excluidas» la verás con la marca «Excluida». Haz clic en su «Historial»: verás la versión «Excluida» (y el motivo, si lo escribiste). Luego «Acciones» → «Restaurar»: «Compra restaurada.» y el total vuelve a 1,090.19.
9. **Clasificar en bloque y deshacer.** Marca «Seleccionar F001-3064», «Seleccionar F001-4062» y «Seleccionar F001-5070». En la barra, «Clasificar como DNG». El informe dice «3 aplicadas» y abajo «3 aplicadas · 0 rechazadas». Las tres pasan a «DNG · Clasificada» y pierden la alerta R-NEW. Ctrl+Z: «Se deshizo la operación (3 compras).» y vuelven a «Por clasificar». Ctrl+Y: «Se rehízo la operación (3 compras).».
10. **Agregar, duplicado y descartar.** «Agregar compra»: serie `F002`, número `1234`, fecha 2026-10-20, documento `20700000096`, razón social `PRUEBA AGREGADA`, Base DG `100.00`, IGV DG `18.00`. El Total muestra 118.00. «Agregar»: «Compra agregada.» y la fila F002-1234 con «Agregada». Repite con la misma serie y número: «Ya existe en la propuesta» → «Ubicar la compra existente». Después, en F002-1234, «Acciones» → «Descartar» → «Confirmar»: «Compra descartada.».
11. **Exportar.** «Exportar a Excel» descarga `compras-202610.xlsx` con las hojas «Compras» y «Excluidas».
12. **Estado.** «Marcar como revisado» → «Confirmar». Si entras con un Asistente asignado al cliente, verás «El periodo está revisado: solo quien puede aprobar y generar lo modifica.», con «Agregar compra» y «Acciones» deshabilitados. Con el Dueño, «Reabrir» → «Confirmar».
13. **Descarga complementaria.** «Descargar» otra vez: «0 nuevas, 0 distintas». Tus correcciones siguen ahí.
14. **Columnas, orden y totales.** Haz clic en «Columnas» y marca «Tipo de cambio», que viene oculta: en F001-4062 dice «3.300» y en las demás, «—». En «Ordenar por», elige «Total» y «Descendente»: en «Con IGV» queda arriba F001-5070 (177.00) y abajo F001-4062 (0.60). El pie de «Con IGV» suma 320.19 en «Total» (4 compras) y el de «Sin IGV», 770.00: juntos, 1,090.19, como «Vigente» del resumen.
15. **Importar el archivo real del SIRE.** Usa `fixtures/sire/http/compras-propuesta-202610.txt`, un TXT con el formato del portal (80 columnas separadas por `|`, 9 compras) del contribuyente de prueba, periodo `202610`. Hazlo en un periodo sin compras (por ejemplo antes del paso 1); si ya descargaste, rige el complemento y no se pisa nada.
    - En «Compras», clic en «Importar propuesta». Elige el archivo y «Revisar archivo»: «Filas válidas: 9» y «Filas con error: 0». «Confirmar importación» → «La importación quedó en cola. Cuando termine verás las compras del periodo.». Abre «Trabajos» y espera `sire.propuesta.importar` en «Completado».
    - «Ver compras del periodo»: debe decir «9 nuevas, 0 distintas». La F001-2056 trae R-MIX («1.61 no es 18 % ni 10.5 % de 21.48») y R-NEW, y la F001-1040 (770.00 sin IGV, en «Sin IGV») trae R-ISC: las mismas alertas que la descarga.
    - **El mismo archivo en ZIP.** Comprime el TXT en un `.zip` y repite: debe dar las mismas 9 filas válidas; al confirmar y terminar, no agrega compras repetidas.
    - **Otro orden de columnas.** `fixtures/sire/http/compras-propuesta-202610-permutado.txt` trae las mismas columnas en otro orden y da lo mismo.
    - **Rechazos.** `compras-propuesta-202610-ruc-ajeno.txt` y `compras-propuesta-202610-periodo-ajeno.txt` muestran «El archivo no corresponde a este cliente o a este periodo…», sin vista previa ni botón «Confirmar importación»; `compras-propuesta-202610-columna-faltante.txt` muestra «Al archivo le faltan columnas del archivo del SIRE…».

**Para ver un error de descarga:** sin credencial guardada verás «Faltan las credenciales SOL o SIRE del cliente: configúralas para descargar.». Con un cliente cuyo RUC termine en 8 (`20700000088`) y su credencial guardada: «La descarga falló: Datos inválidos» con «Reintentar» (que vuelve a fallar igual). Con RUC terminado en 9 (`20700000029`): «La descarga falló: Credencial inválida». Con RUC terminado en 7 (`20700000037`): tras los reintentos, «La descarga falló: SUNAT no responde». En ningún caso se guarda una compra.

## Problemas frecuentes

| Síntoma | Causa | Solución |
|---|---|---|
| No veo F001-1040 (San Juan). | Tiene IGV 0.00: está en la vista «Sin IGV». | Cambia la vista. |
| No veo «Editar datos para SUNAT». | Tu rol no tiene `sire.clasificar`, la compra está excluida o el periodo está generado (o revisado sin `sire.aprobar_generar`). | Restaura la compra, reabre el periodo o pide el rol adecuado. |
| El previo dice «Falta la fecha de vencimiento o de pago» u otro dato para SUNAT, y la compra se descargó hace tiempo. | El periodo se descargó antes del formato oficial. | Vuelve a descargar o importar la propuesta (completa los vacíos) o usa «Editar datos para SUNAT». |
| Enter no abre la celda. | Estás en una celda que no es de monto, la fila está excluida, el periodo está bloqueado o no tienes `sire.clasificar`. | Revisa el aviso de solo lectura de arriba. |
| Ctrl+Z no hace nada. | No hiciste ninguna operación en esta pantalla, o el foco está dentro de un campo. | Usa el botón «Deshacer» (pide confirmar) o saca el foco del campo. |
| R-MIX me pide el monto gravado y yo esperaba 8.97 automático. | El XML aún no llegó o el XML simulado no entra en las reglas. | Escribe 8.97, o espera, recarga y vuelve a intentar. |
| «La sugerencia quedó desactualizada y no se aplicó. Cierra esta ventana, pulsa «Volver a evaluar» en la pantalla de compras y revisa la sugerencia nueva.» | La evaluación cambió desde que se guardó la sugerencia: llegó el XML, cambió la fila o se actualizó ContApp. | Pulsa «Volver a evaluar» con el periodo abierto y vuelve a abrir «Aceptar sugerencias». Ver «Volver a evaluar el periodo». |
| La lupa dice «No se compara: XML en dólares, compra en soles.» | ContApp no pudo convertir el XML a soles: la compra no tiene un tipo de cambio que se pueda usar, o el XML mezcla monedas. | Escribe el tipo de cambio en «Acciones» → «Corregir fecha y tipo de cambio». Ver [módulo 09](09-lupa-y-xml.md). |
| No aparece R-GP en la zapatilla. | R-GP necesita la glosa del XML. | Ver módulo 09, o excluye a mano. |
| El resumen no cambia al filtrar. | Es del periodo entero, a propósito. | Usa los filtros solo para la grilla. |
| La grilla se ve cortada. | Pantalla angosta. | Desplázate hacia la derecha dentro de la grilla. Para trabajar cómodo, usa al menos 1366 px. |
| No veo «Importar propuesta». | Tu rol no tiene `sire.descargar`, el cliente está archivado o el periodo ya está generado. | Pide el rol adecuado, reactiva el cliente o reabre el periodo. |
| Confirmé la importación y las compras no aparecen. | Es un trabajo en cola: aún no termina, o el worker no está corriendo. | Mira «Trabajos» (`sire.propuesta.importar`) y que el worker esté levantado (módulo 01). |
| El trabajo `sire.propuesta.importar` terminó «Con error». | El periodo pasó a generado, o el archivo era de otro RUC o periodo. El archivo temporal ya se borró. | Corrige la causa y vuelve a subir el archivo. |
| Importar me dice «El archivo no es válido…». | No es el TXT o ZIP del SIRE de compras, o se guardó en otra codificación. | Descárgalo de nuevo del portal y súbelo sin guardarlo. |
| Importo el CSV o Excel de ContApp y no me deja. | En compras solo se importa el archivo real del portal SIRE. | Usa el TXT o el ZIP del portal. |
| El archivo no se puede generar: «Falta confirmar si los montos están en soles». | Hay compras agregadas en dólares «Por confirmar». | Filtra «Montos por confirmar» y elige «Convertir a soles» o «Ya están en soles» en cada una (o en bloque). |
| Una compra dice «Por revisar» y no sé si sus montos están bien. | Es una compra del SIRE en dólares que, con la versión anterior de la app, aceptó una sugerencia con el XML en dólares o cambió de total. | Comprueba sus montos en soles y marca «Ya están en soles», o edítalos. |
| No me deja guardar la compra en dólares. | Los soles todavía no están calculados o falta el tipo de cambio. | Escribe el tipo de cambio y espera a ver «Se guardará en soles»; si dice «Reintentar», pulsa ese botón. |
| No veo «Tipo de cambio», «Glosa» ni «Origen». | Vienen ocultas al empezar. | «Columnas» → marca la que quieras. |
| Una compra que acabo de editar sigue en «Con IGV» y el pie ya no la suma. | Dejó de tener IGV. La fila no cambia de sitio hasta que recargas la pantalla. | Recarga la pantalla (F5): pasa a «Sin IGV». |
| La glosa dice «—». | Sin XML, o con el XML simulado de prueba, no hay glosa. | Consulta el XML en la lupa ([módulo 09](09-lupa-y-xml.md)). |
| El pie dice «N sin tipo de cambio». | Hay compras en dólares sin tipo de cambio: no suman en el pie ni en las cifras del resumen. | «Acciones» → «Corregir fecha y tipo de cambio»: escribe el tipo de cambio y elige «Convertir a soles» o «Ya están en soles». |
| «Primero confirma si los montos están en dólares o en soles.» al corregir el tipo de cambio | La compra está «Por confirmar» o «Por revisar»: primero se confirma su moneda. | Confirma primero su moneda con «Convertir a soles» o «Ya están en soles», y después corrige el tipo de cambio. La fecha sí puedes corregirla antes. |
| El aviso del resumen da otro número que el pie. | El resumen cuenta también las excluidas; el pie, solo la vista marcada. | Es lo esperado: cambia de vista para ver cada parte. |
| El pie dice «No se pudieron calcular los totales». | Falló el cálculo del pie. | «Reintentar»; si sigue, recarga la pantalla. |

## Comprueba lo aprendido

1. Una compra tiene base gravada 770.00 e IGV 0.00. ¿Qué regla salta y qué cambia si aceptas su sugerencia?
2. Corregiste una celda, pero el IGV quedó descuadrado. ¿Puedes guardar? ¿Qué pasará al generar el archivo?
3. Clasificaste 40 compras en bloque y te equivocaste de casillero. ¿Cuál es la forma más rápida de volver atrás?
4. Un proveedor aparece como nuevo en todas sus compras del mes y quieres pasarlas todas a DG. ¿Cómo lo haces?
5. ¿Qué diferencia hay entre excluir y descartar?
6. El previo del archivo dice «Falta el documento que modifica la nota» en una NC de compras. ¿Dónde lo completas y qué datos pide?
7. ¿Puedes cambiar el CAR de una compra?
8. Una compra en dólares tiene tipo de cambio 3.700 y ya corregiste sus soles a mano. Ahora cambias el tipo de cambio a 3.750. ¿Qué te pregunta ContApp y qué eliges para que tus soles se respeten?

<details>
<summary>Soluciones</summary>

1. R-ISC («ISC en la base»). La sugerencia mueve los 770.00 de «Base DG» a «ISC»; el total sigue en 770.00.
2. Sí, el descuadre no impide guardar: queda señalado. Pero la prevalidación del módulo 10 lo marcará como error y no te dejará generar hasta corregirlo.
3. Ctrl+Z con el foco en la grilla (o «Deshacer»): una acción en bloque se deshace en un solo paso.
4. Busca su RUC en «Buscar por RUC, razón social o serie-número», haz clic en «Seleccionar las N del filtro» y en la barra elige «Clasificar como DG».
5. Excluir saca una compra (del SIRE o no) del archivo y de los totales, con motivo obligatorio, y se puede restaurar. Descartar solo vale para compras agregadas a mano: la quita del todo y no cuenta como excluida.
6. «Acciones» → «Editar datos para SUNAT» en esa fila. En «Documento que modifica» completa fecha, tipo, serie y número del documento modificado (y el código de aduana si es una DAM o DSI) y «Guardar».
7. No: el CAR lo asigna SUNAT al descargar la propuesta y la pantalla solo lo muestra («Sin CAR» si no lo tiene).
8. Te pregunta qué hacer con los soles que corregiste a mano. Elige «Dejar los soles como están»: el tipo de cambio cambia y los soles no. «Recalcular los soles» los pasaría otra vez por el tipo de cambio.

</details>

## Para saber más

- Curso técnico: [12 · Compras](../curso/12-compras.md) · [08 · Dinero y dominio](../curso/08-dinero-y-dominio.md) (motor de reglas)
- Specs: [`docs/specs/014-compras-backend/spec.md`](../specs/014-compras-backend/spec.md) · [`docs/specs/015-compras-frontend/spec.md`](../specs/015-compras-frontend/spec.md) · [`docs/specs/011-motor-reglas/spec.md`](../specs/011-motor-reglas/spec.md) · [`docs/specs/044-importar-archivo-sire/spec.md`](../specs/044-importar-archivo-sire/spec.md) (importar el archivo real del SIRE) · [`docs/specs/038-diseno-visual/spec.md`](../specs/038-diseno-visual/spec.md) (diseño en escritorio y celular)
- Requisitos: RF-060 a RF-071 (la parte «o importarla» de RF-060, spec 044), RF-080 a RF-083, RF-085, RF-176 y RF-177 (spec 058) · HU-14 a HU-19, HU-23, HU-24.
- Siguiente paso: [09 · La lupa y el XML](09-lupa-y-xml.md) y luego [10 · Generar el archivo SIRE](10-generar-archivo.md).
