# 11 · Auditoría y notificaciones

> Anterior: [10 · Generar el archivo SIRE](10-generar-archivo.md) · Siguiente: [12 · Un mes de trabajo de punta a punta](12-un-mes-de-punta-a-punta.md) · Índice: [00-indice.md](00-indice.md)

Al terminar este módulo vas a poder consultar quién hizo qué y cuándo en tu estudio, filtrar la auditoría por usuario, cliente, acción y fechas, ver el historial de un cliente, entender qué avisos te llegan a la campana y a quién, elegir cuáles te llegan también por correo, y reconocer el nombre del autor en el historial de las compras, el estado del periodo, el XML subido y las versiones del archivo.

## Para qué sirve

En un estudio con varias personas, tarde o temprano alguien pregunta: «¿quién excluyó esta compra?», «¿quién reabrió octubre?», «¿quién cambió el rol de Ana?». ContApp responde con dos herramientas:

- **Auditoría.** Un registro de todo lo importante que pasa en el estudio: ingresos, invitaciones, cambios de rol, clientes, credenciales, descargas, correcciones, cambios de estado y archivos generados. Es de **solo agregado**: nadie, ni el Dueño, puede editarlo ni borrarlo. Si por algún motivo una acción no se puede registrar, la acción tampoco se hace.
- **Notificaciones.** Avisos dentro de ContApp que te llegan solo a ti, cuando algo requiere tu atención: la clave de un cliente dejó de funcionar, llegó un mensaje crítico a su buzón SOL, terminó un trabajo que lanzaste o el plan está por llenarse. Tres de esos avisos (mensaje crítico del buzón, clave inválida y límite del plan) pueden llegarte **también por correo**, y puedes pedir un **resumen diario** cada mañana.

Piensa en la auditoría como el libro de actas del estudio, y en las notificaciones como los post-it que te deja la oficina en el escritorio. El correo es el post-it que te llega al celular cuando no estás frente a ContApp. La auditoría la revisa quien supervisa (de vez en cuando o cuando hay una duda); las notificaciones las miras todos los días.

## Quién puede usarlo

| Rol | Ver la auditoría (`/configuracion/auditoria`) | Ver sus notificaciones | Recibe «credencial inválida» | Recibe «límite del plan» |
|---|---|---|---|---|
| Dueño | Sí | Sí | Si es responsable del cliente, o si el cliente no tiene responsable | Sí |
| Administrador | Sí | Sí | Si es responsable del cliente, o si el cliente no tiene responsable | No |
| Contador | No | Sí | Si es responsable del cliente | No |
| Asistente | No | Sí | Si es responsable del cliente | No |
| Lectura | No | Sí | No (no puede ser responsable) | No |

- La auditoría pide el permiso `auditoria.ver`, que tienen el Dueño y el Administrador, y cualquier rol propio al que el estudio se lo haya dado. Para los demás, el enlace «Auditoría» no aparece en el menú, y si abren la dirección a mano ven «No tienes permiso para ver la auditoría.».
- Un rol propio con `auditoria.ver` y alcance «asignado» ve solo la auditoría de **sus clientes asignados**, con y sin filtros. Los registros que no son de un cliente (por ejemplo, un cambio de rol) **no los ve**. El Dueño y el Administrador ven todo el estudio.
- El enlace «Ver historial» de la ficha de un cliente (más abajo) aparece solo con `auditoria.ver`.
- Las preferencias de correo no piden permiso: **cada persona elige las suyas**, en cada estudio donde trabaja. Solo «Incluir todos los clientes del estudio» está limitado a Dueño y Administrador sin clientes asignados.
- El aviso de **mensaje crítico en el buzón SOL** llega a las mismas personas que el de credencial inválida: al responsable del cliente o, si no tiene, a todos los Dueños y Administradores activos ([módulo 14](14-buzones-sol.md)).
- Las notificaciones no piden permiso: cada persona ve **solo las suyas**. Además, una notificación de un cliente solo se ve mientras sigas teniendo acceso a ese cliente.

## Antes de empezar

- Haz el [módulo 03 · Tu equipo](03-equipo-roles-asignaciones.md): conviene tener al menos dos usuarios para ver distintos autores.
- Para ver los **correos** en tu computadora, configura `CORREO_PROVIDER=smtp` y abre Mailpit, como explica el [módulo 01](01-preparar-entorno.md). Con el valor por defecto (`consola`), el correo no se envía: se escribe en la terminal del worker.
- Para ver registros con contenido, haz antes algo de trabajo: crear un cliente ([módulo 05](05-clientes.md)), guardar credenciales ([módulo 06](06-credenciales-y-trabajos.md)), corregir compras ([módulo 08](08-compras.md)) y generar el archivo ([módulo 10](10-generar-archivo.md)).
- Usuarios de prueba del estudio sembrado: `ua@seed.contapp.test` (Dueño del «Estudio A (seed)») y `uab@seed.contapp.test` (Contador en los estudios A y B). La contraseña de desarrollo es `desarrollo-contapp-2026`: está en el repositorio y sirve **solo para pruebas locales** ([módulo 01](01-preparar-entorno.md)).

## Paso a paso

### Consultar la auditoría

1. Entra como Dueño o Administrador.
2. En el menú lateral, pulsa «Auditoría» (en celular, dentro de «Más»). Se abre la página «Auditoría» (`/configuracion/auditoria`).
3. Arriba verás el panel «Filtros de auditoría» y debajo la tabla «Registros de auditoría» con las columnas «Fecha», «Actor», «Acción», «Cliente» y «Detalle», **de la más reciente a la más antigua**.
4. Al abrir, la página muestra los **últimos 30 días** (hoy y los 29 anteriores, en hora de Lima), 50 registros a la vez. Para ver los anteriores, pulsa «Cargar más» al final.

**Resultado esperado:** puedes responder quién hizo algo, cuándo (hora de Lima) y sobre qué cliente.

### Filtrar la auditoría

Los filtros se combinan: un registro tiene que cumplir **todos** los que pongas. Cada cambio vuelve a consultar y empieza otra vez desde los registros más recientes.

