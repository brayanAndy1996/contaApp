# 20 · Enviar a SUNAT y seguir el ticket

> Anterior: [19 · Conectar con el SIRE real](19-sire-real.md) · Siguiente: — · Índice: [00-indice.md](00-indice.md)

Al terminar este módulo vas a poder enviar a SUNAT el archivo que generaste, confirmar el envío con la doble confirmación, seguir el ticket hasta su resultado, leer los errores de SUNAT, resolver un envío incierto y saber quién puede enviar y cómo se enciende el envío de forma segura.

> **Esto es un envío de verdad.** «Enviar a SUNAT» reemplaza lo registrado en SUNAT para ese RUC, periodo y libro. SUNAT no tiene un entorno de pruebas y ContApp no puede deshacer el envío. Por eso viene **apagado de fábrica** y pide dos confirmaciones. Con los datos de prueba solo funciona con un simulador.

## Para qué sirve

Hasta el módulo 10 el trabajo terminaba en un ZIP que tú subías al portal. Con la spec 032, ContApp hace ese paso por ti:

1. **Envía** el ZIP de la versión vigente a SUNAT, con las credenciales SIRE del cliente.
2. **Sigue el ticket** que SUNAT devuelve, sin que recargues la página, hasta que termina.
3. **Te muestra el resultado**: «Procesado por SUNAT», o «Procesado con errores» con la lista de errores.
4. **Te avisa** en la campana cuando el envío llega a un resultado final.
5. **Deja rastro** en la auditoría de cada paso.

Piensa en el envío como certificar una carta: antes de que salga te piden dos firmas, y después guardas el acuse con su número (el ticket).

Además de reemplazar la propuesta, existen dos acciones aparte, cada una con su propia confirmación: «Aceptar propuesta en SUNAT» y «Registrar preliminar en SUNAT». El registro final se sigue haciendo en el portal de SUNAT.

> **Estado honesto.** El primer envío real se probó en un piloto supervisado (diciembre de 2026) y funcionó de punta a punta, hasta «Procesado por SUNAT». Quedan tres cosas por **confirmar en uso real** (ver «Lo que falta confirmar»). Antes de enviar clientes reales, haz tú también un piloto supervisado.

## Quién puede usarlo

| Rol | Ver estado e historial de envíos | Enviar, verificar y reenviar |
|---|---|---|
| Dueño | Sí | Sí |
| Administrador | Sí | Sí |
| Contador | Sí, de sus clientes asignados | No |
| Asistente | Sí, de sus clientes asignados | No |
| Lectura | Sí, de sus clientes asignados | No |

- Enviar, «Verificar en SUNAT», «Consultar de nuevo» y «Reenviar a SUNAT» piden el permiso `sire.enviar`. Por defecto lo tienen el **Dueño y el Administrador**. El Contador no, aunque sí puede generar el archivo.
- Se puede dar `sire.enviar` a un rol propio ([módulo 03](03-equipo-roles-asignaciones.md)). Exige `clientes.ver`, y la persona solo envía los clientes que ve.
- Ver el estado y el historial pide solo `clientes.ver`. Sin `sire.enviar` ves la sección «Envío a SUNAT», pero ningún botón.
- Encender el envío para un estudio no lo hace el estudio: lo hace el **super-admin de ContApp**, con su segundo factor.

## Antes de empezar

- Haz el [módulo 10 · Generar el archivo SIRE](10-generar-archivo.md): necesitas una versión generada en el formato oficial, con el periodo en estado `generado`.
- Una versión «Provisional» no se puede enviar.
- El cliente debe tener la credencial SIRE guardada y verificada ([módulo 06](06-credenciales-y-trabajos.md)).
- El envío debe estar **encendido en dos lugares** (ver «Cómo se enciende el envío»). Si no lo está, la sección «Envío a SUNAT» no tiene botón.
- El worker debe estar corriendo: el envío y el seguimiento son trabajos en segundo plano.

### Cómo se enciende el envío

El envío solo ocurre si **ambos** interruptores están encendidos:

| Interruptor | Dónde está | Quién lo cambia | Valores |
|---|---|---|---|
| `SIRE_ESCRITURA` | El `.env` del servidor (lo leen el backend y el worker) | Quien administra el servidor | `off` (apagado, el valor por defecto y el de `.env.example`), `mock` (simulador, para desarrollo y pruebas) y `http` (SUNAT real) |
| «Envío a SUNAT» del estudio | Pantalla «Administración de plataforma» (`/admin`), tabla «Estudios», columna «Envío a SUNAT» | El super-admin de ContApp, con su segundo factor | «Envío a SUNAT: Apagado» o «Envío a SUNAT: Encendido» |

