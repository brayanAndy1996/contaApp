# 14 · Buzones SOL

> Anterior: [13 · Reglas aprendidas](13-reglas-aprendidas.md) · Siguiente: [15 · Prorrata del IGV](15-prorrata-igv.md) · Índice: [00-indice.md](00-indice.md)

Al terminar este módulo vas a poder hacer que ContApp revise el buzón SOL de tus clientes, pedir una revisión al momento, reconocer los mensajes críticos, buscar un mensaje por su número de documento, leer un mensaje, sus adjuntos y las constancias de notificación, autorizar la lectura completa del buzón de un cliente con la casilla «Activar buzón», y marcar como atendido lo que tu equipo ya gestionó, cliente por cliente o desde una sola bandeja. También vas a saber qué cambia cuando el buzón es el real de SUNAT y por qué esa conexión nace cerrada.

> **Dos modos.** Por defecto el buzón es una **simulación** (`SOL_PORTAL=mock`): los mensajes salen de archivos de prueba y nada toca SUNAT. Con `SOL_PORTAL=playwright` el worker lee el buzón SOL real con un navegador. Las pantallas son las mismas. Lo que cambia está en [«El buzón real»](#el-buzón-real-qué-cambia-y-por-qué-está-cerrado).

## Para qué sirve

SUNAT notifica por el buzón electrónico de SOL: resoluciones, requerimientos, constancias y avisos. Con muchos clientes, entrar al buzón de cada uno con su clave SOL todos los días es imposible, y una coactiva que nadie vio puede terminar en un embargo.

ContApp hace esa ronda por ti:

- **Revisa sola los buzones.** Cada cierto tiempo (según tu plan) entra al buzón SOL de cada cliente activo con clave SOL guardada y anota los mensajes nuevos. Solo lee la lista: **no abre ningún mensaje, así que no lo marca como leído en SUNAT**, salvo si el cliente tiene activada la casilla «Activar buzón» (ver más abajo). Con el buzón real, además, el navegador tiene bloqueado todo pedido que pueda marcar un mensaje como leído, excepto las aperturas que esa casilla autoriza.
- **Te avisa de lo grave.** Si llega una coactiva, una resolución de determinación, una resolución de multa o un requerimiento de fiscalización, te llega un aviso en la campana en ese momento.
- **Junta todo en una bandeja.** En «Buzones» ves los mensajes de todos tus clientes, con los críticos en rojo, y filtras lo que falta atender.
- **Lleva el control interno.** Marcas un mensaje como «atendido» con un comentario («se presentó el descargo el 12/11»). Eso queda para tu equipo y no cambia nada en SUNAT.

Piénsalo como la persona del estudio que cada mañana revisa la casilla de cada cliente, separa lo urgente y deja una nota en cada sobre que ya se trabajó.

## Quién puede usarlo

| Rol | Ver la bandeja y los mensajes, «Revisar buzón ahora» | «Abrir en SUNAT» (obtener el contenido) | «Marcar como atendido» y «Deshacer» |
|---|---|---|---|
| Dueño | Sí, de todos los clientes | Sí | Sí |
| Administrador | Sí, de todos los clientes | Sí | Sí |
| Contador | Sí, de sus clientes asignados | Sí | Sí |
| Asistente | Sí, de sus clientes asignados | Sí | Sí |
| Lectura | Sí, de sus clientes asignados | No | No |

- Ver pide el permiso `buzon.ver` (todos los roles). Con él ves la entrada «Buzones» del menú, el enlace «Buzón SOL» y el botón «Revisar buzón ahora» en la ficha del cliente, y la columna «Buzón» del listado de clientes.
- «Abrir en SUNAT» pide `buzon.marcar_leido`, porque abrir un mensaje en el portal puede marcarlo como leído. Sin ese permiso ves «Para obtenerlo, una persona con permiso para abrir mensajes en SUNAT debe abrirlo desde esta pantalla.».
- Atender pide `buzon.atender`. Sin él no ves el bloque para comentar ni las casillas de selección.
- Activar o desactivar la casilla «Activar buzón» pide `buzon.autorizar_lectura`: por omisión, solo el Dueño y el Administrador (ver más abajo).
- Un Contador, Asistente o Lectura solo ve los mensajes de los clientes que tiene asignados ([módulo 03](03-equipo-roles-asignaciones.md)).

## Antes de empezar

- Haz el [módulo 06](06-credenciales-y-trabajos.md): el cliente necesita su **clave SOL guardada** («Configurada» o «Verificada»). Usa siempre la clave inventada `CLAVEPRUEBA1`, nunca una real.
- El worker tiene que estar corriendo ([módulo 01](01-preparar-entorno.md)): la revisión es un trabajo en segundo plano.
- Entra con un usuario que tenga los tres permisos, por ejemplo `ua@seed.contapp.test` (Dueño del «Estudio A (seed)»), contraseña de desarrollo `desarrollo-contapp-2026` (solo para pruebas locales).
- Recuerda que, con la configuración que trae ContApp, el buzón es una **simulación**: no entra al portal real de SUNAT ([índice](00-indice.md)). El buzón real es opcional y, en producción, está cerrado salvo para los clientes con la casilla «Activar buzón» activa; ver más abajo.

## Paso a paso

### Dejar que ContApp revise solo

No tienes que hacer nada: basta con que el cliente esté activo (no archivado) y tenga la clave SOL «Configurada» o «Verificada».

- La primera revisión del día es de madrugada, dentro de la **ventana nocturna de Lima: de 00:00 a 06:00**. Cada cliente cae a una hora distinta de esa ventana para no saturar SOL.
- Después se repite con la frecuencia de tu plan: una vez al día, dos veces al día, cada 4 horas o cada hora ([módulo 04](04-planes-y-limites.md)).
- Un cliente que nunca se revisó entra en la ronda siguiente (como máximo, unos 15 minutos después de guardar su clave).

**Resultado esperado:** en «Trabajos» aparece «Revisión de buzón SOL» por cada cliente revisado, y los mensajes nuevos llegan a la bandeja. Un cliente archivado, sin clave SOL o con la clave «Inválida» no se revisa.

### Pedir una revisión al momento

1. Abre la ficha del cliente (o su «Buzón SOL»).
2. Pulsa «Revisar buzón ahora».

**Resultado esperado:** «Revisión encolada.» con el enlace «Ver en el panel de trabajos». En «Trabajos», «Revisión de buzón SOL» pasa a «Completado» en unos segundos, y la campana te avisa al terminar. Tu pedido pasa delante de las revisiones programadas.

- Si ya había una revisión en marcha verás «Ya hay una revisión en curso.»: no se duplica.
- Se puede pedir como máximo una vez cada 10 minutos por cliente (contando también la última revisión terminada). Antes de eso verás «Se revisó hace poco. Podrás pedirlo de nuevo en N min.».
- El botón queda deshabilitado, con el motivo debajo, si el cliente está archivado («El cliente está archivado y es de solo lectura.»), no tiene clave SOL («Primero guarda la clave SOL del cliente.») o la tiene inválida («La clave SOL fue rechazada por SUNAT. Actualízala para revisar el buzón.»).

### Ver la bandeja de todos tus clientes

1. En el menú, haz clic en «Buzones» (en celular está en la barra inferior). Se abre `/buzon`.
2. La bandeja abre en «Pendientes»: los mensajes que nadie del equipo atendió todavía, del más reciente al más antiguo.
3. Pulsa «Críticos pendientes» para ver solo los críticos sin atender.
4. Para afinar, usa los filtros (se aplican al cambiarlos; en celular, botón «Filtros» y luego «Aplicar»):
   - «N.° de documento»: el número que trae el asunto, por ejemplo `0150140012345`. Solo dígitos y guiones, de 6 a 30 caracteres; si no, ves «El número de documento solo lleva dígitos y guiones (de 6 a 30 caracteres).». Busca el número completo, no una parte.
   - «Atención»: «Pendientes», «Atendidos», «Históricos» o «Todos».
   - «Categoría»: «Todas», «Críticos (todas las categorías críticas)» o una categoría.
   - «Leído en SUNAT»: «Todos», «Leídos» o «No leídos».
   - «Desde» y «Hasta»: fechas del mensaje.
   - «Cliente»: elegir uno te lleva a la bandeja de ese cliente.
   - «Solo donde soy responsable» e «Incluir archivados».
5. Si hay más de 50 mensajes, pulsa «Cargar más» al final.

**Resultado esperado:** solo ves mensajes de clientes que puedes ver. Los críticos muestran la etiqueta roja «Crítico · <categoría>», por ejemplo «Crítico · Coactiva». La columna «N.° de documento» muestra el número o «—» si el asunto no trae uno.

### Ver el buzón de un cliente

1. En la ficha del cliente, haz clic en «Buzón SOL» (en el encabezado, junto a «Compras», «Ventas» y «Reglas aprendidas»). También llegas desde la columna «Buzón» del listado de clientes.
2. Se abre «Buzón SOL» (`/clientes/<id>/buzon`): la misma bandeja, fijada en ese cliente, con «Revisar buzón ahora» arriba, «Volver al cliente» y la línea «Última revisión: <fecha>» (o «Este buzón aún no se revisó.»).

### Leer un mensaje y obtener su contenido

Con el buzón real y sin la casilla «Activar buzón», antes de empezar mira la columna «Lectura en SUNAT». ContApp solo abre por ti un mensaje que SUNAT **ya da por leído**. Si dice «No leído en SUNAT», ábrelo primero en SOL tú mismo; ver «Abrir en SUNAT y los no leídos» más abajo. Con la casilla activa, ContApp también abre los no leídos (ver «Activar buzón»). Con el simulador no hay esa restricción.

1. En la bandeja, haz clic en el asunto del mensaje. Se abre su detalle al costado (en celular, a pantalla completa, con «Volver»). Desde «Buzones», el mensaje se abre en la bandeja de su cliente.
2. Arriba ves el asunto, el remitente, la etiqueta de crítico si corresponde y la fecha. Mientras nadie lo haya abierto, dice «El contenido aún no se obtuvo.».
3. Pulsa «Abrir en SUNAT». Lee el aviso «¿Abrir este mensaje en SUNAT?»: «Para obtener el contenido se abrirá el mensaje en el portal de SUNAT y SUNAT puede marcar este mensaje como leído. Esta acción no se deshace.».
4. Pulsa «Confirmar» (o «Cancelar»).

**Resultado esperado:** primero «Apertura encolada.» con «Ver en el panel de trabajos» (en «Trabajos» aparece «Apertura de mensaje SOL»). Sin salir de la pantalla, en unos segundos el detalle muestra el contenido como texto, el aviso «El contenido ya se obtuvo.» y, si trae, la sección «Adjuntos» con cada archivo y su tamaño. Haz clic en el nombre de un adjunto para descargarlo. Desde entonces cualquiera con `buzon.ver` lee el contenido sin que ContApp vuelva a entrar a SUNAT. Si el contenido no aparece, vuelve a abrir el mensaje.

Con el buzón real, los adjuntos salen distinto: ves el nombre y el tamaño, pero con el aviso «No descargable desde ContApp: ábrelo en SOL». ContApp nunca descarga adjuntos del portal real. En la bandeja, junto al asunto, ves «N adjuntos» para saber que el mensaje trae archivos aunque aún no lo hayas abierto.

### Leer una constancia de notificación

Si el mensaje es una constancia de notificación de SUNAT, ContApp la muestra como texto legible en lugar de los datos crudos. Tiene estas líneas, en este orden:

- El título **«Constancia de Notificación»**.
- «La presente constancia acredita el depósito de la <documento que indica SUNAT> de conformidad con lo establecido en el Artículo 10 de la Resolución de Superintendencia N° 014-2008/SUNAT y modificatorias.»
- «Fecha de depósito: <fecha>», tal como la manda SUNAT.
- «Destinatario: <razón social> (RUC <número>)». Si SUNAT no trae el nombre o el RUC, esa línea no sale.
- La nota sobre el inciso b) del artículo 104° y el artículo 106° del T.U.O. del Código Tributario.

