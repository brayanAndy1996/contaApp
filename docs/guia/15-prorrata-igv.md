# 15 · Prorrata del IGV

> Anterior: [14 · Buzones SOL](14-buzones-sol.md) · Siguiente: [16 · Gastos no deducibles](16-gastos-no-deducibles.md) · Índice: [00-indice.md](00-indice.md)

Al terminar este módulo vas a poder obtener las declaraciones del PDT 621 de un cliente, leer el coeficiente de prorrata de los últimos 12 meses con el origen de cada mes, completar a mano los meses que falten, ver el IGV estimado del mes y entender cuándo ContApp te avisa que la prorrata que declaraste no coincide con la calculada.

## Para qué sirve

Hay clientes que venden operaciones gravadas y también no gravadas, y que tienen compras que sirven a ambas. Es el caso de la compra clasificada como «DGNG» (destino mixto) en el [módulo 08](08-compras.md). De esas compras, solo puedes usar como crédito fiscal la parte que corresponde a las ventas gravadas. Esa parte es la **prorrata**.

El cálculo cada mes es el mismo y es pesado:

- Juntar las ventas de los últimos 12 meses, mes por mes, de cada PDT 621.
- Separar gravadas, exportaciones y no gravadas.
- Dividir y redondear el porcentaje.
- Aplicarlo al IGV de las compras mixtas.

Muchos estudios lo arman en un Excel, con el riesgo de tomar un mes mal o redondear distinto.

ContApp lo hace por ti, en la pantalla «Prorrata e IGV estimado» de cada cliente:

- **Obtiene las declaraciones.** Entra a SOL con la clave del cliente y trae los PDT 621 de los 12 meses.
- **Arma la ventana de 12 meses.** Cada mes dice de dónde salió su dato: PDT, SIRE o lo que tú ingresaste.
- **Calcula el coeficiente.** Lo muestra con dos decimales, por ejemplo «73,14 %».
- **Estima el IGV del mes.** Con las compras que ya clasificaste, te dice si sale «A pagar», «Saldo a favor» o «Cero».
- **Te avisa de diferencias.** Si la prorrata que usaste en el PDT no coincide con la calculada, aparece una alerta.

Úsalo cuando preparas el PDT 621 del mes, con las ventas y las compras de ese mes ya cargadas y clasificadas. Es una **estimación de apoyo**: ContApp no genera ni presenta tu PDT 621.

Importante: hoy ContApp no entra al portal real de SUNAT. El PDT 621 que obtiene es **provisional y simulado** (ver «Reglas y límites»).

## Quién puede usarlo

| Rol | Ver la pantalla de prorrata | «Obtener declaraciones», ingresar o eliminar meses a mano, guardar la prorrata usada |
|---|---|---|
| Dueño | Sí, de todos los clientes | Sí |
| Administrador | Sí, de todos los clientes | Sí |
| Contador | Sí, de sus clientes asignados | Sí, en sus clientes |
| Asistente | Sí, de sus clientes asignados | No |
| Lectura | Sí, de sus clientes asignados | No |

- Ver pide el permiso `prorrata.ver` (todos los roles). Con él ves el enlace «Prorrata» en la ficha del cliente y la pantalla completa: tabla, gráfico, coeficiente, IGV estimado y alerta.
- Escribir pide `prorrata.gestionar` (Dueño, Administrador y Contador). Sin él no ves «Obtener declaraciones», «Ingresar a mano» ni el campo de la prorrata usada. El botón «Historial» sí lo ves.
- Un Contador, Asistente o Lectura solo trabaja con los clientes que tiene asignados ([módulo 03](03-equipo-roles-asignaciones.md)).
- Está disponible en **todos los planes**. No hay límite de uso por plan ([módulo 04](04-planes-y-limites.md)).

## Antes de empezar