- Con cualquiera de los dos apagado, no aparece el botón «Enviar a SUNAT» y el servidor rechaza cualquier intento con «El envío a SUNAT está apagado para este estudio.».
- Con `SIRE_ESCRITURA=http`, el worker exige además la lectura real del SIRE (`SIRE_CLIENT=http`) y una llave propia de cifrado (`KEY_PROVIDER=local`). Si falta algo, no arranca y nombra las variables. Ver [módulo 19](19-sire-real.md).
- `SIRE_ESCRITURA=mock` no arranca con `NODE_ENV=production`. Sirve solo para desarrollo.
- En desarrollo (`KEY_PROVIDER=mock`) **nunca** guardes claves reales: la llave está en el repositorio. Para enviar de verdad hay que pasar antes a `KEY_PROVIDER=local` con tu propia llave, como explica el módulo 19.
- Al apagar la bandera del estudio, los envíos en curso no se cancelan, pero el seguimiento deja de consultar a SUNAT. Espera a que termine antes de apagar.

## Paso a paso

### Enviar el archivo a SUNAT

1. Abre «Generar archivo» en compras o en ventas del cliente y periodo, con la versión ya generada.
2. Baja hasta la sección «Envío a SUNAT», debajo de «Versiones generadas».
3. Pulsa «Enviar a SUNAT». El botón pasa a «Preparando…» un momento.
4. Se abre el cuadro «Confirmar envío a SUNAT» con esta advertencia: «Esto reemplaza lo registrado en SUNAT con el archivo indicado. No se puede deshacer.»
5. Lee el resumen y compáralo con lo que esperas. Muestra: «RUC», «Razón social», «Periodo», «Libro», «Versión», «Archivo», «Filas», «Modificadas», «Excluidas», «Agregadas», «Impacto en el IGV» y «SHA-256» (abreviado).
6. En «Escribe el periodo para confirmar (AAAAMM)» escribe el periodo, por ejemplo `202610`.
7. Pulsa «Confirmar envío». Mientras trabaja dice «Enviando…». Si te arrepientes, pulsa «Cancelar».

**Resultado esperado:** el cuadro se cierra y la sección muestra el estado del envío. Empieza en «Pendiente de envío».

![Cuadro «Confirmar envío a SUNAT» con el resumen del archivo y el periodo escrito para confirmar](web/img/envio-confirmar.png)

### La doble confirmación

Es la defensa contra un envío por error. Son dos pasos y los dos los verifica el servidor:

1. **Preparar.** Al pulsar «Enviar a SUNAT», el servidor arma el resumen y te da una confirmación de un solo uso, ligada a ti y a esa versión del archivo.
2. **Confirmar.** Solo se acepta si escribes el periodo exacto y la huella del archivo coincide con la que viste.

Por eso:

- La confirmación **vence a los 5 minutos**. Si pasó el tiempo, prepara de nuevo.
- **Sirve una sola vez.** Un doble clic o un segundo intento con la misma confirmación se rechaza.
- Si el archivo cambió entre el resumen y la confirmación, se rechaza y vuelves a preparar.
- Si el periodo que escribes no coincide, el botón «Confirmar envío» queda deshabilitado.

### Seguir el ticket

Tras confirmar, no necesitas recargar: la pantalla se actualiza sola. ContApp consulta a SUNAT a los 5, 15, 30 y 60 segundos, y luego cada 5 minutos, hasta 24 horas. El estado normal avanza así:

1. «Pendiente de envío» (espera en la cola).
2. «Subiendo el archivo a SUNAT…» (la subida).
3. «En proceso en SUNAT», con «Ticket …» (el número que dio SUNAT).
4. «Procesado por SUNAT» o «Procesado con errores».

En el piloto real, el resultado llegó unos 10 minutos después de confirmar. Puede variar. Cuando llega un resultado final, te llega un aviso a la campana ([módulo 11](11-auditoria-y-notificaciones.md)).

**Resultado esperado:** «Procesado por SUNAT». El periodo pasa a «Enviado a SUNAT» y la sección dice «El periodo ya se envió a SUNAT: reábrelo si necesitas corregirlo.».