| Filtro | Cómo se usa |
|---|---|
| «Usuario» | Elige a una persona de la lista (arranca en «Todos los usuarios»). Las personas que ya no están activas salen marcadas «(inactivo)». Muestra lo que hizo esa persona, incluidos los trabajos que lanzó. |
| «Cliente» | Escribe en «Busca por RUC o razón social» y elige de la lista (salen hasta 20, también los archivados, marcados «archivado»). Si no hay coincidencias: «Ningún cliente coincide con la búsqueda.». Borra el texto para quitar el filtro. |
| «Desde» y «Hasta» | Fechas en hora de Lima. «Hasta» incluye el día completo. «Desde» no puede ser posterior a «Hasta». |
| «Todo el historial» | Marca la casilla para quitar el límite de fechas. |
| «Acciones» | Marca una o varias acciones del catálogo (hasta 10; al llegar al tope: «Puedes elegir hasta 10 acciones.»). |

1. Elige lo que necesites. Por ejemplo, para saber quién excluyó una compra, marca la acción «Modificó compras» y, si quieres, fija el «Cliente».
2. Para volver a empezar, pulsa «Quitar usuario, cliente y acciones». Este botón **no toca las fechas**: para ver todo, marca «Todo el historial».
3. Los filtros viven en la dirección de la página. Puedes recargar sin perderlos, guardarla en favoritos o pasársela a un compañero.

**Resultado esperado:** solo los registros que cumplen todos los filtros. Si no hay ninguno, dice «No hay registros para los filtros elegidos.».

Dos avisos de la pantalla:

- Al filtrar por usuario verás «Los descifrados de credenciales no registran autor: al filtrar por usuario no aparecen en la lista.». Los «Descifró una credencial» los hace el sistema, no una persona.
- Si la dirección trae un filtro inválido: «Los filtros no son válidos. Revísalos e inténtalo de nuevo.». Si el cliente no existe o no tienes acceso a él: «No se encontró el cliente. Puede que no exista o que no tengas acceso a él.».

La auditoría **no se exporta** en esta versión.

### Ver el historial de un cliente

Es la forma más rápida de saber quién cambió qué en un cliente.

1. Entra a «Clientes» y abre el cliente. En el encabezado de su ficha, junto a «Compras», «Ventas» y los demás enlaces, pulsa «Ver historial». (Solo lo ves con el permiso `auditoria.ver`.)
2. Se abre la auditoría con ese cliente ya elegido y «Todo el historial» marcado, sin límite de fechas.
3. Lee la tabla, o agrega filtros (por ejemplo, una acción o un usuario).

**Resultado esperado:** para el cliente verás, entre otros, «Editó un cliente» con cada campo «antes → después», «Cambió el estado de un periodo» con «Abierto → Revisado», «Cambió el tipo de asignación de un cliente» con «Responsable → Colaborador», las credenciales con su autor y «Descifró una credencial» como «Sistema».

- «Modificó compras» trae el tipo de operación y la cantidad de filas, y un enlace **«Ver historial del periodo»** que te lleva a las compras de ese periodo, donde está el antes y después de cada compra. El enlace aparece solo si puedes ver clientes.
- Los registros que no son de un cliente (por ejemplo, «Cambió el rol de un miembro») **no salen** cuando filtras por cliente.
- Cuando un cliente se elimina del todo, su rastro en la auditoría se conserva sin datos personales y queda la acción «Cliente eliminado».

### Revisar tus notificaciones desde la campana

1. Mira la campana «Notificaciones» del menú: en escritorio está en el menú lateral, debajo de «Trabajos»; en celular, en la barra inferior. Si tienes avisos sin leer, muestra el número (con más de 99, «99+»).
2. Haz clic en la campana. Se abre el panel «Notificaciones» con las 10 más recientes (en escritorio, al lado del menú; en celular, encima de la barra inferior). Se cierra con Esc o con un clic fuera. Las no leídas salen en negrita y con «Sin leer».
3. Haz clic en una notificación: se marca como leída y te lleva a donde corresponde (la ficha del cliente, el mensaje en el «Buzón SOL» del cliente si es un mensaje crítico, o «Trabajos» si es de un trabajo sin cliente).
4. Para limpiar la campana de una vez, pulsa «Marcar todas como leídas».
5. Para ver más de 10, pulsa «Ver todas».

**Resultado esperado:** el número de la campana baja a medida que lees.

La campana se actualiza sola: cuando te llega un aviso nuevo, el número cambia sin recargar la página.

### Ver todas tus notificaciones

1. Desde el panel de la campana pulsa «Ver todas», o entra a `/notificaciones`.
2. Verás la página «Notificaciones», de la más nueva a la más vieja, con «Marcar todas como leídas» arriba y «Cargar más» al final.

Las notificaciones **no se borran a mano**: solo se marcan como leídas. ContApp las elimina solas a los **90 días** de creadas, leídas o no.

### Elegir qué avisos te llegan por correo

Cada persona decide, para sí misma y para cada estudio donde trabaja, qué avisos recibe también en su correo de acceso.

1. En el menú, pulsa «Correo» (está abajo, junto a «Cambiar contraseña»; en celular, dentro de «Más»). Se abre la página «Correo»: «Elige qué avisos quieres recibir en tu correo de acceso.».
2. Activa o apaga cada interruptor:
   - «Coactivas y avisos críticos del buzón»
   - «Clave SOL inválida»
   - «Límite del plan»
   - «Resumen diario a las 7:00, de lunes a viernes»
   - «Incluir todos los clientes del estudio» (solo si eres Dueño o Administrador **sin** clientes asignados)
3. Pulsa «Guardar».

**Resultado esperado:** «Guardamos tus preferencias.» Los cambios valen desde ese momento.

Cómo vienen de fábrica, si nunca entraste a esta página:

| Aviso por correo | Valor inicial |
|---|---|
| «Coactivas y avisos críticos del buzón» | Activado, para todos los roles. |
| «Clave SOL inválida» | Activado, para todos los roles. |
| «Límite del plan» | Activado solo para el Dueño; apagado para los demás. |
| «Resumen diario…» | **Apagado**. La primera vez, ContApp te invita a activarlo (siguiente apartado). |

«Trabajo terminado» **no tiene interruptor**: ese aviso se queda solo dentro de ContApp.

### Activar el resumen diario

1. Mientras no hayas decidido, verás una tarjeta con el texto «Recibe un resumen diario por correo» en la página «Notificaciones» y en «Mi cuenta → Correo».
2. Pulsa «Activar resumen» para recibirlo, o «Ahora no» para no recibirlo y que la tarjeta desaparezca. Solo se ofrece una vez; después lo cambias con el interruptor.

