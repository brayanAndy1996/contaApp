# 16 · Gastos no deducibles

> Anterior: [15 · Prorrata del IGV](15-prorrata-igv.md) · Siguiente: [17 · Seguridad de tu cuenta](17-seguridad-de-tu-cuenta.md) · Índice: [00-indice.md](00-indice.md)

Al terminar este módulo vas a poder reconocer las compras que ContApp marca como «Posible gasto no deducible», leer por qué las marcó, decidir si las excluyes, enseñarle palabras nuevas al excluir, y ajustar o apagar la detección para tu estudio.

## Para qué sirve

En las compras de un cliente a veces se cuelan gastos que no son del negocio: unas zapatillas, un perfume, una lonchera, una caja de vino. Si entran al registro, el cliente se toma un crédito fiscal que SUNAT puede objetar. Revisar a ojo miles de comprobantes cada mes no es realista.

ContApp lee la descripción de cada ítem del XML y te avisa:

- **Marca la compra.** Aparece el chip «Posible gasto no deducible · 9 puntos» en la columna «Comprobante» de la grilla de compras.
- **Te explica por qué.** En la lupa ves cada señal que sumó puntos, con su puntaje.
- **No decide por ti.** Nunca excluye una compra sola. Tú revisas y, si corresponde, la excluyes con confirmación.
- **Aprende de ti.** Al excluir una compra, puedes pedirle que recuerde palabras de esa descripción para marcarlas en el futuro.

Piénsalo como un asistente que repasa la factura y te pasa un papelito: «ojo con esta, dice zapatillas y el proveedor es una tienda de ropa». Tú decides si es gasto del negocio.

Es un **indicio, no una prueba**. Una ferretería puede comprar zapatos de seguridad. Por eso hay excepciones y por eso la decisión es tuya.

### Cómo se calcula el puntaje

ContApp suma puntos por señales y marca la compra solo si cumple dos condiciones: **tiene una palabra clave** y el puntaje **llega al umbral** (3 por defecto).

| Señal | Qué mira | Puntos |
|---|---|---|
| Palabra clave | Una palabra del diccionario en la descripción de un ítem (zapatilla, perfume, juguete…). | +3 por ítem que coincide, hasta +6 por compra |
| Rubro del proveedor | El proveedor es de un rubro de consumo personal (ropa y calzado, restaurantes, juguetes…) distinto al giro del cliente. | +3 |
| Categoría no permitida para el giro | La categoría de la palabra no está permitida para el giro del cliente (ver «Categorías permitidas»). | +2 |
| Fecha | Emitida en fin de semana o feriado nacional por un comercio minorista o restaurante. | +1 |
| Proveedor nuevo | El proveedor es nuevo para ese cliente. | +1 |
| Excluidas antes | El proveedor tiene 2 o más compras excluidas en los 12 periodos anteriores. | +4 |
| Aceptadas antes | El proveedor tiene 3 o más compras aceptadas en los 6 periodos anteriores, sin ninguna excluida. | −4 |

Sin palabra clave, **nunca** hay marca, aunque el resto sume. Una palabra clave sola da 3 puntos, que alcanzan el umbral por omisión.

Las palabras se agrupan en seis categorías: «Calzado y ropa», «Juguetes», «Entretenimiento», «Alimentos y bebidas personales», «Cuidado personal» y «Útiles escolares».

## Quién puede usarlo

| Rol | Ver el chip y las señales | Excluir y aceptar la sugerencia | «Volver a evaluar» | «Aprender estas palabras» y «Categorías permitidas» del cliente | Diccionario y umbral del estudio |
|---|---|---|---|---|---|
| Dueño | Sí | Sí | Sí | Sí | Sí |
| Administrador | Sí | Sí | Sí | Sí | Sí |
| Contador | Sí, de sus clientes | Sí | Sí | Sí, en sus clientes | Solo lectura |
| Asistente | Sí, de sus clientes | Sí | Sí | No | Solo lectura |
| Lectura | Sí, de sus clientes | No | No | No | Solo lectura |