- Haz el [módulo 06](06-credenciales-y-trabajos.md): para obtener declaraciones, el cliente necesita su **clave SOL guardada**. Usa siempre la clave inventada `CLAVEPRUEBA1`.
- El worker tiene que estar corriendo ([módulo 01](01-preparar-entorno.md)): la obtención es un trabajo en segundo plano.
- Para el IGV estimado del mes necesitas **dos cosas cargadas**: las ventas del periodo ([módulo 07](07-ventas.md)) y las compras del periodo, ya clasificadas ([módulo 08](08-compras.md)).
- Entra con un usuario que pueda gestionar, por ejemplo `ua@seed.contapp.test` (Dueño del «Estudio A (seed)»), contraseña de desarrollo `desarrollo-contapp-2026` (solo para pruebas locales).
- El cliente no debe estar archivado: un cliente archivado se ve, pero no se cambia.

## Paso a paso

### Abrir la prorrata de un cliente

1. En «Clientes», haz clic en la razón social del cliente.
2. En el encabezado, haz clic en «Prorrata» (junto a «Compras», «Ventas», «Reglas aprendidas» y «Buzón SOL»). Se abre `/clientes/<id>/prorrata`.
3. Mira el «Mes de cálculo». Por omisión es el **mes anterior al mes en curso** (hora de Lima). La lista ofrece el mes en curso y los 23 anteriores. No se puede elegir un mes futuro.

**Resultado esperado:** ves el título «Prorrata e IGV estimado», el selector, el botón «Obtener declaraciones» (solo con permiso) y debajo las tarjetas y la tabla. Si nunca se obtuvo nada, dice «Aún no se obtuvieron declaraciones de este cliente.».

### Elegir el mes de cálculo

El mes de cálculo es el mes **cuyo IGV vas a estimar**. La ventana son los 12 meses que **terminan en ese mes, incluido**. Para `2026-10` son de `2025-11` a `2026-10`.

Cambiar el mes cambia toda la pantalla: es otra ventana, otro coeficiente y otro IGV.

### Obtener las declaraciones

1. Elige el «Mes de cálculo».
2. Haz clic en «Obtener declaraciones».
3. Espera. Verás «Obteniendo declaraciones…» y el botón queda deshabilitado.

**Resultado esperado:** al terminar, la pantalla se actualiza sola. Debajo del selector aparece «Última obtención: <fecha y hora de Lima>» y, si algún mes no trajo declaración, «Sin declaración en: 2026-10». Cada mes con PDT pasa a «Declarado» o «Rectificatoria».

- Lo obtenido **se guarda y se reutiliza**. Obtener otra vez no duplica nada.
- No hay obtención automática: solo corre cuando haces clic. Si cambias de mes de cálculo, vuelve a pulsar el botón.
- Se puede pedir aunque haya una revisión de buzón en marcha para el mismo cliente. ContApp las pone en fila.
- Si falla verás «No se pudieron obtener las declaraciones. Inténtalo de nuevo.».

### Leer el coeficiente

La tarjeta «Coeficiente de prorrata» tiene tres estados:

1. **Calculado.** Muestra el porcentaje grande, por ejemplo «73,14 %». Si algún mes de la ventana viene del SIRE o lo ingresaste a mano, aparece al lado «Provisional».
2. **Faltan meses.** Dice «Faltan meses para calcular el coeficiente. Ingrésalos a mano (con montos en 0 si no hubo operaciones):» y lista cada mes faltante. Con permiso, cada uno es un enlace «Ingresar el mes 2025-10» que te lleva a su fila.
3. **No determinable.** Dice por qué (ver «Reglas y límites»).

### Ingresar un mes a mano

Úsalo cuando un mes de la ventana no tiene PDT y tampoco sale del SIRE. Por ejemplo, un mes anterior al inicio de actividades.

1. En la tabla, en la fila del mes, haz clic en «Ingresar a mano». También puedes entrar por el enlace «Ingresar el mes …» de la tarjeta del coeficiente.
2. Se abre el diálogo «Ingresar mes 2025-10 a mano». Lee «Montos del mes completo, en soles, con hasta 2 decimales. Escribe 0 si no hubo operaciones.».
3. Completa «Ventas gravadas», «Exportaciones» y «Ventas no gravadas».
4. Escribe el «Motivo» (obligatorio, hasta 500 caracteres, en una línea).
5. Haz clic en «Guardar».