**Resultado esperado:** la tarjeta desaparece. Desde el siguiente día hábil recibes el resumen a las 7:00 (hora de Lima), de lunes a viernes.

Qué trae el resumen:

- **Tus clientes.** Aquellos donde eres responsable o colaborador y que no están archivados. Si eres Dueño o Administrador y no tienes asignaciones, puedes marcar «Incluir todos los clientes del estudio». Si después te asignan un cliente, esa marca deja de aplicar y la página lo avisa: «“Todos los clientes” ya no aplica: tu resumen solo incluye los clientes que tienes asignados.».
- **Mensajes del buzón SOL nuevos** desde el último resumen (o de las últimas 24 horas si es el primero), con los críticos aparte, y cuántos quedan **pendientes de atender**. Por cliente se lee, por ejemplo, «3 nuevos, 1 crítico, 5 pendientes de atender».
- **Periodos pendientes:** el periodo del mes anterior de compras y de ventas que aún no está generado, con su estado: «Compras: abierto · Ventas: sin descargar». «Sin descargar» significa que nunca se descargó la propuesta de ese libro y periodo.
- **Avisos que no te enviamos al momento**, si te pasaste del tope diario (ver «Reglas y límites»).

El resumen sale con hasta 50 clientes («y N clientes más» si hay más). **Si no hay nada nuevo, no se envía**: ni mensajes nuevos, ni periodos pendientes, ni avisos diferidos. Los mensajes pendientes de atender, por sí solos, no bastan para mandarlo. El asunto es «Resumen diario · [nombre del estudio] · [día]».

### Qué correos recibes y cuándo

| Correo | Asunto (ejemplo) | Cuándo sale |
|---|---|---|
| Mensaje crítico del buzón | «Coactiva y avisos críticos del buzón · PRUEBA CONTRIBUYENTE S.A.C.» | Cuando entra un mensaje crítico nuevo. |
| Clave inválida | «Clave SOL inválida · PRUEBA CONTRIBUYENTE S.A.C.» | Cuando una credencial pasa a inválida. |
| Límite del plan | «Tu estudio llegó al 90 % de [recurso]» | Al llegar al 90 % y al 100 % del plan. |
| Resumen diario | «Resumen diario · [estudio] · [día]» | Cada día hábil a las 7:00 (Lima), si lo activaste y hay novedades. |
| Avisos pendientes | «Avisos pendientes · [tipo]» | A las 7:00 de un día hábil, si pasaste el tope diario y no tienes el resumen activo. |

Reglas de entrega:

- Los correos llegan a las **mismas personas** que reciben el aviso en la campana (responsable del cliente, o Dueños y Administradores si el cliente no tiene responsable).
- El primer aviso de un tipo sale en cerca de **un minuto**. Los siguientes del mismo tipo que lleguen dentro de los 10 minutos posteriores se juntan en **un solo correo**. Cada correo lista hasta 20 avisos y «y N avisos más».
- Tope: **30 correos inmediatos por día** y por estudio. Lo que pase del tope no se pierde: va en el siguiente resumen, o en un correo «Avisos pendientes».
- Si trabajas en dos estudios, recibes correos separados y ninguno menciona al otro.
- Un estudio sin suscripción activa ni prueba vigente no envía ningún correo.
- Activar un tipo **no te manda los avisos anteriores**: solo los nuevos.
- Si ya no tienes acceso al cliente, o el cliente se archivó, el aviso se quita del correo; si no queda nada, no se envía.

Qué **no** lleva el correo: ni el RUC, ni el asunto, el contenido o los adjuntos de los mensajes del buzón, ni montos, ni claves. Trae el nombre del cliente, el tipo de aviso, la fecha y enlaces. El enlace «Abrir en ContApp» te pide iniciar sesión y te lleva a la pantalla correcta, en el estudio del correo.

Si el último correo no se pudo entregar, la página «Correo» muestra «No pudimos enviarte el último correo ([fecha])». Revisa que tu correo de acceso esté bien.

### Darte de baja desde un correo

Cada correo trae al pie un enlace: «Dejar de recibir estos avisos» (o «Dejar de recibir este resumen»). Tu programa de correo puede mostrar además su propio botón para darte de baja.

1. Haz clic en el enlace. Se abre la página «Preferencias de correo» (no necesitas iniciar sesión).
2. Lee «¿Quieres dejar de recibir este tipo de correo?» y pulsa «Darme de baja». Solo al pulsar el botón se aplica; abrir el enlace no cambia nada.
3. Verás «Listo. Si el enlace era válido, ya no recibirás este tipo de correo» y el acceso a «Mi cuenta → Correo».

La baja apaga **solo ese tipo** de correo. Para volver a recibirlo, enciende el interruptor en «Correo». El enlace sirve **una sola vez** y vence a los 90 días; el mensaje es el mismo aunque el enlace ya no valga.

### Ver los correos en tu computadora (Mailpit)

En desarrollo, ContApp no manda correos reales: los atrapa Mailpit.

1. Deja `CORREO_PROVIDER=smtp` y las otras dos líneas del [módulo 01](01-preparar-entorno.md), y reinicia el backend y el worker (el que envía estos correos es el **worker**).
2. Abre `http://localhost:8025`.
3. Provoca un aviso. La forma más rápida: en la ficha de un cliente con la clave SOL de prueba guardada, pulsa «Revisar buzón ahora» ([módulo 14](14-buzones-sol.md)).
4. Espera cerca de un minuto y recarga Mailpit.

**Resultado esperado:** llega «Coactiva y avisos críticos del buzón · PRUEBA CONTRIBUYENTE S.A.C.» a `ua@seed.contapp.test`, con la razón social, la categoría («Coactiva») y la fecha, sin RUC ni asunto. Con `consola`, el mismo correo aparece escrito en la terminal.

El resumen diario sale a las 7:00 de Lima. En desarrollo no hay pantalla para cambiar esa hora: la fija quien administra la base de datos. <!-- VERIFICAR: cómo provocar el resumen en una prueba manual sin esperar a las 7:00 (la hora vive en la tabla correo_programacion; el E2E la mueve a la hora actual) -->

### Ver quién hizo cada cambio en las demás pantallas

El nombre del autor aparece también fuera de la auditoría:

| Dónde | Qué ves |
|---|---|
| Estado del periodo (compras y ventas) | «Marcado el [fecha] por [nombre]» |
| «Historial» de una compra ([módulo 08](08-compras.md)) | «Versión 3 · [nombre] · [fecha]», y «SIRE» para la versión original |
| «Historial» de una venta ([módulo 07](07-ventas.md)) | «Versión 2 · Corrección», con el nombre y la fecha; la versión 1 de una venta del SIRE dice «SIRE» |
| Lupa, estado del XML ([módulo 09](09-lupa-y-xml.md)) | «XML subido por [nombre] el [fecha y hora]» |
| «Versiones generadas» ([módulo 10](10-generar-archivo.md)) | «Versión 1 · Generado el [fecha y hora] por [nombre]» |

Si la persona ya no está activa en el estudio verás «[nombre] (inactivo)». Si el autor no es miembro del estudio verás «Usuario desconocido». Nunca se muestra un identificador interno.

## Qué ves en pantalla

![Pantalla «Auditoría» con los filtros de usuario, cliente, fechas y acciones, y la tabla de registros](web/img/auditoria.png)

![Pantalla «Correo» con los avisos por correo y el resumen diario](web/img/correo.png)

### Columnas de la auditoría

| Columna | Qué muestra |
|---|---|
| «Fecha» | Fecha y hora de Lima del registro. |
| «Actor» | Quién lo hizo: el nombre de la persona; «[nombre] (proceso automático)» si lo hizo un trabajo que lanzó esa persona; «Proceso automático» si no se sabe quién lo lanzó; «Sistema» para acciones internas. |
| «Acción» | Qué se hizo, en español (tabla siguiente). |
| «Cliente» | La razón social del cliente, o «—» si la acción no es de un cliente (por ejemplo, un cambio de rol). |
| «Detalle» | Datos breves: a quién afectó, libro, periodo, estado antes → después, rol, tipo de credencial, operación, cantidad de filas, versión, motivo. Un cliente editado muestra cada campo con su valor antes → después. |

### Acciones que se registran

Este es el catálogo vigente: lo de R1 más las reglas aprendidas (specs 021 y 025), los buzones SOL (023 y 024), la prorrata (026), los gastos no deducibles (027), el correo (028), los roles propios (030), el cruce con SOL (035), la eliminación de clientes (037), el envío a SUNAT (032) y la corrección de montos de ventas (059). Lo que no está en esta lista no se audita.

| Grupo | Acción que ves | Cuándo |
|---|---|---|
| Sesión | «Inició sesión» | Al entrar y al cambiar de estudio. Los intentos fallidos no aparecen aquí. |
| Equipo | «Creó una invitación», «Revocó una invitación», «Modificó una invitación» | Invitaciones ([módulo 03](03-equipo-roles-asignaciones.md)). |
| Equipo | «Se unió al estudio», «Creó el estudio», «Dio de alta a un miembro» | Alta de un miembro (por invitación, por registro o de otro modo). |
| Equipo | «Cambió el rol de un miembro», «Desactivó a un miembro», «Reactivó a un miembro», «Eliminó a un miembro» | Cambios en los miembros. |
| Asignaciones | «Asignó un cliente», «Quitó la asignación de un cliente», «Cambió el tipo de asignación de un cliente» | Responsable y colaboradores. |
| Clientes | «Creó un cliente», «Editó un cliente», «Archivó un cliente» y «Reactivó un cliente» | [Módulo 05](05-clientes.md). La creación indica si fue manual o por importación. |
| Credenciales | «Guardó una credencial», «Verificó una credencial», «Marcó una credencial como inválida», «Descifró una credencial» | [Módulo 06](06-credenciales-y-trabajos.md). Solo se registra el tipo («Clave SOL» o «Credencial de la API del SIRE») y el estado, **nunca la clave**. «Descifró una credencial» aparece cada vez que se usa la credencial (por ejemplo, al descargar o verificar), con actor «Sistema». |
| Libros | «Cargó la propuesta del SIRE» | Descarga o importación de la propuesta de compras o ventas. |
| Libros | «Modificó compras» | Una fila por operación de la grilla (clasificar, editar, excluir, restaurar, agregar, descartar, aceptar sugerencia, deshacer, rehacer), con la cantidad de filas. Una acción masiva de 300 compras deja **un** registro con «Filas: 300». |
| Libros | «Agregó una venta», «Excluyó una venta», «Restauró una venta», «Justificó un salto de correlatividad» | [Módulo 07](07-ventas.md) y [módulo 10](10-generar-archivo.md). Agregar una venta desde el cruce con SOL deja también «Agregó una venta». |
| Libros | «Cambió los montos de una venta» | «Corregir montos», «Poner en 0.00» o «Volver al original» de una venta ([módulo 07](07-ventas.md)). El detalle dice el periodo y qué se hizo («Corrección», «Puesta en 0.00» o «Vuelta al original»), sin cifras. El antes → después está en el «Historial» de la venta. |
| Libros | «Pidió cruzar las ventas con los emitidos en SOL», «Cruzó las ventas con los emitidos en SOL» | Cruce con SOL ([módulo 07](07-ventas.md)). El primero lo registra quien pulsó «Cruzar con SOL»; el segundo, el proceso automático, solo con conteos (nunca montos ni documentos). |
| Libros | «Subió un XML» | [Módulo 09](09-lupa-y-xml.md). Vale para el XML de una compra y para el de una venta. |
| Libros | «Cambió el estado de un periodo» | Marcar revisado, generar o reabrir. El detalle dice el libro, el periodo y «Abierto → Generado», etc. |
| Libros | «Generó un archivo» | Cada versión generada, con su número. |
| Reglas | «Recordó una regla para un proveedor», «Editó una regla de un proveedor», «Activó una regla de un proveedor», «Desactivó una regla de un proveedor», «Eliminó una regla de un proveedor» | Reglas aprendidas de un cliente ([módulo 13](13-reglas-aprendidas.md)). |
| Reglas | «Aplicó el destino según el historial» | Una compra que llegó en una descarga y una regla aprendida la clasificó sola. |
| Reglas | «Importó el historial de un cliente», «Activó una regla del historial para un proveedor», «Descartó una candidata del historial» | Importar el historial y revisar sus candidatas ([módulo 13](13-reglas-aprendidas.md)). La importación dice cuántos «Periodos»; la regla activada, «Origen: Importado del historial». «Reemplazar» una regla queda como «Editó una regla de un proveedor». |
| Buzón SOL | «Pidió revisar el buzón SOL» | Alguien pulsó «Revisar buzón ahora». Las revisiones automáticas no dejan registro. |
| Buzón SOL | «Pidió abrir un mensaje del buzón SOL», «Obtuvo el contenido de un mensaje del buzón SOL» | «Abrir en SUNAT»: el pedido con su autor y la obtención, que hace el trabajo. |
| Buzón SOL | «Vio el contenido de un mensaje del buzón SOL», «Descargó un adjunto del buzón SOL» | Lectura de un mensaje ya obtenido y descarga de un adjunto. |
| Buzón SOL | «Marcó como atendido un mensaje del buzón SOL», «Deshizo la atención de un mensaje del buzón SOL» | Un registro por mensaje, también en lote. Nunca guarda el texto del comentario ([módulo 14](14-buzones-sol.md)). |
| Reglas | «Cambió una regla del motor del estudio», «Cambió el aporte al catálogo compartido» | Interruptores de «Reglas del motor» ([módulo 13](13-reglas-aprendidas.md)). |
| Correo | «Cambió una preferencia de correo» | Alguien cambió un interruptor de «Correo», o se dio de baja desde un enlace de un correo. Los correos enviados **no** se auditan uno por uno. |
| Roles propios | «Creó un rol propio», «Editó un rol propio», «Eliminó un rol propio» | Roles personalizados del estudio. |
| Prorrata | «Obtuvo las declaraciones del PDT 621 para la prorrata», «Ingresó a mano un mes de la prorrata», «Eliminó un mes de la prorrata ingresado a mano», «Guardó la prorrata usada en la declaración» | Prorrata de un cliente. |
| Gastos no deducibles | «Agregó una palabra al diccionario de gastos no deducibles», «Desactivó una palabra propia…», «Reactivó una palabra propia…», «Aprendió una palabra de gastos no deducibles al excluir una compra», «Desactivó una palabra global…», «Reactivó una palabra global…», «Cambió el umbral de gastos no deducibles», «Cambió las categorías permitidas de un cliente en gastos no deducibles» | Diccionario de gastos no deducibles del estudio y de cada cliente. |
| Clientes | «Solicitó eliminar un cliente», «Canceló la eliminación de un cliente», «Cliente eliminado» | Eliminación de un cliente: se solicita, tiene un plazo de gracia y se puede cancelar. El detalle dice «Se eliminará el [fecha]» o «Estaba programada para el [fecha]». «Cliente eliminado» es la huella de la purga, ya sin datos personales. |
| Plataforma | «Suscripción asignada por la plataforma», «Plan editado por la plataforma» | Cambios que hace el super-admin al plan de tu estudio ([módulo 04](04-planes-y-limites.md)). <!-- VERIFICAR: cómo se ve el actor de estas dos acciones (usuario de plataforma) en la columna «Actor» --> |
| Envío a SUNAT | «Preparó un envío a SUNAT», «Confirmó un envío a SUNAT» | Al pulsar «Enviar a SUNAT» (el resumen) y al confirmar con el periodo escrito ([módulo 20](20-enviar-a-sunat.md)). |
| Envío a SUNAT | «SUNAT recibió el archivo y dio un ticket», «Terminó el seguimiento de un envío a SUNAT», «Un envío a SUNAT quedó incierto» | Los registra el sistema mientras sigue el ticket: al recibir el número de ticket, al llegar a un resultado final y al cortarse una subida. |
| Envío a SUNAT | «Verificó un envío a SUNAT», «Aceptó la propuesta en SUNAT», «Registró el preliminar en SUNAT» | «Verificar en SUNAT» sobre un envío incierto, y las acciones «Aceptar propuesta en SUNAT» y «Registrar preliminar en SUNAT». |
| Plataforma | «Cambió el envío a SUNAT de un estudio» | El super-admin encendió o apagó el envío a SUNAT de un estudio. |
| Reservada | «Envió a SUNAT» | Reservada: no aparece. Los envíos se ven con las acciones de arriba. |