- Ver el chip y la lupa va con tu acceso a las compras del cliente ([módulo 08](08-compras.md)).
- Excluir, aceptar la sugerencia y «Volver a evaluar» piden `sire.clasificar`. El resto de las acciones de la grilla piden lo mismo.
- «Aprender estas palabras» y las «Categorías permitidas» de un cliente piden `reglas.gestionar` sobre ese cliente. Por eso un Asistente que excluye no ve «Aprender estas palabras».
- El diccionario y el umbral del estudio piden `reglas.gestionar` **con alcance global**: solo Dueño y Administrador. Los demás ven «Solo un Dueño o Administrador con alcance global puede cambiar el diccionario y el umbral del estudio.».
- Ver el diccionario, el umbral y las categorías pide `reglas.ver` (todos los roles).
- El diccionario **global** (la base que ven todos los estudios) solo lo edita el equipo de ContApp. Tu estudio no lo cambia: solo puede desactivar palabras para sí mismo y sumar las suyas.

## Antes de empezar

- Haz el [módulo 08 · Compras](08-compras.md): necesitas el cliente `20700000002` con las compras de `202610` descargadas.
- La detección **necesita el XML** de la compra. Sin XML, no se evalúa ([módulo 09](09-lupa-y-xml.md)). En tu entorno de prueba, el XML simulado entra en las reglas con `XML_SIMULADO_EN_REGLAS=1`. El worker tiene que estar corriendo ([módulo 01](01-preparar-entorno.md)).
- Para el rubro y el giro, ContApp consulta la actividad principal (CIIU) del proveedor y del cliente. Lo hace sola al procesar el XML, y la guarda 30 días. En pruebas, la actividad sale de un simulador.
- Entra con un usuario que gestione reglas, por ejemplo `ua@seed.contapp.test` (Dueño del «Estudio A (seed)»), contraseña de desarrollo `desarrollo-contapp-2026` (solo para pruebas locales).

## Paso a paso

### Ver qué compras están marcadas

1. Abre «Compras» del cliente y escribe el periodo, por ejemplo `202610` ([módulo 08](08-compras.md)).
2. Busca el chip «Posible gasto no deducible · N puntos» en la columna «Comprobante».
3. Si ves «Posible gasto no deducible» sin puntos, es una marca guardada antes de que existiera el puntaje: se lee igual.

**Resultado esperado:** la compra tiene además la insignia de alerta «R-GP». Una compra sin XML o sin palabra clave no muestra chip.

### Leer el porqué en la lupa

1. Abre la lupa de la compra ([módulo 09](09-lupa-y-xml.md)).
2. En la sección de hallazgos, busca «R-GP · Glosa de gasto personal».
3. Debajo de «Posible gasto no deducible» ves la lista «Señales del puntaje» y al final «Puntaje: N».

**Resultado esperado:** cada línea es una señal con sus puntos:

- «Palabra clave: zapatilla (1 de 1 ítems)»
- «Rubro del proveedor no relacionado con el giro del cliente»
- «Categoría no permitida para el giro: calzado-ropa»
- «Emitida en fin de semana o feriado por un comercio minorista o restaurante»
- «Proveedor nuevo para el cliente»
- «El proveedor tiene 2 o más compras excluidas en los últimos 12 periodos»
- «El proveedor tiene 3 o más compras aceptadas en los últimos 6 periodos»

Cada una lleva su «+3», «+2», «+1» o «-4». El texto de las señales es fijo. ContApp no copia la descripción del XML en el aviso, solo la palabra del diccionario.

### Excluir la compra

La marca no cambia la compra. Si decides que no es del negocio:

1. En la fila, «Acciones» → «Aceptar sugerencias». En el diálogo, junto a «R-GP · Glosa de gasto personal», haz clic en «Aceptar».
2. Lee «Esta sugerencia pide tu confirmación antes de aplicarse.» y haz clic en «Confirmar».
3. O bien, «Acciones» → «Excluir», y escribe el «Motivo», que es obligatorio ([módulo 08](08-compras.md)).

**Resultado esperado:** «Compra excluida.» (o «Sugerencia aceptada.»). La compra pasa a «Excluidas». Si aceptaste la sugerencia, el motivo queda como «Gasto personal (R-GP): zapatilla», con la palabra que la disparó, y se ve debajo de «Excluida». La sugerencia de gasto personal **siempre** pide confirmación y no se acepta en bloque: va fila por fila.

Si la marca es falsa, no hagas nada. La compra sigue vigente, con su chip, y puedes generar el archivo igual. R-GP solo avisa y no bloquea ([módulo 10](10-generar-archivo.md)).