![Sección «Envío a SUNAT» con el estado «Procesado por SUNAT» y su ticket, en el modo simulado](web/img/envio-procesado.png)

### Cuando sale «Procesado con errores»

1. En «Errores de SUNAT» lee cada error con su código y mensaje, con el formato «código · mensaje» y, si SUNAT lo da, «Línea N».
2. Si hay más de 200, al final dice «Y N errores más que no se muestran.».
3. Si ContApp guardó el reporte de SUNAT, aparece «Descargar reporte de errores».
4. Corrige lo que SUNAT señala: reabre el periodo, arregla las filas, genera una versión nueva y envía de nuevo ([módulo 10](10-generar-archivo.md)).

También puedes pulsar «Reenviar a SUNAT» (ver más abajo). Lo habitual es corregir primero.

<!-- VERIFICAR: no se ha visto un reporte de errores real (ticket 03). Falta confirmar que «Errores de SUNAT» lista los errores o que, si no se pueden leer, queda solo «Descargar reporte de errores». -->

### Verificar un envío incierto

El estado «Envío incierto: no se sabe si SUNAT recibió el archivo» aparece si algo se cortó **después** de empezar a subir: la red, un tiempo agotado o el worker. ContApp **nunca reintenta solo**, porque podría duplicar el envío.

1. Pulsa «Verificar en SUNAT». Dice «Consultando a SUNAT. El estado se actualizará solo.».
2. ContApp busca en los tickets del periodo uno con el nombre del archivo que enviaste.
3. Si lo encuentra, el envío pasa a «En proceso en SUNAT» con su ticket y sigue normal.
4. Si no hay ninguno, dice «SUNAT no tiene ningún envío de este archivo: puedes reenviarlo.» y aparece «Reenviar a SUNAT».
5. Si hay varios con ese nombre, dice «Hay varios envíos con este nombre en SUNAT: revísalo en el portal.» y no se puede reenviar desde ContApp.

Antes de verificar, el texto es «Verifica en SUNAT antes de reenviar.». No hay «Reenviar» hasta que verifiques sin coincidencia.

### Reenviar

El botón «Reenviar a SUNAT» aparece solo en tres casos:

- «Procesado con errores».
- «Rechazado por SUNAT».
- «Envío incierto», después de verificar sin coincidencia.

Pulsarlo abre el mismo cuadro de doble confirmación, con el periodo escrito otra vez. Si reenvías desde un envío incierto, el anterior pasa a «Envío cancelado» en el mismo momento, sin dejar hueco para otro. **No se reenvía** tras «Procesado por SUNAT»: si necesitas cambiar algo, reabres, corriges y generas otra versión.

### Otros estados

Mira la tabla de «Qué ves en pantalla». Dos de ellos tienen acción:

- «SUNAT no respondió en 24 horas» y «SUNAT devolvió un estado desconocido»: pulsa «Consultar de nuevo». Si el problema sigue, revisa el ticket en el portal.

### Aceptar la propuesta de SUNAT

Si no cambiaste nada de la propuesta, puedes aceptarla tal cual en lugar de reemplazarla.

1. Genera el archivo (el periodo debe estar `generado`) y revisa que el resumen diga 0 en «Modificadas», «Excluidas» y «Agregadas».
2. En «Envío a SUNAT» aparece «Aceptar propuesta en SUNAT». Púlsalo.
3. En «Confirmar aceptación de la propuesta» lee: «Esto acepta en SUNAT la propuesta tal como está, sin cambios. No se puede deshacer.».
4. Escribe el periodo y pulsa «Confirmar aceptación».

Si hay cambios pendientes, el servidor responde «El resumen tiene cambios pendientes: no se puede aceptar la propuesta.».

Una venta corregida o puesta en 0.00 cuenta en «Modificadas» ([módulo 07](07-ventas.md)): mientras haya una, el botón no aparece. Si la devuelves al original, deja de contar.

<!-- VERIFICAR: la ruta real de «Aceptar propuesta» no se probó en el piloto. Está probada solo con el simulador y un servidor falso. -->

### Registrar el preliminar

Después de un envío «Procesado por SUNAT», puedes registrar el preliminar.