Los datos salen tal como los manda SUNAT, así que un carácter mal codificado (por ejemplo, «Resoluci?n» en lugar de «Resolución») se ve igual que en SOL. Si el mensaje trae otro formato, o un dato pasa de 500 caracteres, verás en su lugar: «Este mensaje llegó con un formato que ContApp aún no muestra. Ábrelo en SOL para verlo.». Un mensaje de texto normal se ve tal cual, como hasta ahora. Las constancias que ya tenías obtenidas se ven así, sin volver a SUNAT.

### Marcar un mensaje como atendido

1. Abre el mensaje. Debajo del contenido está el bloque de atención con el estado «Pendiente».
2. Escribe un «Comentario» (hasta 500 caracteres; el contador muestra «N/500»). Es **obligatorio en un crítico**: sin él, el botón no se activa y ves «El comentario es obligatorio para marcar un mensaje crítico.».
3. Pulsa «Marcar como atendido».

**Resultado esperado:** el bloque dice «Atendido por <nombre> · <fecha>» con tu comentario, el botón cambia a «Deshacer» y el «Historial de atención» suma «<nombre> Marcó como atendido». El mensaje sale de «Pendientes». En SUNAT no cambia nada: «Lectura en SUNAT» sigue igual.

No hace falta haber abierto el contenido para atender un mensaje.