### Enseñarle palabras nuevas al excluir

1. Excluye la compra (por «Acciones» → «Excluir» o desde la lupa).
2. Si tu rol tiene `reglas.gestionar` y la compra tiene XML, se abre «Aprender estas palabras»: «Elige las palabras que el sistema debe marcar en próximas compras y su categoría.».
3. Marca la casilla «Incluir el término N» de las palabras que quieras. Puedes corregir el texto del término.
4. Elige la categoría de cada una en «Categoría del término N».
5. Haz clic en «Aprender palabras». Con «Ahora no» sales sin guardar nada.

**Resultado esperado:** «Palabras aprendidas: …». Si alguna ya existía, «Ya existían y se omitieron: …». Haz clic en «Cerrar».

- Se proponen hasta 10 términos de la descripción. No se proponen números, unidades (und, kg…), palabras vacías ni lo que ya está activo.
- Si el término tiene otra forma que puede confundir (por ejemplo «lentes», que también es el lente de una cámara), ves «No aplica si el ítem dice: …». Esas excepciones se guardan con la palabra.
- Sin marcar ninguna: «Marca al menos una palabra.». Sin categoría: «Elige una categoría para cada palabra marcada.». Un término mal escrito: «Cada término debe ser una sola palabra de 3 a 40 letras o números.».
- Si el diálogo no tiene nada que ofrecer (la compra no tiene XML, o ya no está excluida), simplemente no se abre. Excluir nunca falla por esto.

### Volver a evaluar un periodo

Un cambio en el diccionario, el umbral o las categorías **no toca** las marcas ya guardadas. Rige desde la siguiente evaluación de cada compra (descarga, XML nuevo o acción de la grilla). Para aplicarlo ya a todo el periodo:

1. Abre «Compras» de un periodo **abierto**.
2. Haz clic en «Volver a evaluar».
3. Espera «Volviendo a evaluar las compras del periodo…».

**Resultado esperado:** «Compras evaluadas de nuevo.». Las compras cuyos hallazgos cambian suman una evaluación nueva. **No** se crean versiones ni se excluye nada. Con el periodo revisado o generado el botón no aparece, y si lo pidieras por otra vía el servidor responde «Solo se puede volver a evaluar un periodo abierto.». Reábrelo primero ([módulo 08](08-compras.md)).

### Ver y ajustar el diccionario del estudio

1. En el menú, haz clic en «Reglas del motor» (en celular, dentro de «Más»). Se abre `/configuracion/reglas`.
2. Baja hasta la sección «Gastos no deducibles».
3. Revisa «Palabras globales» (la base de ContApp) y «Palabras del estudio» (las tuyas).

**Resultado esperado:** ves cada palabra con su «Categoría», sus «Excepciones» (o «Sin excepciones») y su «Estado». En las propias ves también el «Origen» («Manual» o «Aprendida») y el autor («Por <nombre>»). El contador dice «N de 2.000». Usa «Buscar palabra» para filtrar.

#### Desactivar o reactivar una palabra global para tu estudio

1. En «Palabras globales», haz clic en «Desactivar» en la fila (el botón dice «Desactivar «polo» para el estudio» para lectores de pantalla).
2. Para devolverla, «Reactivar».

Queda «Desactivada para el estudio». Solo afecta a tu estudio y no cambia la palabra global.

#### Agregar una palabra propia

1. Haz clic en «Agregar palabra».
2. Escribe la «Palabra» (una sola palabra, de 3 a 40 letras o números).
3. Elige la «Categoría».
4. Si quieres, escribe «Excepciones (separadas por coma)»: hasta 5 frases de 1 a 3 palabras. Si una de esas frases aparece en el mismo ítem, la palabra no cuenta en ese ítem.
5. Haz clic en «Guardar palabra».

**Resultado esperado:** «Palabra agregada.». Una palabra propia se puede «Desactivar» y «Reactivar», pero no se borra.

- Hasta 2.000 palabras propias activas: «El estudio alcanzó el límite de 2.000 palabras propias activas.».
- Repetir una palabra: «Esa palabra ya existe en el diccionario.». El plural simple cuenta como la misma palabra («audifono» y «audifonos»).
- Los mensajes de error: «La palabra debe ser una sola palabra de 3 a 40 letras o números.», «Hasta 5 excepciones de 1 a 3 palabras cada una.», «Elige una categoría.».