**Resultado esperado:** el mes pasa a «Manual» con la línea «Ingresado por <nombre> el <fecha>» y el coeficiente se vuelve a calcular. El mes queda marcado con quién lo ingresó, cuándo y por qué.

- Un mes sin operaciones se ingresa con los tres montos en 0.
- Las notas de crédito restan: un monto negativo es válido.
- Los montos se escriben sin separador de miles y con punto decimal, por ejemplo `125000.00`.

### Corregir o eliminar un mes manual

1. En la fila del mes «Manual», haz clic en «Ingresar a mano». Se abre el diálogo con los montos vigentes.
2. Para corregir, cambia los montos, escribe el nuevo «Motivo» y pulsa «Guardar».
3. Para eliminar, pulsa «Eliminar mes manual», escribe el «Motivo» y pulsa «Confirmar eliminación».

**Resultado esperado:** al eliminar, el mes vuelve a «SIRE» (si hay ventas cargadas) o a «Falta». El historial conserva todas las versiones, también las eliminadas.

### Ver el historial de un mes

1. En la fila del mes, haz clic en «Historial».
2. Se abre «Historial de 2026-06», con «Presentaciones del PDT 621 y versiones del mes ingresado a mano.».
3. Mira las tablas «Declaraciones del mes» (N.º de orden, tipo, fecha de presentación, prorrata usada y fecha de obtención) y «Versiones manuales del mes» (versión, acción, motivo, autor y fecha).
4. Haz clic en «Cerrar».

**Resultado esperado:** ves cada presentación y cada versión. Si el mes no tiene ninguna, dice «Este mes no tiene declaraciones ni versiones manuales.».

### Leer el IGV estimado del mes

La tarjeta «IGV estimado del mes» muestra la cuenta:

| Línea | Qué es |
|---|---|
| «IGV de ventas» | El IGV de las ventas del mes de cálculo, igual al resumen del [módulo 07](07-ventas.md). Las notas de crédito restan. |
| «Crédito fiscal de compras DG» | El IGV de las compras con destino DG. Se usa completo. |
| «IGV de compras DGNG» | El IGV de las compras de destino mixto, antes de aplicar la prorrata. |
| «Crédito de compras DGNG (por la prorrata)» | El IGV DGNG multiplicado por el coeficiente, redondeado a céntimos. |
| «IGV de compras DNG (sin crédito)» | Solo informativo: las compras DNG no dan crédito. |
| «A pagar», «Saldo a favor» o «Cero» | El resultado: IGV de ventas, menos crédito DG, menos crédito DGNG. |

Debajo ves la insignia del estado de las compras («Periodo de compras abierto», «Periodo de compras revisado» o «Periodo de compras generado») y la nota fija «Estimado: no incluye saldo a favor anterior, percepciones ni retenciones».

Si algo falta, en vez de la cuenta ves el motivo:

- «No se puede estimar el IGV: primero hay que determinar el coeficiente de prorrata.»
- «No se puede estimar el IGV: falta cargar las ventas del periodo.»
- «No se puede estimar el IGV: falta cargar las compras del periodo.»

Si reclasificas una compra de DG a DGNG en la grilla ([módulo 08](08-compras.md)) y vuelves a esta pantalla, el resultado cambia. No hace falta «recalcular».

### Anotar la prorrata que usaste en tu declaración

La tarjeta «Prorrata usada en la declaración» compara lo que calculó ContApp con lo que se usó de verdad.

- **Si el PDT 621 del mes la trae,** se muestra con la leyenda «Declarada en el PDT 621» y no se puede cambiar.
- **Si no la trae,** puedes ingresarla. Escribe el porcentaje en «Prorrata usada (%)» (entre 0 y 100, con hasta 2 decimales) y haz clic en «Guardar prorrata usada». Queda con la leyenda «Ingresada por el contador».
- Para retirarla, haz clic en «Quitar prorrata ingresada».
- Si no hay ninguna, dice «No hay prorrata usada registrada para este mes.».