La auditoría **no guarda montos**: «Modificó compras» dice qué operación fue y cuántas filas tocó. El antes y después de cada compra lo ves en su «Historial» ([módulo 08](08-compras.md)).

### Qué te notifica ContApp

| Aviso | Texto que ves (ejemplo) | A quién le llega | Cuándo |
|---|---|---|---|
| Credencial inválida | «La clave SOL de PRUEBA CONTRIBUYENTE S.A.C. fue rechazada por SUNAT. Actualízala para seguir trabajando.» | Al **responsable** activo del cliente. Si el cliente no tiene responsable, a **todos los Dueños y Administradores** activos. | Cuando una credencial pasa a inválida. Una sola vez mientras siga inválida; si la reemplazas y vuelve a fallar, avisa de nuevo. |
| Trabajo terminado | «La descarga de la propuesta del SIRE de PRUEBA CONTRIBUYENTE S.A.C. terminó.» o «La verificación de la clave SOL de … terminó con error: la credencial es inválida.» | Solo a **quien lanzó el trabajo** desde la pantalla. | Al terminar con éxito o con error, una vez por trabajo aunque haya reintentos. |
| Mensaje crítico en el buzón SOL | «Mensaje crítico en el buzón SOL de PRUEBA CONTRIBUYENTE S.A.C.: Coactiva» (o «Resolución de determinación», «Resolución de multa», «Requerimiento de fiscalización») | Al **responsable** activo del cliente. Si no tiene, a **todos los Dueños y Administradores** activos. | Cuando una revisión del buzón trae un mensaje crítico nuevo. Una vez por mensaje. En la primera revisión de un cliente, solo los de los últimos 30 días. Al hacer clic, abre ese mensaje ([módulo 14](14-buzones-sol.md)). |
| Envío a SUNAT terminado | «Envío a SUNAT de PRUEBA CONTRIBUYENTE S.A.C. (compras 10/2026): terminó sin errores.» (o «terminó con errores; revísalos en el periodo», «SUNAT rechazó el envío», «se canceló; no se envió nada a SUNAT», «SUNAT pide completar los no domiciliados en el portal»). Para aceptar o registrar el preliminar, empieza con «Aceptación de la propuesta en SUNAT» o «Registro del preliminar en SUNAT». | Solo a **quien creó el envío**. | Cuando el envío llega a un resultado final. Al hacer clic, te lleva a la ficha del cliente. No sale por correo ([módulo 20](20-enviar-a-sunat.md)). |
| Límite del plan | «Estás por llegar al límite de tu plan: usas 9 de 10 RUC.» o «Llegaste al límite de tu plan: usas 5 de 5 usuarios.» | A los **Dueños** activos. | Al llegar al **90 %** y al **100 %** de RUC o de usuarios. Como máximo una vez por día por recurso y umbral; vuelve a avisar solo si el uso baja y cruza el umbral otra vez. |