### Deshacer la atención

1. Abre un mensaje atendido.
2. Si quieres, escribe un «Comentario» (opcional) y pulsa «Deshacer».

**Resultado esperado:** el mensaje vuelve a «Pendiente» (o a «Histórico», si lo era) y el historial suma «<nombre> Deshizo la atención». Puede deshacer cualquiera con `buzon.atender`, no solo quien marcó.

### Marcar varios a la vez

1. En la bandeja, marca la casilla de cada mensaje («Seleccionar <asunto>»).
2. Arriba aparece «N seleccionados» y el botón «Marcar como atendidos». Púlsalo.
3. En la ventana «Marcar como atendidos» («Se marcarán N mensajes como atendidos.»), escribe un «Comentario» (obligatorio si alguno es crítico) y pulsa «Confirmar».

**Resultado esperado:** «N atendidos, M ya estaban atendidos». El máximo es 100 por vez («Máximo 100 mensajes por vez.»). Deshacer es siempre de uno en uno.

### Ver qué clientes tienen mensajes nuevos

1. En «Clientes», mira la columna «Buzón»: «N nuevos» y, en rojo, «N críticos». Haz clic para ir al buzón del cliente.
2. Marca el filtro «Con mensajes nuevos» para ver solo esos clientes.

**Resultado esperado:** el número baja cuando atiendes mensajes (al recargar). Un cliente sin mensajes nuevos no muestra nada en esa columna.

## El buzón real: qué cambia y por qué está cerrado

Esta sección es para quien decide si se activa el buzón real. Los usuarios del estudio no hacen nada distinto: usan las mismas pantallas. Solo quien tiene `buzon.autorizar_lectura` puede activar la casilla «Activar buzón» de un cliente (ver más abajo).

**Qué hace.** Con `SOL_PORTAL=playwright`, el worker entra a SOL con un navegador, abre «Buzón Electrónico» desde el menú y lee la lista de mensajes que el propio visor de SUNAT trae. Recorre las bandejas de notificaciones y de mensajes, página por página, hasta 200 mensajes por revisión. Hace un solo ingreso y un solo «Salir» por revisión y por cliente. Con la casilla «Activar buzón» activa, abre también en esa misma sesión hasta 10 mensajes sin contenido (ver más abajo).

**Lo que no hace.**
- **No marca nada como leído**, salvo con la casilla «Activar buzón» activa. Sin ella, todo pedido que abre un mensaje (detalle, texto, adjuntos) está bloqueado mientras solo listas. El visor de SUNAT intenta abrir el primer mensaje tras cada listado: ContApp lo frena siempre, también con la casilla activa.
- **No descarga adjuntos.**
- **No escribe en SUNAT:** no responde, no archiva, no etiqueta.
- **No usa carpetas personales ni etiquetas** del buzón.

**La puerta de producción.** En producción (`NODE_ENV=production`), el buzón real **no se enciende solo** aunque pongas `playwright`. Exige una variable más, `SOL_PUERTA_BUZON`, que lleva la fecha (`AAAA-MM-DD`) de un acta: la prueba en la que, con un mensaje no leído real y autorización escrita del titular, se comprobó que listar no lo marca como leído. Un cliente con la casilla «Activar buzón» activa no la necesita. Para los demás, sin esa puerta:

- El buzón responde «no disponible»: no se capturan mensajes reales.
- La verificación de la clave SOL real ([módulo 06](06-credenciales-y-trabajos.md)) **sí funciona**; la puerta bloquea solo el buzón.
- El arranque del worker continúa y deja un aviso que nombra la variable, sin su valor.

**Estado hoy.** La puerta está **cerrada**: falta la prueba con un no leído real autorizado y la prueba de listado entre 00:00 y 06:00. Para ti significa que, en producción, **el buzón real todavía no revisa los clientes sin la casilla «Activar buzón»**: sigue siendo trabajo del equipo técnico abrirla para ellos. Los clientes con la casilla activa sí se revisan en producción sin esa puerta. Fuera de producción (desarrollo), el buzón real puede probarse solo con RUC autorizados en `SOL_RUCS_PERMITIDOS`.

**Qué ves en la bandeja con el buzón real.**
- Los mensajes son los del buzón del cliente en SOL, del más reciente al más antiguo, con la fecha y la lectura que SUNAT informa.
- «Lectura en SUNAT» se actualiza en cada revisión. Si alguien lee el mensaje en SOL, lo verás «Leído en SUNAT» en la revisión siguiente.
- «Atendido» sigue siendo solo tuyo: una revisión nueva no lo cambia.
- Un mismo mensaje no se duplica por revisar de nuevo.