1. Pulsa «Registrar preliminar en SUNAT». Bajo el botón verás «El registro final se hace en el portal de SUNAT.».
2. En «Confirmar registro del preliminar» lee: «Esto registra el preliminar en SUNAT. El registro final se hace en el portal. No se puede deshacer.».
3. Escribe el periodo y pulsa «Confirmar registro».

Si SUNAT responde que faltan los no domiciliados, el estado dice «SUNAT pide completar los no domiciliados: hazlo en el portal.». Completa eso en el portal; luego puedes repetir solo «Registrar preliminar en SUNAT», con su confirmación nueva. Sin un envío previo sin errores, el servidor dice «Antes debe haber un envío procesado sin errores de este periodo.».

<!-- VERIFICAR: la ruta real de «Registrar preliminar» y el código de SUNAT para los no domiciliados no se probaron en el piloto. -->

### Qué pasa con el periodo después de enviar

| Situación | Qué puedes hacer con el periodo |
|---|---|
| Hay un envío **no final** (pendiente, subiendo, en proceso, incierto, sin respuesta o estado desconocido) | **No** puedes reabrirlo ni generar otra versión. El servidor responde «Hay un envío a SUNAT en curso de este periodo: espera a que termine.». |
| «Procesado por SUNAT» | El periodo queda «Enviado a SUNAT» y es de solo lectura: «El periodo ya se envió a SUNAT: reábrelo para modificarlo.». |
| «Procesado con errores», «Rechazado por SUNAT» o «Envío cancelado» | Puedes reabrir y generar de nuevo. |

Para reabrir un periodo «Enviado a SUNAT» tienes que confirmar un aviso: «SUNAT ya tiene esa versión. Reabrir el periodo no cambia lo que SUNAT recibió: para corregirlo tendrás que generar y enviar de nuevo.». La regla se aplica también en la base de datos, no solo en la pantalla.

Si al volver a generar sale una versión nueva, aunque su contenido sea el mismo, envíala antes de «Registrar preliminar en SUNAT»: el preliminar pide un envío posterior a la versión vigente.

## Qué ves en pantalla

La sección «Envío a SUNAT» vive dentro del panel «Generar archivo» ([módulo 10](10-generar-archivo.md)). Si no hay envíos y no puedes enviar (o el envío está apagado), la sección no se dibuja.

### Estados del envío

| Estado que ves | Qué significa | ¿Final? | Qué haces |
|---|---|---|---|
| «Pendiente de envío» | El envío espera turno en la cola. | No | Espera. |
| «Subiendo el archivo a SUNAT…» | ContApp está subiendo el ZIP. | No | Espera. |
| «En proceso en SUNAT» | SUNAT recibió el archivo y lo procesa. Muestra «Ticket …». | No | Espera: se actualiza solo. |
| «Procesado por SUNAT» | SUNAT lo procesó sin errores. | Sí | Nada. El periodo queda enviado. |
| «Procesado con errores» | SUNAT lo procesó y devolvió errores. | Sí | Lee «Errores de SUNAT», corrige y envía de nuevo. |
| «Rechazado por SUNAT» | SUNAT no aceptó el archivo (por ejemplo, el periodo ya estaba presentado). | Sí | Lee el código y el mensaje. |
| «Envío incierto: no se sabe si SUNAT recibió el archivo» | Se cortó tras empezar a subir. | No | «Verificar en SUNAT». |
| «SUNAT no respondió en 24 horas» | Pasó un día sin resultado. | No | «Consultar de nuevo». |
| «SUNAT devolvió un estado desconocido» | SUNAT dio un código que ContApp no conoce. | No | «Consultar de nuevo» y revisa el portal. |
| «Envío cancelado» | No se envió nada a SUNAT (por ejemplo, el interruptor se apagó o hiciste un reenvío). | Sí | Nada. |
| «SUNAT pide completar los no domiciliados: hazlo en el portal.» | Al registrar el preliminar, SUNAT pide los no domiciliados. | Sí | Complétalos en el portal y repite «Registrar preliminar en SUNAT». |

### Botones de la sección