Sobre los trabajos:

- Avisan los que **una persona lanzó desde la pantalla**: descargar la propuesta de compras o de ventas, verificar una credencial, generar el archivo «Obtener XML» en la lupa, «Revisar buzón ahora», «Abrir en SUNAT» e «Importar historial». Los cuatro últimos salen con un texto genérico: «Un trabajo en segundo plano de PRUEBA CONTRIBUYENTE S.A.C. terminó.».
- **No** avisan los trabajos programados, los automáticos (por ejemplo, los XML que se piden solos después de la descarga, las consultas RUC de una importación masiva o las revisiones automáticas del buzón SOL), los internos del sistema ni los cancelados.

Sobre el plan: si el límite se cruza al aceptar una invitación, el aviso se guarda pero no salta en vivo; lo verás en la campana al recargar. Si el super-admin cambia los límites del plan, el aviso sale en el siguiente cambio de uso del estudio ([módulo 04](04-planes-y-limites.md)).

**Por correo.** Tres de estos avisos pueden llegarte también por correo: mensaje crítico del buzón, clave inválida y límite del plan. «Trabajo terminado» y «Envío a SUNAT terminado» no salen por correo. Cada persona los activa o apaga en «Correo» (ver «Elegir qué avisos te llegan por correo»). El aviso de dentro de ContApp se crea siempre, tengas o no el correo activado.

## Reglas y límites

| Mensaje que ves | Por qué | Qué hacer |
|---|---|---|
| «No tienes permiso para ver la auditoría.» | Tu rol no tiene `auditoria.ver` (solo Dueño y Administrador). | Pide a un Dueño o Administrador que la consulte. |
| «Todavía no hay registros de auditoría.» | El estudio es nuevo. | Haz alguna acción (iniciar sesión ya cuenta) y recarga. |
| «No se pudo cargar la auditoría. Inténtalo de nuevo.» | Falló la conexión con el servidor. | «Reintentar». |
| «No hay registros para los filtros elegidos.» | Ningún registro cumple todos los filtros a la vez (o el rango de fechas es muy corto). | Quita filtros, amplía las fechas o marca «Todo el historial». |
| «Los filtros no son válidos. Revísalos e inténtalo de nuevo.» | La dirección trae un usuario, una acción o una fecha inválidos, o «Desde» es posterior a «Hasta». | Pulsa «Quitar usuario, cliente y acciones» y vuelve a elegir. |
| «No se encontró el cliente. Puede que no exista o que no tengas acceso a él.» | El cliente de la dirección no existe o no está en tu alcance. | Elige otro cliente de la lista. |
| «No tienes notificaciones.» | No hay avisos para ti (o ya se purgaron). | Nada. |
| «Guardamos tus preferencias.» | Se guardaron los interruptores de «Correo». | Nada. |
| «No se pudieron guardar tus preferencias. Inténtalo de nuevo.» / «No se pudieron cargar tus preferencias. Inténtalo de nuevo.» | Falló la conexión. | Vuelve a intentar. |
| «No tienes permiso para incluir todos los clientes del estudio.» | Tu rol no puede marcar esa opción (solo Dueño y Administrador). | Déjala apagada. |
| «Ya no puedes incluir todos los clientes: tienes clientes asignados.» | Te asignaron clientes: el resumen solo trae los asignados. | Nada. |
| «No pudimos enviarte el último correo ([fecha])» | El servidor de correo rechazó o no pudo entregar el último envío tras tres intentos. | Revisa tu correo de acceso; los siguientes se intentan solos. |
| «No se pudieron cargar las notificaciones. Inténtalo de nuevo.» / «No se pudo marcar como leída. Inténtalo de nuevo.» | Falló la conexión. | «Reintentar». |
| Una notificación de un cliente desapareció. | Te quitaron la asignación de ese cliente: ya no la ves ni cuenta en la campana. | Pide que te asignen de nuevo si la necesitas. |
| Notificaciones viejas que ya no están. | Se purgan a los 90 días de creadas. | Nada: la auditoría sí se conserva. |

Además:

- Nadie puede editar ni borrar la auditoría: ni desde la app ni con acceso directo a la base de datos.
- El actor sale de la sesión de quien hizo la acción; no se puede falsificar.
- Ni la auditoría ni las notificaciones guardan claves, tokens, contenido de XML ni montos.
- La auditoría se conserva 5 años; la de un cliente eliminado se conserva sin datos personales.

## Pruébalo con los datos de prueba

1. **Auditoría como Dueño.** Entra con `ua@seed.contapp.test`. En el menú lateral pulsa «Auditoría». El registro más reciente debe ser «Inició sesión» con tu nombre como actor y «—» en «Cliente».
2. **Auditoría como Contador.** Cierra sesión y entra con `uab@seed.contapp.test`. El enlace «Auditoría» no está en el menú. Escribe `/configuracion/auditoria` en la barra del navegador: debe salir «No tienes permiso para ver la auditoría.».
3. **Rastro de un mes de trabajo.** Como Dueño, recorre el cliente `20700000002` en `202610`: descarga las compras, acepta la sugerencia de F001-2056, genera el archivo ([módulo 10](10-generar-archivo.md)). Vuelve a «Auditoría» y busca, de abajo hacia arriba:
   - «Descifró una credencial» con actor «Sistema» (la descarga usó la credencial del cliente).
   - «Cargó la propuesta del SIRE» con «Libro: Compras · Periodo: 202610».
   - «Modificó compras» con «Operación: Aceptar una sugerencia · Filas: 1».
   - «Cambió el estado de un periodo» con «Estado: Abierto → Generado».
   - «Generó un archivo» con «Versión: 1».