**La ventana nocturna.** Las revisiones programadas arrancan entre 00:00 y 06:00 de Lima y después siguen la frecuencia de tu plan. Quien administra la plataforma puede mover la ventana (inicio y duración) en la base de datos y rige sin reiniciar. No es una opción de la pantalla.

### Errores propios del buzón real

En «Trabajos», «Revisión de buzón SOL» puede terminar con error. El panel muestra solo el motivo, no el detalle.

| Situación | Qué ves en «Trabajos» | Qué significa y qué hacer |
|---|---|---|
| El usuario SOL no tiene la opción «Buzón Electrónico» en su menú (perfil insuficiente, común en usuarios secundarios). | «El portal de SUNAT cambió» | El usuario no tiene permiso al buzón. Pide al cliente que active el perfil en SOL o usa el usuario principal. No se reintenta y la clave no pasa a «Inválida». |
| SOL pidió captcha, un código de doble factor o mostró una pantalla desconocida. | «El portal de SUNAT cambió» | Entra a SOL con el cliente y revisa. ContApp nunca pide ni escribe el código. No se reintenta. |
| La respuesta del visor no tiene la forma esperada. | «El portal de SUNAT cambió» | Avisa al equipo técnico. No se guarda nada de esa página. |
| El buzón tiene más mensajes de los que se pueden recorrer (más de unos 500 por bandeja) y pediste «Abrir en SUNAT». | «El portal de SUNAT cambió» | No se reintenta. Abre ese mensaje en SOL. |
| SUNAT no respondió o el navegador falló. | «En cola» entre reintentos y, si sigue, «SUNAT no responde» | Espera y vuelve a pedir la revisión. |
| Se abrió un mensaje sin la casilla «Activar buzón» y SUNAT lo marcó como leído. | «SUNAT marcó el mensaje como leído al abrirlo (no se reintenta)» | Es una alerta: avisa al equipo técnico. Revisa el buzón en SOL. |
| La clave SOL fue rechazada. | «Credencial inválida» | La clave pasa a «Inválida», como en el simulador. |
| No se pudo descifrar la clave guardada. | «No se pudo leer la credencial guardada. Vuelve a ingresarla en el cliente.» | Guarda la clave otra vez ([módulo 06](06-credenciales-y-trabajos.md)). Sin reintentos. |

<!-- VERIFICAR: si perfil_insuficiente, mfa_obligatorio y captcha generan un aviso en la campana para el responsable del cliente (la spec 045/046 lo propone; en el código solo comprobé el motivo «El portal de SUNAT cambió» en el panel) -->

### Abrir en SUNAT y los no leídos

«Abrir en SUNAT» sigue pidiendo confirmación y el permiso `buzon.marcar_leido`. Con el buzón real, la regla para los no leídos depende de la casilla **«Activar buzón»** del cliente (ver más abajo).

- **Sin la casilla**, solo se abre un mensaje que SUNAT **ya da por leído**. Si el mensaje figura «No leído en SUNAT», ContApp no lo abre. Al confirmar ves «Este mensaje aún no está leído en SUNAT. Ábrelo primero en SOL para no marcarlo desde ContApp.».
- **Con la casilla activa**, «Abrir en SUNAT» también abre un no leído, con la misma confirmación, y SUNAT lo marca como leído.
- **Por qué sin la casilla.** Abrir un no leído lo marca como leído en SUNAT, y eso no se deshace. Según la propia constancia, la notificación surte efecto el día hábil siguiente al depósito: abrir el mensaje no cambia esa fecha. Lo que se pierde es la señal de «no leído» en SOL, y ContApp deja registro de la apertura.
- **Qué hacer sin la casilla.** Abre el mensaje en SOL. En la revisión siguiente figurará «Leído en SUNAT» y entonces «Abrir en SUNAT» sí te trae el contenido.
- El permiso de abrir vale una sola vez por mensaje. El detalle automático de otro mensaje sigue bloqueado.

### Activar buzón (lectura completa del cliente)

La casilla **«Activar buzón»** está en la ficha del cliente, en la pantalla de Clientes. Es la autorización del titular para que ContApp abra en SUNAT **todos** los mensajes de ese cliente, también los no leídos. Sin ella, ContApp no abre ningún mensaje no leído.

- **Quién la cambia.** Quien tiene el permiso `buzon.autorizar_lectura`: el Dueño y el Administrador lo tienen por omisión, y un rol personalizado también puede recibirlo. Sin ese permiso, la casilla se ve deshabilitada.
- **Confirmación.** Al marcarla, ContApp pide confirmar este texto: «ContApp abrirá en SUNAT todos los mensajes de este cliente, también los no leídos. SUNAT los marcará como leídos y eso no se deshace. Confirmo que el titular autoriza esta lectura.». Si no confirmas, la casilla no se activa.
- **Qué hace.** Después de cada revisión (la automática o la que pides con «Revisar buzón ahora»), ContApp trae el contenido de los mensajes del cliente que todavía no lo tienen, **leídos y no leídos**, de los más recientes a los más antiguos. Como máximo **10 por revisión**, en un solo ingreso a SOL: la revisión entra una vez y sale con «Salir». Lo que quede pasa a las revisiones siguientes, de 10 en 10. Los mensajes que abre quedan con su contenido, y los no leídos pasan a «Leído en SUNAT».
- **Los críticos también.** Un mensaje crítico se abre solo igual que los demás, y sigue saliendo el aviso de crítico en la campana.
- **Si una apertura falla.** Ese mensaje espera 24 horas y luego vuelve a intentarse, detrás de los que nunca fallaron; así un mensaje que falla no frena a los demás. Mientras espera puedes traerlo con «Abrir en SUNAT». Si el problema es de la cuenta (clave rechazada, captcha, doble factor, perfil sin buzón o servicio no disponible), no se marca ningún mensaje: la revisión se corta y la siguiente lo vuelve a intentar.
- **«Abrir en SUNAT».** Con la casilla activa, también abre un no leído, con la misma confirmación y el permiso `buzon.marcar_leido`.
- **Qué queda registrado.** Cada apertura automática queda en «Auditoría». Activar y desactivar la casilla también queda ahí, con quién y cuándo, y el valor antes y después.
- **Cómo desactivarla.** Desmárcala. Vuelve la regla de siempre: ContApp no abre los no leídos. Desactivarla no deshace lo que SUNAT ya marcó como leído. Se puede desactivar siempre, también en un cliente archivado; activarla en un archivado no se puede.
- **Sin la casilla.** Todo queda como en «Abrir en SUNAT y los no leídos».