| Botón | Cuándo aparece |
|---|---|
| «Enviar a SUNAT» | Sin envíos previos (o tras uno cancelado), con permiso y envío encendido. |
| «Aceptar propuesta en SUNAT» | Además del anterior, si el resumen no tiene cambios y el periodo está `generado`. |
| «Reenviar a SUNAT» | Tras «Procesado con errores», «Rechazado por SUNAT» o un incierto verificado sin coincidencia. |
| «Registrar preliminar en SUNAT» | Tras «Procesado por SUNAT» o «SUNAT pide completar los no domiciliados…». |
| «Verificar en SUNAT» | En «Envío incierto». |
| «Consultar de nuevo» | En «SUNAT no respondió en 24 horas» y «SUNAT devolvió un estado desconocido». |
| «Descargar reporte de errores» | Cuando ContApp guardó el reporte de SUNAT. |

Cuando hay más de un envío, «Envíos de este periodo» lista cada uno con su operación, su estado, la fecha, quién lo hizo y el ticket.

### Por qué un botón sale deshabilitado

| Mensaje bajo el botón | Por qué |
|---|---|
| «Genera el archivo antes de enviarlo a SUNAT.» | Aún no hay versión generada. |
| «La versión es provisional: no se puede enviar a SUNAT.» | La versión es de antes del formato oficial. Genera otra. |
| «El periodo debe estar generado para enviar.» | El periodo está abierto o revisado. |

### En la campana y en la auditoría

- Al llegar a un resultado final, **a quien creó el envío** le llega un aviso en la campana: «Envío a SUNAT de PRUEBA CONTRIBUYENTE S.A.C. (compras 10/2026): terminó sin errores.». Las variantes son «terminó con errores; revísalos en el periodo», «SUNAT rechazó el envío», «se canceló; no se envió nada a SUNAT» y «SUNAT pide completar los no domiciliados en el portal». Con aceptar o preliminar, el inicio cambia a «Aceptación de la propuesta en SUNAT» y «Registro del preliminar en SUNAT». Este aviso no sale por correo.
- La auditoría ([módulo 11](11-auditoria-y-notificaciones.md)) registra cada paso: «Preparó un envío a SUNAT», «Confirmó un envío a SUNAT», «SUNAT recibió el archivo y dio un ticket», «Terminó el seguimiento de un envío a SUNAT», «Un envío a SUNAT quedó incierto», «Verificó un envío a SUNAT», «Aceptó la propuesta en SUNAT» y «Registró el preliminar en SUNAT». Cuando el super-admin enciende o apaga el envío de un estudio, queda «Cambió el envío a SUNAT de un estudio». La auditoría nunca guarda la clave, el token ni el texto crudo de SUNAT.

## Reglas y límites

| Mensaje que ves | Por qué | Qué hacer |
|---|---|---|
| «El envío a SUNAT está apagado para este estudio.» | Falta encender `SIRE_ESCRITURA` o la bandera del estudio. | Pide al administrador del servidor y al super-admin que lo enciendan. |
| «Ya hay un envío en curso de este periodo.» | Solo se permite uno a la vez por cliente, periodo y libro. | Espera a que termine. |
| «La versión ya no es la vigente: vuelve a abrir el archivo.» | Alguien generó otra versión. | Abre «Generar archivo» de nuevo. |
| «El formato del archivo aún no es el oficial de SUNAT.» | La versión no usa el formato oficial. | Avisa al administrador del sistema. |
| «El archivo cambió desde que lo viste: vuelve a preparar el envío.» | La huella no coincide con la del resumen. | Pulsa «Enviar a SUNAT» de nuevo. |
| «El periodo escrito no coincide con el del envío.» | Escribiste otro periodo. | Escríbelo igual que el del resumen. |
| «La confirmación venció: vuelve a preparar el envío.» | Pasaron más de 5 minutos. | Pulsa «Enviar a SUNAT» de nuevo. |
| «Esa confirmación no corresponde a este envío: vuelve a prepararlo.» | La confirmación era de otro usuario o de otra versión. | Prepara de nuevo. |
| «Esa confirmación ya se usó: revisa el estado del envío.» | Ya la usaste (por ejemplo, con doble clic). | Mira el estado en la sección. |
| «Este envío ya no se puede verificar.» | El envío ya no está en un estado que se verifique. | Mira su estado actual. |
| «No se pudo cargar el historial de envíos.» | Falló la lectura del historial. | Recarga la página. |
| «No se pudo descargar el reporte de errores.» | Falló la descarga del reporte. | Inténtalo de nuevo. |

Además:

- ContApp **nunca reintenta solo** una subida que ya empezó. Un corte después de ese punto lleva a «Envío incierto».
- Solo se envía la **versión vigente**, no provisional, con el periodo en `generado`.
- El backend nunca llama a SUNAT: lo hace el worker, con las credenciales descifradas solo allí.
- Los errores de SUNAT se muestran como texto, recortados y como máximo 200. Nunca se guarda el cuerpo crudo de la respuesta.
- No se envía de forma masiva ni programada: cada envío es de un cliente, un periodo y un libro.
- Cuando SUNAT devuelve 401, ContApp renueva el token una vez. Con 403, la credencial se marca inválida ([módulo 06](06-credenciales-y-trabajos.md)).

## Lo que falta confirmar en uso real

Estas cosas se cerraron con el simulador y con un piloto, pero **no con todos los casos reales**. Úsalas con cuidado y avisa al equipo si ves algo distinto:

- **Dónde devuelve SUNAT el ticket al terminar la subida.** En el piloto, ContApp no logró leer el ticket de esa respuesta: el envío quedó «Envío incierto» y se resolvió con «Verificar en SUNAT», que lo siguió hasta el final. Ya se corrigió la lectura, pero falta ver un envío posterior que lo confirme. Mientras tanto, un envío puede pasar por «Envío incierto» aunque haya llegado bien.
- **El reporte de errores (ticket con resultado 03).** El piloto no tuvo errores, así que no se vio. Falta confirmar la descarga y la lista de «Errores de SUNAT» con un caso real.
- **«Aceptar propuesta en SUNAT» y «Registrar preliminar en SUNAT».** No se probaron contra SUNAT. Si responden con una ruta equivocada, el envío queda incierto sin daño y se corrige del lado del sistema. Falta también confirmar el caso de los no domiciliados.

## Antes de enviar tu primer cliente real: el piloto supervisado

El equipo hizo un piloto con un RUC propio y un periodo abierto. Si vas a enviar de verdad por primera vez, haz lo mismo. Está descrito paso a paso en [`docs/specs/032-envio-sire-ticket/piloto.md`](../specs/032-envio-sire-ticket/piloto.md). En resumen:

1. Elige **un RUC y un periodo abierto**, cuyo reemplazo sea el que de todos modos presentarías, y **un solo libro**.
2. No uses periodos ya presentados, ni clientes sin su autorización, ni archivos con datos de prueba.
3. Valida el archivo en el PVSIRE de SUNAT antes de enviar (solo valida; no envíes desde ahí).
4. Enciende los dos interruptores solo para tu estudio.
5. Envía, sigue el ticket y no reintentes «a ver si pasa».
6. Al terminar, **apaga** los dos interruptores.

Si SUNAT rechaza el envío, no pruebes otros valores por tu cuenta: avisa al equipo con el código del rechazo, sin RUC ni montos.

## Pruébalo con los datos de prueba

Necesitas `SIRE_ESCRITURA=mock` en el `.env` y que el super-admin de tu instalación encienda «Envío a SUNAT» para el «Estudio A (seed)». Con el simulador, nada llega a SUNAT. Entra como Dueño (`ua@seed.contapp.test`).

Tras `pnpm db:seed` la bandera del estudio está **apagada**. Si cambias el `.env`, reinicia el backend y el worker.

<!-- VERIFICAR: encender la bandera desde `/admin` con `plataforma@seed.contapp.test` no se recorrió en pantalla. Los pasos 1 a 6 sí se probaron en vivo (diciembre de 2026) con `SIRE_ESCRITURA=mock` y la bandera encendida: el envío llegó a «Procesado por SUNAT» en menos de un minuto, con el ticket `MOCK00000001`. -->

**Enviar y seguir el ticket**

1. Genera el archivo de compras del cliente `20700000002`, periodo `202610`, como en el [módulo 10](10-generar-archivo.md).
2. En «Envío a SUNAT» pulsa «Enviar a SUNAT». Debe abrir «Confirmar envío a SUNAT» con el resumen.
3. Escribe `202610` y pulsa «Confirmar envío».
4. Mira cómo cambia el estado sin recargar. Con el simulador pasa por «En proceso en SUNAT» con «Ticket MOCK00000001» y, en menos de un minuto, llega a «Procesado por SUNAT».
5. Abre la campana: debe haber un aviso «Envío a SUNAT de <razón social del cliente> (compras 10/2026): terminó sin errores.».
6. Abre «Auditoría»: deben estar «Preparó un envío a SUNAT» y «Confirmó un envío a SUNAT».

**Reabrir tras enviar**