4. **Notificación de trabajo terminado.** Al terminar la descarga de compras del paso anterior, la campana debe sumar 1: «La descarga de la propuesta del SIRE de PRUEBA CONTRIBUYENTE S.A.C. terminó.». Haz clic: te lleva a la ficha del cliente y la campana baja.
5. **Notificación de credencial inválida.** En las credenciales del cliente ([módulo 06](06-credenciales-y-trabajos.md)), guarda una clave SOL inventada exactamente igual a `clave-errada` y pulsa verificar. La simulación la rechaza. Debes recibir:
   - «La verificación de la clave SOL de PRUEBA CONTRIBUYENTE S.A.C. terminó con error: la credencial es inválida.» (porque lanzaste el trabajo).
   - «La clave SOL de PRUEBA CONTRIBUYENTE S.A.C. fue rechazada por SUNAT. Actualízala para seguir trabajando.» (si eres el responsable del cliente, o si el cliente no tiene responsable y eres Dueño o Administrador).
   En la auditoría verás «Guardó una credencial» y «Marcó una credencial como inválida» (con su motivo en «Detalle»). Vuelve a guardar una clave de prueba válida (por ejemplo `CLAVEPRUEBA1`) para seguir trabajando.
6. **Autor con nombre.** Abre el «Historial» de F001-2056: la versión de la sugerencia aceptada lleva tu nombre. En «Generar archivo», la versión 1 dice «… por [tu nombre]».
7. **Marcar todas.** Abre la campana y pulsa «Marcar todas como leídas». El número desaparece.
8. **Aviso de buzón.** Con la clave SOL de prueba guardada otra vez, pulsa «Revisar buzón ahora» en la ficha del cliente ([módulo 14](14-buzones-sol.md)). La campana suma un aviso por cada mensaje crítico nuevo, por ejemplo «Mensaje crítico en el buzón SOL de PRUEBA CONTRIBUYENTE S.A.C.: Coactiva», y otro «Un trabajo en segundo plano de PRUEBA CONTRIBUYENTE S.A.C. terminó.». Haz clic en el de «Coactiva»: se abre ese mensaje. En «Auditoría» verás «Pidió revisar el buzón SOL».
9. **Filtrar por acción.** Como Dueño, abre «Auditoría». En «Acciones» marca «Modificó compras». La tabla debe mostrar solo esa acción. Marca también «Generó un archivo»: aparecen las dos. Pulsa «Quitar usuario, cliente y acciones» y vuelve la lista completa de los últimos 30 días.
10. **Filtrar por usuario.** En «Usuario» elige a `ua@seed.contapp.test`. Verás solo lo que hizo esa persona y el aviso «Los descifrados de credenciales no registran autor: al filtrar por usuario no aparecen en la lista.». «Descifró una credencial» ya no sale.
11. **Filtrar por fechas.** Pon «Desde» y «Hasta» en el día de hoy: ves solo lo de hoy. Marca «Todo el historial»: las fechas se vacían y se ve todo. Recarga la página: los filtros se mantienen.
12. **Historial del cliente.** Entra a «Clientes» → `20700000002`. En el encabezado, pulsa «Ver historial». La auditoría se abre con «PRUEBA CONTRIBUYENTE S.A.C. (20700000002)» en «Cliente» y «Todo el historial» marcado. Debes ver «Cargó la propuesta del SIRE», «Modificó compras» (con «Ver historial del periodo»), «Cambió el estado de un periodo» y los de credenciales. No ves «Inició sesión» (no es de un cliente). Entra como `uab@seed.contapp.test`: no existe el enlace «Ver historial».
13. **Preferencias de correo.** En el menú pulsa «Correo». Como Dueño debes ver los tres avisos activados y el resumen apagado, con la tarjeta «Recibe un resumen diario por correo» (si es la primera vez). Apaga «Clave SOL inválida» y pulsa «Guardar»: «Guardamos tus preferencias.». En «Auditoría» aparece «Cambió una preferencia de correo» con tu nombre. Vuelve a encenderla y guarda.
14. **Un correo de verdad (con Mailpit).** Con `CORREO_PROVIDER=smtp`, pulsa «Revisar buzón ahora» en el cliente. En Mailpit, tras cerca de un minuto, debe llegar «Coactiva y avisos críticos del buzón · PRUEBA CONTRIBUYENTE S.A.C.» a `ua@seed.contapp.test`. Ábrelo: lista la coactiva con su fecha, sin RUC ni asunto, y trae «Abrir en ContApp» y «Dejar de recibir estos avisos». Haz clic en este último: ves «¿Quieres dejar de recibir este tipo de correo?» y, en «Correo», el interruptor sigue activo. Pulsa «Darme de baja»: sale «Listo. Si el enlace era válido, ya no recibirás este tipo de correo». Ahora «Coactivas y avisos críticos del buzón» está apagado. El mismo enlace ya no sirve una segunda vez. <!-- VERIFICAR: que el correo de la coactiva salga con el mock del buzón y la hora exacta de entrega; probado en E2E con Mailpit pero no en esta guía -->

## Problemas frecuentes