#### Cambiar el umbral

1. En «Umbral de sospecha», escribe un entero de 1 a 20.
2. Haz clic en «Guardar umbral».

**Resultado esperado:** «Umbral guardado.». Un umbral alto marca menos compras y uno bajo marca más. Por omisión es 3. Un valor fuera de rango da «El umbral debe ser un número entero de 1 a 20.». Aun con umbral 1, sin palabra clave no hay marca.

### Ajustar las categorías permitidas de un cliente

Una ferretería que compra ropa suma puntos. Una tienda de ropa que compra ropa, no debería. Así se lo dices a ContApp:

1. En la ficha del cliente, haz clic en «Reglas aprendidas». Se abre «Reglas del cliente».
2. Baja a «Categorías permitidas».
3. Lee «Giro del cliente: CIIU 4752 · sección G» y marca las categorías que su negocio sí compra o vende (por ejemplo, «Calzado y ropa» para una tienda de ropa).
4. Haz clic en «Guardar categorías».

**Resultado esperado:** «Categorías guardadas.». La señal «Categoría no permitida para el giro» deja de sumar para esas categorías desde la siguiente evaluación.

- Si el cliente no tiene giro registrado, dice «El cliente no tiene CIIU registrado: solo cuentan las categorías que quites.».
- Si su sección no permite nada por defecto, dice «Su sección CIIU no permite ninguna categoría por defecto.».
- Sin permiso: «No tienes permiso para cambiar las categorías de este cliente.». Cliente archivado: «El cliente está archivado: no se puede modificar.».

Por omisión, comercio y manufactura no permiten ninguna de las seis categorías. Alojamiento y comidas permite «Alimentos y bebidas personales»; enseñanza, «Útiles escolares» y «Juguetes»; salud, «Cuidado personal»; artes y esparcimiento, «Entretenimiento», «Juguetes» y «Alimentos y bebidas personales»; y otros servicios, «Cuidado personal». Tú ajustas por cliente.

### Apagar la detección

1. En «Reglas del motor», busca la regla «R-GP» y su interruptor.
2. Haz clic para dejarla «Inactiva».

**Resultado esperado:** la regla no se evalúa en las siguientes evaluaciones, **en todos los clientes del estudio**. Las marcas ya guardadas no se borran. Solo Dueño y Administrador pueden. Para encenderla otra vez, el mismo interruptor ([módulo 13](13-reglas-aprendidas.md)).

## Qué ves en pantalla

![Grilla de compras de 202610 con el chip «Posible gasto no deducible · 9 puntos» en F001-5070](web/img/gastos-chip.png)

![Lupa de F001-5070 con las señales del puntaje y «Puntaje: 9»](web/img/gastos-lupa.png)

![«Reglas del motor», sección «Gastos no deducibles» con el umbral y las palabras globales](web/img/gastos-reglas.png)

- **En la grilla:** el chip rojo «Posible gasto no deducible · N puntos» junto a la alerta «R-GP» y, si corresponde, «Excluida».
- **En la lupa:** el hallazgo «R-GP · Glosa de gasto personal» con su explicación, la lista de señales y el puntaje.
- **En «Reglas del motor»:** el interruptor de «R-GP» y, debajo, la sección «Gastos no deducibles».
- **En «Reglas del cliente»:** la tarjeta «Categorías permitidas».
- **Tras excluir:** el diálogo «Aprender estas palabras».

### Las categorías de palabras

| Categoría | Ejemplos de la base |
|---|---|
| «Calzado y ropa» | zapatilla, zapato, sandalia, bota, polo, casaca, blusa, vestido, pantalón, camisa |
| «Juguetes» | juguete, peluche, muñeca, pelota, triciclo |
| «Entretenimiento» | videojuego, cine, concierto, netflix, spotify, karaoke |
| «Alimentos y bebidas personales» | golosina, chocolate, helado, cerveza, vino, pisco, cigarro |
| «Cuidado personal» | perfume, colonia, maquillaje, shampoo, desodorante |
| «Útiles escolares» | lonchera, mochila, plastilina, cartuchera, papelote |

Algunas llevan excepciones de fábrica: «zapatilla», «zapato» y «bota» no cuentan si el ítem dice «seguridad»; «polo» no cuenta si dice «a tierra». ContApp ignora tildes y mayúsculas y reconoce el plural simple y las abreviaturas con punto («zapat.»).