**Resultado esperado:** si la diferencia entre la calculada y la usada es de **0,01 puntos o más**, aparece el aviso «La prorrata calculada (73,36 %) no coincide con la usada (72,00 %, declarada en el PDT 621). Diferencia: 1,36 puntos.». Sin coeficiente calculado o sin prorrata usada, no hay alerta.

## Qué ves en pantalla

![Pantalla «Prorrata e IGV estimado» del mes 2026-10 con el coeficiente 73,14 % provisional y el IGV estimado](web/img/prorrata.png)

De arriba hacia abajo:

1. **Encabezado:** «Prorrata e IGV estimado» y «Volver al cliente».
2. **Selector y botón:** «Mes de cálculo», «Obtener declaraciones», «Última obtención…» y «Sin declaración en…».
3. **Dos tarjetas lado a lado:** «Coeficiente de prorrata» e «IGV estimado del mes».
4. **«Prorrata usada en la declaración»,** con la alerta si hay diferencia.
5. **La tabla** «Meses de la ventana de prorrata».
6. **El gráfico** de barras.

En celular, la tabla pasa a una tarjeta por mes, con el nombre de cada columna delante de su dato.

### Columnas de la tabla

| Columna | Qué muestra |
|---|---|
| «Mes» | El periodo en formato `2026-10`. |
| «Ventas gravadas» | Base imponible de las ventas gravadas del mes. |
| «Exportaciones» | Exportaciones del mes, aparte. |
| «Ventas no gravadas» | Exoneradas más inafectas. |
| «Total» | La suma de las tres. |
| «Origen» | De dónde salió el mes, con su detalle y sus avisos. |
| «Acciones» | «Ingresar a mano» (solo meses sin declaración, con permiso) e «Historial». |

Los montos son en soles y se muestran con coma de miles y dos decimales, por ejemplo `100,000.00`. Los porcentajes llevan coma decimal: «73,14 %». No cuentan IGV, ISC, ICBPER ni «otros».

### El origen de cada mes

| Origen | Qué significa |
|---|---|
| «Declarado» | Viene del PDT 621. Se muestra «N.º de orden …, presentada el …». |
| «Rectificatoria» | El PDT tiene una rectificatoria. Cuenta la de mayor número de orden y se ve «(2 presentaciones)». |
| «Manual» | Lo ingresaste tú. Se ve «Ingresado por <nombre> el <fecha>». |
| «SIRE» | No hay PDT ni manual: ContApp toma las ventas del SIRE de ese periodo, si las cargaste. |
| «Falta» | No hay ningún dato. Bloquea el cálculo. |

Cuando un mes tiene más de un origen posible, manda el de más arriba en esta lista: primero el PDT, luego lo manual, luego el SIRE. Si llega un PDT para un mes que ya tenías a mano, gana el PDT. El mes muestra «Reemplazado por la declaración» y tu versión manual queda en el historial.

### El gráfico

Un gráfico de barras con el título «Ventas gravadas y exportaciones frente a no gravadas, por mes». Para cada mes compara «Gravadas más exportaciones» con «No gravadas». Debajo, el desplegable «Datos del gráfico» muestra los mismos números en tabla.

Las barras con borde marcado son meses con total negativo (más notas de crédito que ventas).

## Reglas y límites