| Síntoma | Causa | Solución |
|---|---|---|
| Tras una descarga correcta, la auditoría muestra «Descifró una credencial» con «Motivo: SUNAT rechazó el token del SIRE» | Es un rótulo equivocado de la pantalla: el motivo guardado (`sire.token`) significa que el worker descifró la credencial **para pedir** el token del SIRE, no que SUNAT lo rechazara. Lo vimos en la prueba en vivo. | Ninguna: la descarga salió bien. Si una credencial falla de verdad, verás «Marcó una credencial como inválida» y la credencial en «Inválida». |
| No veo «Auditoría» en el menú. | Tu rol no es Dueño ni Administrador. | Es lo esperado. |
| No encuentro una acción en la auditoría. | No está en el catálogo (por ejemplo, un intento de login fallido o abrir la lupa), o está más abajo. | Revisa la tabla de acciones y usa «Cargar más». |
| Lancé un trabajo y no me llegó aviso. | Fue cancelado, era automático, o lo lanzó otra persona. | Míralo en «Trabajos» ([módulo 06](06-credenciales-y-trabajos.md)). |
| No me llegó el aviso de una coactiva que está en el buzón. | El cliente tiene otro responsable, o el mensaje tenía más de 30 días en la primera revisión del cliente (quedó «Histórico»). | Pide a su responsable que la revise, o búscala en «Buzones» → «Atención» → «Históricos» ([módulo 14](14-buzones-sol.md)). |
| La credencial de un cliente quedó inválida y no me avisaron. | El cliente tiene un responsable y no eres tú. | El aviso le llegó al responsable. Revisa las asignaciones ([módulo 03](03-equipo-roles-asignaciones.md)). |
| La campana no se actualiza sola. | Se perdió la conexión en vivo. | Recarga la página: el conteo se pone al día. |
| Veo «Usuario desconocido» como autor. | El autor no es miembro de este estudio. | Nada que corregir: ContApp no muestra datos de personas ajenas al estudio. |
| Filtré por usuario y no veo los «Descifró una credencial». | Esos registros los hace el sistema y no guardan autor. | Es lo esperado: lee el aviso sobre descifrados. Quita el filtro de usuario. |
| La auditoría solo muestra lo reciente. | Sin fechas, se ven los últimos 30 días. | Marca «Todo el historial» o cambia «Desde». |
| Filtré por un cliente y no sale el cambio de rol de un miembro. | Esa acción no es de ningún cliente. | Quita el filtro de cliente para verla. |
| Mi rol propio ve la auditoría de menos clientes que el Dueño. | Tu rol tiene alcance «asignado»: solo ves tus clientes asignados, y no los registros sin cliente. | Es lo esperado. Pide un rol con alcance de todo el estudio si lo necesitas. |
| No veo «Ver historial» en la ficha del cliente. | Tu rol no tiene `auditoria.ver`. | Pide el permiso a un Dueño o Administrador. |
| No me llega ningún correo. | El interruptor está apagado, `CORREO_PROVIDER` sigue en `consola` (el correo sale por la terminal), el worker no está corriendo, el estudio no tiene suscripción ni prueba vigente, o ya no tienes acceso al cliente. | Revisa «Correo», el [módulo 01](01-preparar-entorno.md) y que el worker esté levantado. |
| Recibí un solo correo con varios avisos. | Los avisos del mismo tipo que llegan en 10 minutos se juntan. | Es lo esperado: cada correo lista hasta 20 y «y N avisos más». |
| No recibí el resumen de hoy. | Es fin de semana, no hubo novedades (no se envía vacío), lo tienes apagado o ya salió a las 7:00 y está en otra carpeta de tu correo. | Revisa «Correo» y la carpeta de no deseados. |
| El enlace de baja no hace nada la segunda vez. | El enlace sirve una sola vez y vence a los 90 días. | Apaga el interruptor en «Correo». |
| No veo la opción «Incluir todos los clientes del estudio». | Solo la ven el Dueño y el Administrador **sin** clientes asignados. | Es lo esperado. |

## Comprueba lo aprendido

1. Un Contador te pide revisar quién excluyó una compra. ¿Puede verlo él mismo en la auditoría? ¿Dónde más puede ver el autor?
2. Hiciste una aceptación masiva de R-RED sobre 200 compras. ¿Cuántos registros deja en la auditoría y qué dicen?
3. La clave SOL de un cliente sin responsable deja de funcionar. ¿Quién recibe el aviso?
4. Tu estudio usa 9 de 10 RUC. ¿Quién recibe el aviso y cuántas veces si mañana archivas uno y al día siguiente creas otro?
5. ¿Qué pasa con una notificación de hace cuatro meses? ¿Y con un registro de auditoría de la misma fecha?
6. Un Asistente marca como atendida una coactiva con el comentario «pagado». ¿Qué queda en la auditoría? ¿Ves el comentario ahí?
7. Quieres saber quién reabrió octubre de un cliente. ¿Qué filtros pones?
8. Eres Contador y quieres recibir un correo cuando entre una coactiva, pero no cuando la clave de un cliente falle. ¿Qué haces?
9. Llegaron 5 coactivas nuevas en 8 minutos. ¿Cuántos correos recibes?
10. Abres un enlace de baja de tu correo y no pasa nada. ¿Por qué? ¿Qué falta?

<details>
<summary>Soluciones</summary>

1. No: la auditoría solo la ven el Dueño y el Administrador. Pero el Contador sí ve el autor en el «Historial» de la compra («Versión N · nombre · fecha»).
2. Un solo registro «Modificó compras» con «Operación: Aceptar una sugerencia» y «Filas: 200». El antes y después de cada compra está en su Historial.
3. Todos los Dueños y Administradores activos del estudio.
4. Los Dueños activos. Reciben el aviso del 90 % al llegar a 9 de 10. Al archivar uno el uso baja del umbral; al crear otro lo cruza de nuevo y se vuelve a avisar, siempre que haya pasado al menos un día desde el último aviso de ese umbral.
5. La notificación ya no existe: se purgan a los 90 días. El registro de auditoría sigue ahí: no se purga.
6. «Marcó como atendido un mensaje del buzón SOL», con el Asistente como actor. El comentario no: solo se ve en el bloque de atención del mensaje.
7. Entra a «Auditoría» (con `auditoria.ver`), marca la acción «Cambió el estado de un periodo» y, si quieres, elige el cliente y marca «Todo el historial». En el detalle busca «Estado: Revisado → Abierto» o «Generado → Abierto».
8. En «Correo» deja activo «Coactivas y avisos críticos del buzón», apaga «Clave SOL inválida» y pulsa «Guardar».
9. Normalmente uno o dos: el primero sale en cerca de un minuto y los siguientes que lleguen en los 10 minutos posteriores se juntan en un solo correo. Ninguno se pierde.
10. Abrir el enlace solo muestra la página «Preferencias de correo». Falta pulsar «Darme de baja». Hasta entonces no se cambia nada.

</details>

## Para saber más

- Curso técnico: [14 · Auditoría y notificaciones: quién hizo qué, y a quién avisar](../curso/14-auditoria-y-notificaciones.md)
- Specs: [`docs/specs/017-auditoria-notif/spec.md`](../specs/017-auditoria-notif/spec.md), [023](../specs/023-buzones-captura/spec.md) (aviso de buzón crítico), [025](../specs/025-aprendizaje-arranque/spec.md) (acciones del historial), [028](../specs/028-correo-avisos/spec.md) (avisos por correo y resumen diario), [031](../specs/031-auditoria-consulta/spec.md) (filtros e historial por cliente) y [037](../specs/037-eliminar-cliente/spec.md) (eliminar un cliente) · catálogo de acciones en `packages/shared/src/auditoria/acciones.ts` y la migración `packages/db/migrations/0045_auditoria_ronda_r1.sql`
- Requisitos: RF-026, RF-150, RF-151, RF-152, RF-160, RF-161, RF-162 · RNF-001, RNF-004, RNF-021 · HU-10, HU-33, HU-39 y parte de HU-40.