## Reglas y límites

- **Nunca excluye sola.** Aceptar la sugerencia exige confirmación, fila por fila. La versión vigente de la compra no cambia al evaluar ni al volver a evaluar.
- **Sin XML no hay marca.** La descripción sale del XML. Cuando el XML llega, la compra se evalúa.
- **Sin palabra clave no hay marca.** Rubro, categoría, fecha y proveedor solo suben o bajan el puntaje de una compra que ya tiene palabra clave.
- **Mismas compras, mismo resultado.** El puntaje no depende del orden de los ítems ni de las palabras.
- **Solo compras.** Las ventas no se evalúan.
- **Solo avisa.** Una marca no bloquea la prevalidación ni la generación del archivo ([módulo 10](10-generar-archivo.md)). Tampoco impide que otras reglas, como R-HIS o R-STD ([módulo 13](13-reglas-aprendidas.md)), se apliquen a la misma compra.
- **Cada estudio, su diccionario.** Las palabras que aprendes o agregas son solo de tu estudio. No pasan a otros estudios ni al diccionario global.
- **Cuándo rigen los cambios.** Palabras, umbral y categorías rigen en la siguiente evaluación de cada compra, o en todo el periodo con «Volver a evaluar» (solo periodos abiertos).
- **Feriados.** La lista de feriados nacionales cubre 2025, 2026 y 2027. Desde 2028, la señal de fecha solo mira sábados y domingos hasta que se añada el año.
- **Giro y rubro.** Si ContApp no logra la actividad del proveedor o del cliente, esas señales suman 0 y la compra puede no marcarse. Se ve en la lupa solo si ya hay marca.
- **Cliente archivado.** Ves las marcas, pero no cambias categorías, ni aprendes, ni evalúas.
- **Auditoría.** Agregar, desactivar, reactivar o aprender una palabra, desactivar o reactivar una global, cambiar el umbral y cambiar las categorías de un cliente quedan en «Auditoría» ([módulo 11](11-auditoria-y-notificaciones.md)), por ejemplo «Cambió el umbral de gastos no deducibles». Nunca se guarda la descripción completa del ítem.

### Tablas pendientes de revisión

Las palabras de la base, sus excepciones (incluidas las sugeridas para «medias», «lentes» y «tirantes»), la matriz de categorías por giro, la lista de rubros de consumo personal y los feriados son una **primera versión**. **Todavía están pendientes de revisión por un contador del equipo.**

Pueden dejar pasar gastos que sí lo son, o marcar compras legítimas. Hasta que se revisen, trata cada marca como una pista, no como un dictamen, y ajusta el diccionario y las categorías de tus clientes con tu criterio.

| Mensaje que ves | Por qué | Qué hacer |
|---|---|---|
| «Solo se puede volver a evaluar un periodo abierto.» | El periodo está revisado o generado. | Reábrelo ([módulo 08](08-compras.md)) y vuelve a evaluar. |
| «Otra persona cambió esto mientras tanto. Se recargaron los datos; revísalos e inténtalo de nuevo.» | Alguien editó el diccionario, el umbral o las categorías antes que tú. | Revisa lo que se ve ahora y repite el cambio si hace falta. |
| «Esa palabra ya existe en el diccionario.» | Ya está, en esa forma o en su plural simple. | Búscala con «Buscar palabra». |
| «La compra no tiene XML para aprender palabras.» | No llegó el XML de la compra. | Espera el XML o súbelo ([módulo 09](09-lupa-y-xml.md)). |
| «La compra ya no está excluida.» | Alguien la restauró mientras tanto. | Excluye de nuevo si corresponde. |
| «No tienes permiso para realizar esta acción.» | Tu rol no tiene el permiso. | Pide el cambio a un Dueño o Administrador. |

## Pruébalo con los datos de prueba

Usa el cliente `20700000002` («PRUEBA CONTRIBUYENTE S.A.C.»), una ferretería (actividad 4752 en el simulador), con las compras de `202610` descargadas y los XML ya llegados. Entra como `ua@seed.contapp.test`.

La compra de prueba es la **F001-5070** de «PRUEBA PROVEEDOR CALZADO S.A.C.» (actividad 4771), emitida el 14/10/2026 por 150.00 más 27.00 de IGV. Su descripción es «Par de zapatillas deportivas de prueba (PRUEBA)».