- **La ventana es de 12 meses que terminan en el mes de cálculo, incluido.** Para `2026-10` son de `2025-11` a `2026-10`.
- **El coeficiente** es (gravadas + exportaciones) entre (gravadas + exportaciones + no gravadas), de los 12 meses, por 100. Se redondea a 2 decimales, con el medio hacia arriba.
- **No se calcula con meses que faltan.** Hasta completar cada mes, no hay coeficiente ni IGV estimado. Un mes sin operaciones se ingresa en 0.
- **Un mes declarado no se pisa a mano.** El diálogo no se ofrece. Si la fila ya es «Declarado», usa «Historial» para ver sus presentaciones. Si el PDT se obtiene después de tu mes manual, gana el PDT.
- **«Provisional».** Mientras algún mes de la ventana sea SIRE o manual, el coeficiente se marca «Provisional».
- **La prorrata aún no toma las exportaciones del SIRE.** Las ventas ya guardan su exportación ([módulo 07](07-ventas.md#exportación-ivap-y-descuentos)), pero un mes SIRE toma exportaciones en 0 y muestra «La prorrata aún no toma las exportaciones del SIRE: si el cliente exportó este mes, ingrésalo a mano». Si otro mes declarado trae exportaciones, el coeficiente suma «Este cliente declaró exportaciones: revisa los meses SIRE». Para corregirlo, ingresa ese mes a mano.
- **Descuentos e IVAP en un mes SIRE.** Las ventas gravadas y el IGV de ventas restan sus descuentos. El IVAP no entra en las ventas de la prorrata ni se suma al IGV.
- **Ventas en USD sin tipo de cambio.** No se suman. El mes muestra «Hay ventas en USD sin tipo de cambio: no se incluyen en este mes.» y el IGV, «Hay ventas en USD sin tipo de cambio; no se incluyeron».
- **Ventas en dólares por confirmar.** Si el mes tiene agregadas en dólares que aún no confirmaste, se suman convertidas con su tipo de cambio y aparece el aviso «Hay ventas en dólares con los montos por confirmar: se muestran convertidas. Confírmalas en Ventas antes de usar el coeficiente.». En la tarjeta «IGV estimado del mes» sale «Hay ventas en dólares con los montos por confirmar: se incluyen convertidas. Confírmalas en Ventas antes de declarar.». Confírmalas en Ventas («Convertir a soles» o «Ya están en soles») y el aviso desaparece.
- **Ventas en dólares del SIRE.** Sus montos ya están en soles: la prorrata y el IGV estimado los usan tal cual, sin convertirlos otra vez. Si un mes tenía ventas en dólares, su coeficiente puede cambiar al pasar a esta versión: compáralo con tu declaración.
- **Casos límite del coeficiente:**
  - Si el total es cero: «No determinable: las ventas de la ventana suman cero.».
  - Si los montos acumulados no cuadran (por ejemplo, más notas de crédito que ventas): «No determinable: los montos de la ventana son inconsistentes…».
  - Si algún monto es enorme: «No determinable: los montos de la ventana superan el máximo que se puede calcular…».
  - Si no hay ventas gravadas ni exportaciones, pero sí no gravadas: el coeficiente es 0,00 %, con el aviso «Ninguna venta es gravada ni exportación: el coeficiente es 0,00 %. Revisa si esas compras son DNG.».
- **El IGV estimado no es tu declaración.** No incluye saldo a favor anterior, percepciones ni retenciones. Úsalo como control, no como cifra final.
- **La clasificación DG, DGNG y DNG no se cambia aquí.** Se hace en la grilla de compras ([módulo 08](08-compras.md)).
- **PDT 621 simulado.** Hoy el PDT sale de un simulador. La forma real del PDT 621 en SOL todavía no está conectada: cuando se conecte, el mapeo de casillas puede cambiar. Si el PDT real no trae las exportaciones aparte o la prorrata usada, esos datos se seguirán ingresando a mano.
- **Sin obtención masiva.** ContApp no obtiene las declaraciones de todos tus clientes a la vez ni de madrugada.
- **Cliente archivado.** Ves todo, pero no puedes obtener ni ingresar nada: «El cliente está archivado: la prorrata es de solo lectura.».
- **Auditoría.** Cada obtención, cada mes manual guardado o eliminado y cada prorrata usada guardada deja un registro en «Auditoría» ([módulo 11](11-auditoria-y-notificaciones.md)). Los montos y los motivos no se copian ahí: quedan solo en el historial del mes.
- **La clave SOL nunca se muestra.** Ni en la pantalla, ni en los trabajos, ni en los registros.

| Mensaje que ves | Por qué | Qué hacer |
|---|---|---|
| «Primero guarda la clave SOL del cliente.» | El cliente no tiene clave SOL. | Guárdala en su ficha ([módulo 06](06-credenciales-y-trabajos.md)). |
| «La clave SOL fue rechazada por SUNAT. Actualízala para obtener las declaraciones.» | La clave SOL está «Inválida». | Guarda la clave correcta. Puedes seguir ingresando meses a mano. |
| «Este mes ya tiene una declaración (PDT 621): no se puede ingresar a mano.» | El mes ya es «Declarado». | Usa el PDT. Para ver sus presentaciones, «Historial». |
| «La prorrata usada ya viene en el PDT 621: no se puede ingresar a mano.» | El PDT del mes trae la prorrata. | No hace falta ingresarla. |
| «El mes cambió mientras lo editabas. Cierra el diálogo, revisa los montos vigentes e inténtalo de nuevo.» | Otra persona guardó ese mes antes que tú. | Cierra el diálogo, mira los montos nuevos y decide de nuevo. |
| «La prorrata usada cambió mientras la editabas. Se muestra el valor vigente: revísalo e inténtalo de nuevo.» | Otra persona guardó la prorrata usada. | Revisa el valor que ahora se ve. |
| «El mes no puede ser posterior al mes en curso.» | Se pidió un mes futuro. | Elige un mes de la lista. |
| «No se encontró lo que buscas.» | El cliente no existe o no está asignado a ti. | Pide que te asignen ([módulo 03](03-equipo-roles-asignaciones.md)). |

## Pruébalo con los datos de prueba

Usa el cliente `20700000002` («PRUEBA CONTRIBUYENTE S.A.C.») con su clave SOL guardada (`PRUEBA01` / `CLAVEPRUEBA1`) y entra como `ua@seed.contapp.test`. Para la parte del IGV, deja descargadas las ventas y las compras de `202610` ([módulo 07](07-ventas.md) y [módulo 08](08-compras.md)). **No agregues** la boleta B001-291 de ese módulo, porque cambia las cifras de abajo.

El simulador lee `fixtures/sol/pdt621/20700000002.json`. Trae 11 meses declarados, de `2025-11` a `2026-09`, con ventas gravadas y no gravadas. Incluye una rectificatoria en `2026-06` y la prorrata usada «72,00 %» en `2026-09`. El mes `2026-10` no tiene declaración.

1. **Abrir.** En la ficha del cliente, haz clic en «Prorrata» y elige `2026-10` en «Mes de cálculo». Verás «Aún no se obtuvieron declaraciones de este cliente.». Si las ventas de `202610` están cargadas, ese mes sale «SIRE». Los otros 11 salen «Falta». En «Coeficiente de prorrata» ves «Faltan meses para calcular el coeficiente…» con 11 enlaces, de «Ingresar el mes 2025-11» en adelante.
2. **Obtener.** Haz clic en «Obtener declaraciones». Verás «Obteniendo declaraciones…» y luego «Última obtención: …» y «Sin declaración en: 2026-10». La tabla muestra 10 meses «Declarado», `2026-06` «Rectificatoria» con «N.º de orden 790000175» y «(2 presentaciones)», y `2026-10` «SIRE».
3. **Coeficiente.** Ves «73,14 %» con «Provisional», porque `2026-10` es SIRE. También ves en ese mes «La prorrata aún no toma las exportaciones del SIRE: si el cliente exportó este mes, ingrésalo a mano».
4. **IGV estimado.** «IGV de ventas» marca `249.30` (el IGV total de las ventas de `202610` del [módulo 07](07-ventas.md)). Si el IGV DGNG de tus compras es 27.00, el «Crédito de compras DGNG (por la prorrata)» es 19.75 (27.00 × 73,14 %). El resultado sale «A pagar» o «Saldo a favor» según cómo hayas clasificado tus compras. Con las compras recién descargadas, sin clasificar, verás «Crédito fiscal de compras DG» `46.71`, DGNG en `0.00` y «A pagar» `202.59`.
5. **Reclasificar.** Ve a la grilla de compras y cambia una compra de DGNG a DG. Vuelve a «Prorrata». El crédito DG sube, el DGNG baja y el resultado cambia. Deshaz el cambio y vuelve a verlo.
6. **Historial.** En la fila `2026-06`, haz clic en «Historial». En «Declaraciones del mes» ves dos filas, la original y la rectificatoria. Cierra con «Cerrar».
7. **No duplica.** Haz clic otra vez en «Obtener declaraciones». Abre el «Historial» de `2026-06`: sigue con 2 filas.
8. **Mes con faltante.** Cambia el «Mes de cálculo» a `2026-09`. Haz clic en «Obtener declaraciones». La ventana va de `2025-10` a `2026-09`, y el PDT no trae `2025-10`. Verás «Sin declaración en: 2025-10», esa fila en «Falta» y, en el coeficiente, «Faltan meses para calcular el coeficiente…» con el enlace «Ingresar el mes 2025-10». Sin ventas cargadas de `202609`, el IGV dice «No se puede estimar el IGV: falta cargar las ventas del periodo.».
9. **Ingresar a mano.** En la fila `2025-10`, haz clic en «Ingresar a mano». Escribe «Ventas gravadas» `125000.00`, «Exportaciones» `0` y «Ventas no gravadas» `40000.00`. Pulsa «Guardar» sin motivo: ves «Escribe el motivo.». Escribe «Mes previo al PDT descargado: tomado del libro del cliente» y «Guardar». El mes pasa a «Manual» con tu nombre, y el coeficiente se calcula: «73,36 %» con «Provisional».
10. **Alerta.** La tarjeta «Prorrata usada en la declaración» muestra «72,00 %» con «Declarada en el PDT 621», sin campo para cambiarla. Arriba aparece el aviso: «La prorrata calculada (73,36 %) no coincide con la usada (72,00 %, declarada en el PDT 621). Diferencia: 1,36 puntos.».
11. **Prorrata ingresada.** Vuelve a `2026-10`. Como el PDT de ese mes no trae prorrata, ves el campo «Prorrata usada (%)». Escribe `73,15` (con coma): ves «Escribe un porcentaje entre 0 y 100 con hasta 2 decimales.», porque el campo pide punto decimal. Escribe `73.15` y pulsa «Guardar prorrata usada»: aparece la alerta con «Diferencia: 0,01 puntos.». Con `73.14` no hay alerta. Pulsa «Quitar prorrata ingresada» para limpiar.
12. **Eliminar el mes manual.** Vuelve a `2026-09`, abre «Ingresar a mano» en `2025-10`, pulsa «Eliminar mes manual», escribe un motivo y «Confirmar eliminación». El mes vuelve a «Falta». En «Historial» siguen las versiones «Guardado» y «Eliminado».
13. **Sin permiso.** Entra con un Asistente o con Lectura asignado al cliente. Ves la tabla, el coeficiente, el IGV y la alerta, pero no «Obtener declaraciones», ni «Ingresar a mano», ni el campo de la prorrata usada.
14. **Sin clave SOL.** En un cliente sin clave SOL, pulsa «Obtener declaraciones»: sale «Primero guarda la clave SOL del cliente.» y no se encola ningún trabajo.
15. **Auditoría.** Como Dueño, en «Auditoría», verás «Obtuvo las declaraciones del PDT 621 para la prorrata», «Ingresó a mano un mes de la prorrata», «Eliminó un mes de la prorrata ingresado a mano» y «Guardó la prorrata usada en la declaración». Ninguna muestra montos ni motivos.



## Problemas frecuentes

| Síntoma | Causa | Solución |
|---|---|---|
| No veo el enlace «Prorrata». | Tu rol no tiene `prorrata.ver` o el cliente no está asignado a ti. | Revisa tu rol y tus asignaciones ([módulo 03](03-equipo-roles-asignaciones.md)). |
| No veo «Obtener declaraciones» ni «Ingresar a mano». | Tu rol es Asistente o Lectura. | Pide a un Contador, Administrador o Dueño que lo haga. |
| «Obtener declaraciones» está gris. | Hay una obtención en marcha o el cliente está archivado. | Espera el fin de «Obteniendo declaraciones…» o reactiva el cliente ([módulo 05](05-clientes.md)). |
| Se queda en «Obteniendo declaraciones…». | El worker no está corriendo. | Levántalo ([módulo 01](01-preparar-entorno.md)). |
| El coeficiente dice «Faltan meses…». | Algún mes de la ventana no tiene PDT, ni manual, ni ventas SIRE cargadas. | Ingresa esos meses a mano, con 0 si no hubo operaciones. |
| El mes más reciente sale «Falta» y no «SIRE». | No cargaste las ventas de ese periodo. | Descárgalas en «Ventas» ([módulo 07](07-ventas.md)). |
| El IGV dice «falta cargar las compras del periodo». | No hay compras de ese periodo. | Descárgalas y clasifícalas ([módulo 08](08-compras.md)). |
| «Provisional» no se va. | Algún mes de la ventana es SIRE o manual. | Es normal mientras el PDT de ese mes no se obtenga. |
| No aparece la alerta de diferencia. | No hay coeficiente calculado o no hay prorrata usada. | Completa los meses o ingresa la prorrata usada. |
| El coeficiente me parece bajo en un cliente exportador. | La prorrata aún no toma las exportaciones del SIRE y el mes sale con exportaciones en 0. | Ingresa ese mes a mano con sus exportaciones. |
| El IGV estimado no coincide con mi PDT. | La estimación no incluye saldo anterior, percepciones ni retenciones. | Úsala como control, no como cifra final. |

## Comprueba lo aprendido

1. Estás en el mes de cálculo `2026-10`. ¿Qué meses entran en la ventana?
2. Un mes de la ventana ya tiene PDT y tú quieres ingresar sus montos a mano. ¿Qué pasa?
3. El coeficiente sale «Provisional». ¿Es un error? ¿Qué lo causa?
4. Un cliente exporta, y el mes más reciente sale «SIRE». ¿Qué cuidado debes tener?
5. ¿Cuándo aparece la alerta de diferencia? ¿Qué pasa si el PDT trae la prorrata usada?
6. Un Asistente quiere obtener las declaraciones. ¿Puede?

<details>
<summary>Soluciones</summary>

1. De `2025-11` a `2026-10`: los 12 meses que terminan en el mes de cálculo, incluido.
2. No puedes. El mes declarado manda: ContApp no te ofrece el diálogo para ese mes. Si el PDT llega después de un mes manual, también gana el PDT.
3. No es un error. Significa que al menos un mes de la ventana viene del SIRE o lo ingresaste a mano, no de un PDT. Se va cuando todos los meses salen «Declarado» o «Rectificatoria».
4. La prorrata aún no toma las exportaciones del SIRE, así que ese mes cuenta 0 y el coeficiente puede salir bajo. Ingresa ese mes a mano con sus exportaciones.
5. Cuando hay coeficiente calculado y prorrata usada, y la diferencia es de 0,01 puntos o más. Si el PDT trae la prorrata usada, se muestra «Declarada en el PDT 621» y no puedes ingresarla a mano.
6. No. Pide `prorrata.gestionar`, que tienen Dueño, Administrador y Contador. El Asistente ve la pantalla, pero sin botones de escritura.

</details>

## Para saber más

- Spec: [`docs/specs/026-prorrata-igv/spec.md`](../specs/026-prorrata-igv/spec.md) (reglas, decisiones y criterios). Plan y tareas en la misma carpeta.
- Datos de prueba: [`fixtures/LEEME.md`](../../fixtures/LEEME.md) (PDT 621 del contribuyente de prueba).
- Requisitos: RF-130 a RF-135 · HU-35, HU-36.
- Relacionados: [módulo 07 · Ventas](07-ventas.md) · [módulo 08 · Compras](08-compras.md) · [módulo 06 · Credenciales y trabajos](06-credenciales-y-trabajos.md).