## Qué ves en pantalla

![Bandeja «Buzones» con los mensajes de los clientes, los críticos en rojo y los filtros](web/img/buzon.png)

*La bandeja «Buzones»: arriba, los accesos «Pendientes» y «Críticos pendientes» y los filtros; debajo, cada mensaje con su cliente, asunto, categoría, fecha, lectura en SUNAT y estado de atención.*

![Detalle de un mensaje del buzón con su bloque de atención](web/img/buzon-detalle.png)

*Un mensaje ya abierto en SUNAT: asunto, remitente, etiqueta de crítico y fecha; el contenido como texto; el bloque de atención con el comentario y «Marcar como atendido»; y la sección «Adjuntos» con cada archivo y su tamaño.*

### Columnas de la bandeja

| Columna | Qué muestra |
|---|---|
| (casilla) | Solo con `buzon.atender`, para marcar en lote. Deshabilitada en clientes archivados. |
| «Cliente» | Razón social (con «(archivado)» si corresponde). No sale en el buzón de un cliente. |
| «Asunto» | Enlace al detalle del mensaje. Con el buzón real, puede traer «N adjuntos» al lado. |
| «N.° de documento» | El número que ContApp encontró en el asunto (por ejemplo, tras «N°» o «Nro.»), o «—». |
| «Categoría» | «Crítico · Coactiva», «Crítico · Resolución de determinación», «Crítico · Resolución de multa», «Crítico · Requerimiento de fiscalización» (en rojo) u «Otro». |
| «Fecha» | Fecha y hora de Lima del mensaje. |
| «Lectura en SUNAT» | «Leído en SUNAT» o «No leído en SUNAT», según la última revisión. |
| «Atención» | «Pendiente», «Atendido» (con «por <nombre>») o «Histórico». |

En celular cada mensaje es una tarjeta con el nombre de cada columna delante de su dato.

### Estados de atención

| Estado | Qué significa |
|---|---|
| «Pendiente» | Nadie del equipo lo atendió. Cuenta como «nuevo» en el listado de clientes. |
| «Atendido» | Alguien lo marcó, con fecha y comentario. Es un control **interno** de tu estudio. |
| «Histórico» | Llegó en la **primera** revisión del cliente y tiene más de 30 días. No sale en «Pendientes» ni cuenta como nuevo, para que el arranque no te llene la bandeja de mensajes viejos. Se ve en «Históricos» y «Todos» y se puede atender. |

### Mensajes críticos y avisos

| Categoría | Ejemplos de asunto que reconoce |
|---|---|
| Coactiva | «Resolución de Ejecución Coactiva…» |
| Resolución de determinación | «Resolución de Determinación…», «R.D. …» |
| Resolución de multa | «Resolución de Multa…», «Res. de Multa…», «R.M. …» |
| Requerimiento de fiscalización | «Requerimiento de Fiscalización…», «REQ. …» |

ContApp reconoce el asunto aunque venga con o sin tildes, en mayúsculas o abreviado. Ante la duda, lo trata como crítico.

Cuando entra un crítico nuevo, la campana muestra «Mensaje crítico en el buzón SOL de <cliente>: <categoría>», por ejemplo «Mensaje crítico en el buzón SOL de PRUEBA CONTRIBUYENTE S.A.C.: Coactiva». Le llega al **responsable** del cliente o, si no tiene, a todos los Dueños y Administradores activos. Al hacer clic se abre ese mensaje en el buzón del cliente ([módulo 11](11-auditoria-y-notificaciones.md)).

### Adjuntos

| Lo que ves junto al nombre | Qué significa |
|---|---|
| El tamaño (por ejemplo «153 B» o «2 KB») | Se puede descargar con un clic. |
| «Tipo de archivo no permitido» | No es PDF, XML, PNG, JPG ni ZIP. No se guarda. |
| «Supera los 20 MB» | El adjunto pasa el tope. No se guarda. |
| «No descargable desde ContApp: ábrelo en SOL» | Buzón real: ContApp muestra nombre y tamaño, pero nunca descarga adjuntos de SOL. Ábrelo en el portal. |
| «Superó el tope de 50 MB del mensaje» | Entre todos los adjuntos del mensaje se pasó el tope. |

Los nombres raros o peligrosos se limpian antes de mostrarse. El contenido del mensaje siempre se muestra como texto simple.

## Reglas y límites

- **Revisar no marca como leído, salvo con la casilla «Activar buzón».** Sin ella, las revisiones automáticas y «Revisar buzón ahora» solo leen la lista de mensajes, y lo único que entra al mensaje en SUNAT es «Abrir en SUNAT», con confirmación y registrado en la auditoría. Con la casilla activa, la revisión también abre hasta 10 mensajes sin contenido, y cada apertura queda en la auditoría.
- **Hasta 200 mensajes por revisión,** de los más recientes a los más antiguos. Si el buzón tiene más, entran en las revisiones siguientes.
- **«Atendido» no es «leído».** Son dos cosas distintas: «Lectura en SUNAT» la da SUNAT; «Atendido» lo decide tu equipo. Una revisión nueva nunca cambia la atención.
- **Primera revisión:** solo se avisan los críticos de los últimos 30 días. Los más antiguos quedan como críticos «Histórico», sin aviso. Una coactiva vieja que llegue así solo se ve en «Históricos» o «Todos»: revísalos al dar de alta un cliente.
- **Un aviso por mensaje.** Revisar de nuevo el mismo buzón no repite avisos.
- **Clave rechazada:** la clave SOL pasa a «Inválida», te llega el aviso de credencial y la revisión se detiene sin reintentar. Lo que ya se guardó se conserva y la siguiente revisión, con la clave corregida, continúa donde quedó. Tras corregirla puedes pedir «Revisar buzón ahora» enseguida.
- **Cliente archivado:** no se revisa, no se abre ni se atiende («El cliente está archivado y es de solo lectura.»), pero sus mensajes y su historial se siguen viendo. La casilla «Activar buzón» sí se puede desactivar en un archivado.
- **Solo lectura del buzón.** ContApp no responde ni sube documentos a SUNAT.
- **El número de documento sale del asunto.** ContApp lo toma si va pegado a un marcador como «N°», «Nro.» o «número», con 6 a 30 dígitos y guiones. Si no lo reconoce, queda «—» y el mensaje se sigue viendo y atendiendo igual. El filtro busca el número exacto.
- **Con el buzón real y sin la casilla «Activar buzón», no leído significa no abrir.** Ver «Abrir en SUNAT y los no leídos» y «Activar buzón».
- **La ventana nocturna es 00:00 a 06:00 de Lima.** Tu pedido manual con «Revisar buzón ahora» no depende de ella.
- **Sin correo.** El aviso de crítico solo llega a la campana.
- **La bandeja no se actualiza sola.** Se vuelve a leer al cambiar un filtro, al atender o al volver a la pestaña.