1. **Chip.** En «Compras» de `202610`, la F001-5070 muestra «Posible gasto no deducible · N puntos». Las demás compras no tienen chip.
2. **Lupa.** Ábrela. En «R-GP · Glosa de gasto personal» ves «Palabra clave: zapatilla (1 de 1 ítems)» (+3), «Rubro del proveedor no relacionado con el giro del cliente» (+3) y «Categoría no permitida para el giro: calzado-ropa» (+2). Si el proveedor es nuevo para el cliente, suma «Proveedor nuevo para el cliente» (+1). El total es «Puntaje: 8», o «Puntaje: 9» con esa señal. Con los datos de prueba recién descargados el proveedor es nuevo, así que verás «Puntaje: 9».
3. **Categorías.** Entra a «Reglas del cliente» y baja a «Categorías permitidas». Verás «Giro del cliente: CIIU 4752 · sección G». Marca «Calzado y ropa» y «Guardar categorías»: «Categorías guardadas.». Vuelve a «Compras»: el chip sigue igual hasta que evalúes de nuevo.
4. **Volver a evaluar.** Con el periodo «Abierto», haz clic en «Volver a evaluar». Verás «Volviendo a evaluar las compras del periodo…» y luego «Compras evaluadas de nuevo.». En la lupa ya no sale la señal de categoría y el puntaje baja 2.
5. **Umbral.** En «Reglas del motor» → «Gastos no deducibles», pon «Umbral de sospecha» en `10` y «Guardar umbral»: «Umbral guardado.». Vuelve a «Volver a evaluar» en «Compras»: el chip de la F001-5070 desaparece, porque el puntaje no llega a 10. Devuelve el umbral a `3` y evalúa otra vez.
6. **Excluir y aprender.** En la F001-5070, «Acciones» → «Excluir», motivo «Gasto personal: zapatillas», «Excluir». Se abre «Aprender estas palabras». Verás propuestas como «deportivas» (no «zapatillas», que ya está en el diccionario). Marca «deportivas», elígele «Calzado y ropa» y «Aprender palabras»: «Palabras aprendidas: deportivas.». «Cerrar».
7. **Ver lo aprendido.** En «Reglas del motor» → «Palabras del estudio» aparece «deportivas» con origen «Aprendida» y «Por Usuario A». Si repites el aprendizaje de la misma palabra, sale «Ya existían y se omitieron: deportivas.».
8. **Restaurar.** En «Excluidas», «Acciones» → «Restaurar» en la F001-5070: vuelve a «Con IGV» con su chip.
9. **Desactivar una global.** En «Palabras globales», busca «zapatilla» y haz clic en «Desactivar «zapatilla» para el estudio»: sale «Desactivada para el estudio». Reactívala con «Reactivar».
10. **Apagar.** En «Reglas del motor», apaga «R-GP». Los chips ya guardados siguen; las evaluaciones nuevas ya no marcan. Vuelve a encenderla.
11. **Sin permiso.** Entra con un Asistente asignado: ves el chip y la lupa, puedes excluir y «Volver a evaluar», pero al excluir no se abre «Aprender estas palabras». Con Lectura, ves el chip y las señales sin «Volver a evaluar» ni «Acciones». En «Reglas del motor», un Contador ve la sección en solo lectura.
12. **Auditoría.** Como Dueño, en «Auditoría», verás «Cambió el umbral de gastos no deducibles», «Cambió las categorías permitidas de un cliente en gastos no deducibles», «Aprendió una palabra de gastos no deducibles al excluir una compra», «Desactivó una palabra global del diccionario para el estudio» y «Reactivó una palabra global del diccionario para el estudio». Ninguna muestra la descripción de la compra.

<!-- VERIFICAR: pasos 4 y 5: que el chip desaparezca tras «Volver a evaluar» cuando el puntaje baja del umbral (la spec dice que se agrega una evaluación a las compras cuyos hallazgos cambian, y lo cubre una prueba de backend, pero no se vio en pantalla). -->

## Problemas frecuentes