7. Si quedó «Procesado por SUNAT», el estado del periodo dice «Enviado a SUNAT». Pulsa «Reabrir»: aparece el aviso «SUNAT ya tiene esa versión…». Confírmalo.

**Sin permiso**

8. Entra con un Contador asignado al cliente. Ves «Envío a SUNAT» con el estado, pero ningún botón.

## Problemas frecuentes

| Síntoma | Causa | Solución |
|---|---|---|
| No veo la sección «Envío a SUNAT» | No hay envíos, y no tienes `sire.enviar` o el envío está apagado. | Pide el permiso a un Dueño o Administrador y revisa los dos interruptores. |
| El botón «Enviar a SUNAT» no aparece | Falta el permiso `sire.enviar`, o el interruptor del servidor o del estudio está apagado. | Mira «Cómo se enciende el envío». |
| «Enviar a SUNAT» está gris | No hay versión, es provisional o el periodo no está `generado`. | Lee el mensaje bajo el botón. |
| Se queda en «Pendiente de envío» | El worker no está corriendo. | Revisa el worker ([módulo 06](06-credenciales-y-trabajos.md)). |
| «Rechazado por SUNAT» con un código | SUNAT no aceptó el archivo. Por ejemplo, el periodo ya estaba presentado. | No reintentes a ciegas. Revisa el periodo en el portal. |
| «Envío incierto» y no sé si llegó | La subida se cortó. | «Verificar en SUNAT». No reenvíes antes. |
| No puedo reabrir ni generar | Hay un envío no final. | Espera a que termine, o verifica si está incierto. |
| El worker no arranca con `SIRE_ESCRITURA=http` | Falta `SIRE_CLIENT=http` o una llave propia. | Revisa el [módulo 19](19-sire-real.md). |
| Se quedó «En proceso en SUNAT» mucho tiempo | SUNAT tarda, o el worker se detuvo. | Deja el worker corriendo. A las 24 horas pasa a «SUNAT no respondió en 24 horas». |

## Comprueba lo aprendido

1. ¿Qué dos interruptores deben estar encendidos para que aparezca «Enviar a SUNAT»?
2. ¿Qué dos cosas verifica el servidor en la doble confirmación, además del resumen?
3. Un envío queda en «Envío incierto». ¿Qué haces primero y por qué no reenvías de inmediato?
4. El envío salió «Procesado por SUNAT». ¿Puedes pulsar «Reenviar a SUNAT»? ¿Cómo corriges algo?
5. ¿Por qué un Contador ve el estado del envío, pero no puede enviar?
6. ¿Cuánto dura la confirmación y cuántas veces sirve?

<details>
<summary>Soluciones</summary>

1. `SIRE_ESCRITURA` en el servidor (distinto de `off`) y la bandera «Envío a SUNAT» del estudio, que enciende el super-admin.
2. Que escribas el periodo exacto (AAAAMM) y que la huella (SHA-256) del archivo coincida con la que viste. La confirmación además es de un solo uso, de ti y de esa versión.
3. «Verificar en SUNAT»: ContApp busca el ticket por el nombre del archivo. Si reenvías sin verificar, podrías duplicar el envío.
4. No: tras «Procesado por SUNAT» no se reenvía. Reabres el periodo (confirmando el aviso «SUNAT ya tiene esa versión»), corriges, generas otra versión y la envías.
5. Porque `sire.enviar` es un permiso aparte: por defecto lo tienen el Dueño y el Administrador. El Contador solo tiene `clientes.ver` para mirar.
6. 5 minutos y una sola vez. Después hay que volver a preparar el envío.

</details>

## Para saber más

- Piloto supervisado, paso a paso: [`docs/specs/032-envio-sire-ticket/piloto.md`](../specs/032-envio-sire-ticket/piloto.md).
- Specs: [`spec.md`](../specs/032-envio-sire-ticket/spec.md) · [`plan.md`](../specs/032-envio-sire-ticket/plan.md) · [`resultados.md`](../specs/032-envio-sire-ticket/resultados.md) · [`cierre.md`](../specs/032-envio-sire-ticket/cierre.md).
- Antes del envío: [10 · Generar el archivo SIRE](10-generar-archivo.md). La lectura real del SIRE y la seguridad de las claves: [19 · Conectar con el SIRE real](19-sire-real.md).
- Requisitos: RF-104 · HU-27.