| Mensaje que ves | Por qué | Qué hacer |
|---|---|---|
| «Este mensaje aún no está leído en SUNAT. Ábrelo primero en SOL para no marcarlo desde ContApp.» | Buzón real sin la casilla «Activar buzón»: abrirlo desde ContApp lo marcaría como leído. | Ábrelo en SOL y espera la revisión siguiente. |
| «Se revisó hace poco. Podrás pedirlo de nuevo en N min.» | Pasaron menos de 10 minutos desde el último pedido o la última revisión. | Espera los minutos que indica. |
| «Primero guarda la clave SOL del cliente.» | El cliente no tiene clave SOL. | Guárdala en su ficha ([módulo 06](06-credenciales-y-trabajos.md)). |
| «La clave SOL fue rechazada por SUNAT. Actualízala para revisar el buzón.» | La clave SOL está «Inválida». | Guarda la clave correcta. |
| «El cliente está archivado y es de solo lectura.» | El cliente está archivado. | Reactívalo ([módulo 05](05-clientes.md)). |
| «El comentario es obligatorio para marcar un mensaje crítico.» | Quisiste atender un crítico sin comentario. | Escribe qué se hizo con el mensaje. |
| «Otra persona ya cambió este mensaje.» | Alguien atendió o deshizo el mensaje mientras lo tenías abierto. | Mira el estado actualizado y decide de nuevo. |
| «La fecha «Desde» no puede ser posterior a «Hasta».» | Las fechas del filtro están al revés. | Corrígelas. |
| «No se encontró lo que buscas.» | El cliente no existe o no está asignado a ti. | Pide que te asignen ([módulo 03](03-equipo-roles-asignaciones.md)). |

## Pruébalo con los datos de prueba

Usa el cliente `20700000002` («PRUEBA CONTRIBUYENTE S.A.C.») con su clave SOL guardada (`PRUEBA01` / `CLAVEPRUEBA1`) y entra como `ua@seed.contapp.test`.

El simulador del buzón lee `fixtures/sol/buzon/20700000002.json`: diez mensajes de octubre de 2026, todos del remitente «SUNAT - BUZÓN ELECTRÓNICO (PRUEBA)».

| Asunto | Categoría | Lectura en SUNAT | Adjuntos |
|---|---|---|---|
| «Resolución de Ejecución Coactiva N.° 0123-2026/SUNAT» (30/10) | Crítico · Coactiva | No leído | un PDF |
| «NOTIFICACIÓN DE RESOLUCIÓN DE DETERMINACIÓN N° 012-003-0001234» (29/10) | Crítico · Resolución de determinación | No leído | un PDF y un XML |
| «Res. de Multa N.° 152-002-0000456» (28/10) | Crítico · Resolución de multa | No leído | un PNG |
| «R.M. N.° 152-002-0000789 - Resolución de multa» (27/10) | Crítico · Resolución de multa | Leído | — |
| «Requerimiento de Fiscalización - Carta N.° 26-0011» (26/10) | Crítico · Requerimiento de fiscalización | No leído | un ZIP y dos de nombre hostil |
| «REQ. 2026-0098: SUSTENTO DE OPERACIONES» (25/10) | Crítico · Requerimiento de fiscalización (por duda) | No leído | — |
| «Boletín informativo: calendario de obligaciones mensuales» (24/10) | Otro | Leído | — |
| «Constancia de presentación de declaración del periodo 2026-09» (22/10) | Otro | Leído | un PDF |
| «Aviso: actualice sus datos de contacto» (20/10) | Otro | No leído | — |
| «Respaldo completo del buzón (archivo muy grande)» (18/10) | Otro | Leído | un ZIP de 25 MB |

Qué mensajes salen en «Pendientes» y cuáles como «Histórico» depende del día en que hagas la **primera** revisión (la regla de los 30 días). Revisando el 22 de noviembre de 2026, los siete primeros salen pendientes, los seis críticos avisan en la campana, y los tres últimos quedan «Histórico».