| Síntoma | Causa | Solución |
|---|---|---|
| Una compra con «zapatillas» no tiene chip. | No llegó el XML, la palabra está desactivada, o la descripción tiene una excepción («seguridad»). | Espera los trabajos de XML ([módulo 09](09-lupa-y-xml.md)) y revisa la palabra en «Reglas del motor». |
| Una compra sin chip debería tenerlo y tiene palabra clave. | El puntaje no llega al umbral (por ejemplo, un umbral de 10 o una señal de −4). | Baja el umbral o revisa las señales en «Reglas del motor». |
| Cambié una palabra y el chip no cambia. | Los cambios rigen en la siguiente evaluación. | Pulsa «Volver a evaluar» en el periodo abierto. |
| No veo «Volver a evaluar». | El periodo no está «Abierto» o tu rol es Lectura. | Reabre el periodo o pide a otro rol. |
| No se abre «Aprender estas palabras» al excluir. | Tu rol no tiene `reglas.gestionar`, o la compra no tiene XML, o ya no tiene nada que ofrecer. | Pide a un Contador, Administrador o Dueño. |
| No puedo editar el diccionario ni el umbral. | Solo Dueño y Administrador con alcance global pueden. | Pídeselo a ellos. |
| Agregué una palabra que ya existía como global y no veo diferencia. | La palabra propia reemplaza a la global igual o en su otra forma (plural simple). | Es lo esperado. Revisa las dos en «Reglas del motor». |
| El chip aparece en muchas compras de un cliente de comercio. | Por omisión comercio y manufactura no permiten ninguna categoría. | Agrega en «Categorías permitidas» lo que ese cliente vende. |
| Un feriado de 2028 no se reconoce. | La lista cubre 2025 a 2027. | Se verá solo el fin de semana hasta que se añada el año. |

## Comprueba lo aprendido

1. Una compra tiene rubro del proveedor, proveedor nuevo y fin de semana, pero ninguna palabra de la lista. ¿Se marca?
2. Apagas la palabra global «polo» para tu estudio. ¿Cambia algo en otros estudios? ¿Y en las marcas ya guardadas?
3. Un estudio cambia el umbral de 3 a 9. ¿Cuándo deja de marcarse una compra que ya estaba marcada con 8 puntos?
4. Un Asistente excluye una compra marcada. ¿Puede enseñarle palabras nuevas a ContApp?
5. Aceptas «R-GP» de una fila y ves «Esta sugerencia pide tu confirmación antes de aplicarse.». ¿Puedes hacerlo en bloque con 30 compras?
6. Un cliente de manufactura compra ropa de trabajo y todas salen marcadas con «Categoría no permitida para el giro». ¿Qué ajustas?

<details>
<summary>Soluciones</summary>

1. No. Sin palabra clave no hay marca, aunque las otras señales sumen. Esas señales solo suben o bajan el puntaje de una compra que ya tiene palabra clave.
2. No cambia en otros estudios: es solo para el tuyo. Las marcas ya guardadas tampoco cambian solas. La palabra deja de contar desde la siguiente evaluación, o al instante con «Volver a evaluar» en un periodo abierto.
3. En la siguiente evaluación de esa compra (nueva descarga, XML nuevo o acción de la grilla), o cuando pulsas «Volver a evaluar» en un periodo abierto. La marca guardada no se borra sola.
4. Puede excluir, porque tiene `sire.clasificar`. Pero no ve «Aprender estas palabras», que pide `reglas.gestionar`.
5. No. La sugerencia de gasto personal siempre pide confirmación y se acepta fila por fila. En bloque solo se acepta el redondeo (R-RED).
6. Las «Categorías permitidas» del cliente, en «Reglas del cliente»: marca «Calzado y ropa» y «Guardar categorías». Luego «Volver a evaluar».

</details>

## Para saber más

- Spec: [`docs/specs/027-gastos-no-deducibles/spec.md`](../specs/027-gastos-no-deducibles/spec.md) (reglas, señales y criterios). Plan y tareas en la misma carpeta.
- Datos de prueba: [`fixtures/LEEME.md`](../../fixtures/LEEME.md) (actividad de los RUC de prueba y XML simulados).
- Requisitos: RF-116, RF-117, RF-118 · HU-41, HU-42.
- Relacionados: [módulo 08 · Compras](08-compras.md) (R-GP, excluir y restaurar) · [módulo 09 · La lupa y el XML](09-lupa-y-xml.md) · [módulo 13 · Reglas aprendidas](13-reglas-aprendidas.md) (interruptores del motor).