1. **Revisar ahora.** En la ficha del cliente, pulsa «Revisar buzón ahora». Debe salir «Revisión encolada.». Con «Ver en el panel de trabajos» verás «Revisión de buzón SOL» → «Completado». Si ContApp ya lo revisó solo hace menos de 10 minutos, verás «Se revisó hace poco…»: espera o sigue con los mensajes ya capturados.
2. **Avisos.** La campana suma los críticos: «Mensaje crítico en el buzón SOL de PRUEBA CONTRIBUYENTE S.A.C.: Coactiva», y uno por cada crítico. Haz clic en el de «Coactiva»: se abre ese mensaje en «Buzón SOL», con «Crítico · Coactiva» y «El contenido aún no se obtuvo.».
3. **Bandeja.** En el menú, «Buzones». En «Pendientes» están los siete primeros. Pulsa «Críticos pendientes»: quedan los seis críticos. En «Atención» elige «Históricos» para ver los otros tres.
4. **Abrir.** Abre la coactiva y pulsa «Abrir en SUNAT»: sale «¿Abrir este mensaje en SUNAT?». Pulsa «Confirmar»: «Apertura encolada.» y, en unos segundos, el contenido «Se le notifica la Resolución de Ejecución Coactiva N.° 0123-2026.», «El contenido ya se obtuvo.» y en «Adjuntos» `resolucion-coactiva-0123.pdf`. Haz clic para descargarlo. En «Trabajos» verás «Apertura de mensaje SOL» → «Completado».
5. **Contenido seguro.** Abre en SUNAT la resolución de determinación: su contenido original trae HTML con un script, pero verás solo el texto «Se notifica la Resolución de Determinación de prueba.», sin que se ejecute nada. En «Adjuntos» salen `determinacion-0001234.pdf` (153 B) y `anexo-0001234.xml` (84 B).
6. **Adjuntos rechazados.** Abre en SUNAT el requerimiento «Carta N.° 26-0011»: el ZIP se descarga, y los dos adjuntos de nombre hostil (programas `.exe` disfrazados) salen con «Tipo de archivo no permitido». En el «Respaldo completo del buzón» (en «Históricos»), el ZIP de 25 MB sale con «Supera los 20 MB».
7. **Atender un crítico.** En la coactiva, pulsa «Marcar como atendido» sin comentario: el botón no se activa y ves «El comentario es obligatorio para marcar un mensaje crítico.». Escribe «Se coordinó con el cliente el pago» y márcalo. Verás «Atendido por Usuario A · <fecha>», el comentario y el historial. Vuelve a «Pendientes»: la coactiva ya no está.
8. **Deshacer.** Abre la coactiva desde «Atención» → «Atendidos» y pulsa «Deshacer»: vuelve a «Pendiente».
9. **Lote.** En «Pendientes», marca el boletín y la «REQ. 2026-0098», pulsa «Marcar como atendidos», escribe un comentario (la REQ es crítica) y «Confirmar»: «2 atendidos, 0 ya estaban atendidos».
10. **Indicador.** En «Clientes», la columna «Buzón» del cliente muestra cuántos nuevos y cuántos críticos quedan. Marca «Con mensajes nuevos»: solo aparecen clientes con pendientes.
11. **Leído en SUNAT.** Pasados 10 minutos, pulsa otra vez «Revisar buzón ahora». La coactiva que abriste debería pasar a «Leído en SUNAT», porque el simulador la marcó al abrirla. Su atención no cambia.
12. **Sin permiso.** Entra con un usuario Lectura asignado al cliente: ve la bandeja y los mensajes, pero no «Abrir en SUNAT», ni las casillas, ni el bloque para comentar.
13. **Auditoría.** Como Dueño, en «Auditoría», verás «Pidió revisar el buzón SOL», «Pidió abrir un mensaje del buzón SOL», «Obtuvo el contenido de un mensaje del buzón SOL», «Vio el contenido de un mensaje del buzón SOL», «Descargó un adjunto del buzón SOL», «Marcó como atendido un mensaje del buzón SOL» y «Deshizo la atención de un mensaje del buzón SOL». Ninguno muestra el asunto, el contenido ni tu comentario.

**Clave rechazada.** Guarda la clave SOL `clave-errada` (el centinela del simulador) y pulsa «Revisar buzón ahora». La revisión termina con error, la clave pasa a «Inválida» y te llega «La clave SOL de PRUEBA CONTRIBUYENTE S.A.C. fue rechazada por SUNAT. Actualízala para seguir trabajando.». El botón queda deshabilitado con «La clave SOL fue rechazada por SUNAT. Actualízala para revisar el buzón.». Guarda otra vez `CLAVEPRUEBA1` para seguir.

**Otro RUC.** Un cliente sin archivo propio recibe un buzón inventado por el simulador, siempre igual para el mismo RUC, con mensajes de cada categoría.

**El número de documento.** Con los asuntos de prueba, mira la columna «N.° de documento»: «NOTIFICACIÓN DE RESOLUCIÓN DE DETERMINACIÓN N° 012-003-0001234» muestra `012-003-0001234`, y «Res. de Multa N.° 152-002-0000456» muestra `152-002-0000456`. «Boletín informativo: calendario de obligaciones mensuales» muestra «—». Escribe `012-003-0001234` en el filtro «N.° de documento»: queda solo esa resolución. Escribe `012-003`: no sale nada, porque el filtro busca el número completo.

**El buzón real no se prueba con claves de prueba.** Para ver el buzón real hace falta una clave SOL real y autorización del titular. Eso no se hace en el entorno de práctica. Si lo activa el equipo técnico, ver el [módulo 19](19-sire-real.md).

## Problemas frecuentes

| Síntoma | Causa | Solución |
|---|---|---|
| No veo «Buzones» ni «Revisar buzón ahora». | Tu rol no tiene `buzon.ver`, o el cliente no está asignado a ti. | Revisa tu rol y tus asignaciones ([módulo 03](03-equipo-roles-asignaciones.md)). |
| «Revisar buzón ahora» está gris. | Cliente archivado, sin clave SOL o con la clave «Inválida». El motivo sale debajo del botón. | Reactiva el cliente o guarda la clave. |
| El trabajo «Revisión de buzón SOL» se queda «En cola». | El worker no está corriendo. | Levántalo ([módulo 01](01-preparar-entorno.md)). |
| «Abrir en SUNAT» termina diciendo «Este mensaje aún no está leído en SUNAT…». | Buzón real, sin la casilla «Activar buzón», y el mensaje es no leído. | Ábrelo en SOL; en la revisión siguiente se podrá abrir desde ContApp. Si quieres que ContApp los abra solos, quien tenga `buzon.autorizar_lectura` puede activar la casilla. |
| La casilla «Activar buzón» sale deshabilitada. | Tu rol no tiene `buzon.autorizar_lectura`. Por omisión solo lo tienen el Dueño y el Administrador. | Pide a un Dueño o Administrador que la active. |
| Con la casilla activa, un mensaje sigue sin contenido tras varias revisiones. | La revisión trae hasta 10 por vez, los más recientes primero; o la apertura automática de ese mensaje falló y está esperando 24 horas para reintentarse. | Espera las revisiones siguientes o tráelo ya con «Abrir en SUNAT». |
| Un adjunto dice «No descargable desde ContApp: ábrelo en SOL». | Buzón real: los adjuntos solo se ven como nombre y tamaño. | Descárgalo desde el portal SOL. |
| El buzón real no trae mensajes y «Trabajos» muestra un error. | La puerta de producción está cerrada, o el usuario SOL no tiene perfil de buzón. | Consulta con el equipo técnico; ver «El buzón real». |
| No encuentro un mensaje por su número. | El filtro busca el número exacto y ContApp no lo reconoció en el asunto («—» en la columna). | Escribe el número completo, con sus guiones, o búscalo por asunto y fecha. |
| La bandeja sale vacía después de revisar. | Estás en «Pendientes» y todo está atendido o es «Histórico», o un filtro lo oculta. | Elige «Todos» en «Atención» y limpia los filtros. |
| Llegó una coactiva vieja y no hubo aviso. | Era de más de 30 días en la primera revisión del cliente: quedó «Histórico». | Revisa «Históricos» al dar de alta un cliente. |
| No aparece «Abrir en SUNAT». | Tu rol es Lectura, el cliente está archivado o el contenido ya se obtuvo. | Pide a alguien con permiso que lo abra. |
| Abro un mensaje desde «Buzones» y termino en el buzón del cliente. | Así funciona: el detalle se abre en la bandeja de su cliente. «Volver» regresa a esa bandeja. | Usa el menú «Buzones» para volver a la bandeja general. |
| Un adjunto no baja al abrirlo en una pestaña nueva. | La descarga necesita los datos de tu sesión. | Haz clic normal sobre el nombre del adjunto. |
| Marqué un mensaje en otra pestaña y aquí sigue «Pendiente». | La bandeja no se actualiza sola. | Cambia de pestaña y vuelve, o recarga. |

## Comprueba lo aprendido

1. Un Asistente pulsa «Revisar buzón ahora» en un cliente. ¿Puede quedar algún mensaje marcado como leído en SUNAT por eso?
2. Marcas una coactiva como atendida. ¿Cambia «Lectura en SUNAT»? ¿Qué te pide ContApp antes?
3. Das de alta a un cliente con una resolución de multa de hace tres meses en su buzón. ¿Te llega aviso? ¿Dónde la encuentras?
4. Pides «Revisar buzón ahora» dos veces seguidas. ¿Qué pasa la segunda vez?
5. Un usuario Lectura dice que no puede leer el contenido de un mensaje. ¿Qué le falta y qué solución hay?
6. Con el buzón real y sin la casilla «Activar buzón», un mensaje figura «No leído en SUNAT». ¿Por qué ContApp no lo abre por ti y qué haces?
7. ¿Qué significa que la «puerta de producción» esté cerrada?

<details>
<summary>Soluciones</summary>

1. Sin la casilla «Activar buzón», no. La revisión solo lee la lista de mensajes, y solo «Abrir en SUNAT», con confirmación, entra al mensaje en el portal. Con la casilla activa, sí: la revisión abre hasta 10 mensajes sin contenido, también no leídos, y SUNAT los marca como leídos.
2. No: «Atendido» es un control interno de tu estudio. Por ser crítico, ContApp exige un comentario antes de marcarlo.
3. No llega aviso: en la primera revisión, los críticos de más de 30 días quedan como «Histórico». La encuentras en «Atención» → «Históricos» o «Todos».
4. Si la primera sigue en marcha, verás «Ya hay una revisión en curso.»; si ya terminó, «Se revisó hace poco. Podrás pedirlo de nuevo en N min.» (espera de 10 minutos).
5. Le falta el permiso `buzon.marcar_leido`, porque abrir puede marcar el mensaje como leído en SUNAT. Sin la casilla «Activar buzón», una persona con ese permiso (Asistente o superior) debe pulsar «Abrir en SUNAT»; después el usuario Lectura podrá leer el contenido. Con la casilla activa, la revisión trae el contenido sola, hasta 10 por revisión.
6. Porque abrirlo desde ContApp lo marcaría como leído en SUNAT, y eso no se deshace: se pierde la señal de «no leído» en SOL. Según la propia constancia, la notificación surte efecto el día hábil siguiente al depósito, así que abrirlo no cambia esa fecha. Lo abres tú en SOL y, en la revisión siguiente, ya figura leído y ContApp puede traer el contenido. Si quieres que ContApp lo abra solo, el cliente debe tener activada la casilla «Activar buzón».
7. Que en producción el buzón real no revisa los clientes sin la casilla «Activar buzón» mientras no exista la prueba autorizada de que listar no marca como leído. Los clientes con la casilla activa no dependen de esa puerta. La verificación de la clave SOL sí funciona; solo el buzón queda «no disponible».

</details>

## Para saber más

- Specs: [`docs/specs/023-buzones-captura/spec.md`](../specs/023-buzones-captura/spec.md) (captura, críticos, apertura y avisos) · [`docs/specs/024-bandeja-buzones/spec.md`](../specs/024-bandeja-buzones/spec.md) (bandeja, atención, históricos e indicador) · [`docs/specs/045-sol-base/spec.md`](../specs/045-sol-base/spec.md) (entrada real a SOL) · [`docs/specs/046-buzon-sol-real/spec.md`](../specs/046-buzon-sol-real/spec.md) y su [`cierre.md`](../specs/046-buzon-sol-real/cierre.md) (buzón real, ventana, puerta de producción, número de documento) · [`docs/specs/075-buzon-lectura-completa/spec.md`](../specs/075-buzon-lectura-completa/spec.md) (casilla «Activar buzón», lectura completa y constancias legibles). Plan y tareas en las mismas carpetas.
- Datos de prueba: [`fixtures/LEEME.md`](../../fixtures/LEEME.md) (buzón del contribuyente de prueba).
- Requisitos: RF-120 a RF-126, RF-160 · HU-32, HU-33, HU-34.
