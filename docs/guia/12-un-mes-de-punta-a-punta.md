# 12 · Un mes de trabajo de punta a punta

> Anterior: [11 · Auditoría y notificaciones](11-auditoria-y-notificaciones.md) · Siguiente: [13 · Reglas aprendidas](13-reglas-aprendidas.md) · Índice: [00-indice.md](00-indice.md)

Este módulo une todo lo anterior en un solo recorrido: el cierre de compras y ventas de octubre de 2026 de un cliente, desde que lo das de alta hasta que generas el archivo y, si tu estudio lo tiene encendido, lo envías a SUNAT. Al terminar sabrás en qué orden se usa cada pantalla, qué no hace todavía ContApp y cómo resolver los problemas más comunes.

> **Este recorrido se probó de verdad.** Levantamos ContApp con PostgreSQL, Redis y los datos del seed, y un navegador automático siguió estos pasos. Las cifras y los mensajes de abajo son los que se vieron en pantalla. Donde la prueba encontró un problema de configuración, está explicado en «Problemas frecuentes».

## Para qué sirve

En un estudio, el cierre del mes de cada cliente se repite: bajar la propuesta del SIRE, revisarla, corregir lo que SUNAT trae mal, revisar que no falten comprobantes y presentar el reemplazo. ContApp ordena ese trabajo en cinco momentos:

| Momento | Qué haces | Módulo |
|---|---|---|
| **1. Preparar** (una vez por cliente) | Alta del cliente, perfil fiscal, responsable y credenciales | [05](05-clientes.md), [03](03-equipo-roles-asignaciones.md), [06](06-credenciales-y-trabajos.md) |
| **2. Traer** | Descargar la propuesta de compras y de ventas del periodo (simulada, o real si activas la conexión) | [07](07-ventas.md), [08](08-compras.md), [19](19-sire-real.md) |
| **3. Revisar y corregir** | Alertas, sugerencias, lupa con el XML, posibles gastos no deducibles, correlatividad, cruce con SOL, corregir montos de ventas, exclusiones | [08](08-compras.md), [09](09-lupa-y-xml.md), [16](16-gastos-no-deducibles.md), [07](07-ventas.md) |
| **4. Cerrar** | Prevalidar, ver el resumen de cambios, generar y descargar el archivo; y enviarlo a SUNAT y seguir el ticket | [10](10-generar-archivo.md), [20](20-enviar-a-sunat.md) |
| **5. Controlar** | Prorrata e IGV estimado del mes, buzón SOL del cliente, auditoría de quién hizo qué y notificaciones (campana y correo) | [15](15-prorrata-igv.md), [14](14-buzones-sol.md), [11](11-auditoria-y-notificaciones.md) |
| **Mes siguiente** | Las compras de los proveedores que pediste «Recordar» (o que activaste al importar el historial) llegan ya clasificadas. El catálogo de proveedores de ContApp afina los avisos de ISC e ICBPER | [13](13-reglas-aprendidas.md), [18](18-catalogo-de-proveedores.md) |

## Quién puede usarlo

| Rol | En este recorrido |
|---|---|
| Dueño o Administrador | Todo: alta del cliente, credenciales, correcciones, cruce con SOL, prorrata, generar, reabrir y enviar a SUNAT (`sire.enviar`). |
| Contador | Credenciales, descargas, correcciones, cruce con SOL, prorrata y generar el archivo (tiene `sire.aprobar_generar`). No crea clientes y no envía a SUNAT (no tiene `sire.enviar`). |
| Asistente | Correcciones y cruce con SOL en los clientes asignados. Ve el previo y descarga versiones, pero no genera ni gestiona la prorrata. |
| Lectura | Solo mira. |

El detalle está en el [módulo 03](03-equipo-roles-asignaciones.md).

## Antes de empezar

- ContApp arrancado como en el [módulo 01](01-preparar-entorno.md), **con `STORAGE=local` y una ruta completa en `STORAGE_DIR`**. Sin eso, la descarga del archivo generado falla.
- Entra con `ua@seed.contapp.test` (Dueño del «Estudio A (seed)»), contraseña `desarrollo-contapp-2026` (solo para pruebas locales). Como es Dueño, la primera vez debe activar la verificación en dos pasos con una aplicación autenticadora ([módulo 17](17-seguridad-de-tu-cuenta.md)); después, cada ingreso pide el código.
- Deja `SIRE_CLIENT=mock` (el valor de `.env.example`): los números de este recorrido son los de los datos de prueba. Con la conexión real ([módulo 19](19-sire-real.md)) no se repiten.
- Usa únicamente datos de prueba y claves inventadas. Lee el aviso del [índice](00-indice.md).

## Paso a paso

### Momento 1: preparar al cliente

1. «Clientes» → «Nuevo cliente». Escribe `20700000001` y pasa al siguiente campo: sale «El RUC no es válido.». Corrígelo a `20700000002`, razón social `PRUEBA CONTRIBUYENTE S.A.C.`, régimen «Régimen General (RG)», y «Crear cliente».
2. En la ficha, en «Credenciales», pulsa «Verificar» en la SIRE antes de guardar nada: «Primero guarda la credencial.».
3. Guarda la SOL (`PRUEBA01` / `CLAVEPRUEBA1`) y la SIRE (client_id `11111111-2222-3333-4444-555555555555`, client_secret `SECRETOPRUEBA1`). Las dos quedan «Configurada».
4. Pulsa «Verificar» en las dos. Verás «Verificando…» y, en unos segundos, «Verificada el <fecha>». En «Trabajos» aparecen «Verificando clave SOL», «Verificando credencial SIRE» y «Consultando datos de RUC», todos «Completado».

**Resultado esperado:** el cliente listo, con las dos credenciales verificadas y la campana «Notificaciones» del menú con avisos nuevos. Desde ahora ContApp también revisa solo su buzón SOL ([módulo 14](14-buzones-sol.md)).

> **Cliente nuevo con historia.** Si el cliente ya presentaba sus registros antes de llegar al estudio, aquí conviene ir a «Reglas aprendidas» → «Importar historial» y activar las candidatas que te convenzan: se aplicarán desde la próxima descarga de un periodo posterior a los importados ([módulo 13](13-reglas-aprendidas.md)). Si el cliente es de la Amazonía y vende exonerado, marca esos datos en su perfil fiscal antes de descargar: ContApp sugerirá DNG en sus compras (R-STD).

### Momento 2: traer las compras

5. En el encabezado de la ficha, «Compras». En «Periodo (AAAAMM)» escribe `202610` y pulsa «Descargar».
6. Debe salir «5 nuevas, 0 distintas», el estado «Abierto» y el «Resumen del periodo»: Base DG 1,041.98, IGV DG 46.71, ICBPER 1.50 y Total 1,090.19. En la grilla, «4 compras cargadas» (vista «Con IGV»).
7. Espera unos segundos a que lleguen los XML (en «Trabajos» salen con su nombre técnico, `xml.obtener`) y vuelve a abrir la pantalla con el periodo. La forma más rápida es la dirección terminada en `/compras?periodo=202610`: si recargas con F5 sin ella, la pantalla olvida el periodo.

### Momento 3: revisar y corregir

8. Lee las alertas de la grilla:
   - F001-2056: «R-MIX: 1.61 no es 18 % ni 10.5 % de 21.48; el XML indica gravado 8.97».
   - F001-5070: el chip «Posible gasto no deducible · N puntos» en la columna «Comprobante», junto a la insignia de alerta «R-GP» (spec 027; ver [módulo 16](16-gastos-no-deducibles.md)).
   - Todas: «R-NEW: Proveedor nuevo: elige la clasificación» (es el primer periodo del cliente).
9. Abre «Generar archivo» **antes** de corregir: en «Errores» está F001-2056 con `IGV` y «1.61 no es 18 % ni 10.5 % de 21.48», con «Ubicar en la grilla». El botón «Generar» está deshabilitado. Esto es la prevalidación: el sistema no te deja generar un archivo que SUNAT procesaría con errores.
10. En F001-2056: «Acciones» → «Aceptar sugerencias» → «Aceptar» en «R-MIX · Compra mixta». Sale «Sugerencia aceptada.» y la fila queda con 8.97 de base, 1.61 de IGV y 12.51 de no gravado.
11. Vista «Sin IGV», F001-1040 (San Juan): «R-ISC: Base gravada con IGV 0: el XML indica ISC». «Acciones» → «Aceptar sugerencias» → «Aceptar». La base pasa a 0.00 y el ISC a 770.00.
12. Mira el resumen: Base DG vigente 259.47, No gravado +12.51, ISC +770.00 y el **Total sigue en 1,090.19 «(sin cambio)»**. Corregiste dónde va cada monto, no cuánto suman.
13. Abre la lupa de F001-2056 (botón «Ver comprobante» de la columna «Lupa»): en «Comparación SIRE y XML» todas las filas dicen «Coincide».
14. **Gastos no deducibles ([módulo 16](16-gastos-no-deducibles.md)).** Abre la lupa de F001-5070. En «Señales del puntaje» verás «Palabra clave: zapatilla (1 de 1 ítems)», «Rubro del proveedor no relacionado» y «Categoría no permitida para el giro: calzado-ropa». Es un indicio, no una sentencia: tú decides.15. Excluye la zapatilla: F001-5070 → «Acciones» → «Excluir», motivo «Gasto personal: zapatillas» (el motivo es opcional, pero conviene escribirlo) → «Excluir». El Total pasa a «1,090.19 | 913.19 | -177.00 (disminuye)». ContApp puede ofrecerte «Aprender estas palabras»: pulsa «Ahora no» si no quieres ampliar el diccionario del estudio. Si lo cambias, «Volver a evaluar» revisa de nuevo las compras del periodo abierto.

### Momento 4: cerrar el periodo

16. Abre «Generar archivo». Ya no hay errores y «Generar» está habilitado. Púlsalo.
17. En unos segundos aparece en «Versiones generadas»: «Versión 1 · Generado el <fecha> por Usuario A», `LE2070000000220261000080400021112.zip · 4 líneas`, la huella «SHA-256 del ZIP» completa y ninguna marca de «Provisional» (el archivo está en el formato oficial de SUNAT). El estado del periodo pasa a «Generado» y «Acciones» de la grilla queda deshabilitado («El periodo ya está generado: reábrelo para modificarlo.»).
18. Pulsa «Descargar» en la versión 1. El ZIP trae `LE2070000000220261000080400021112.TXT` con 4 líneas de 37 campos separados por `|` (la zapatilla excluida no está), con F001-2056 con 8.97 de base gravada, 1.61 de IGV y 12.51 no gravados, y F001-1040 con 770.00 en la columna de ISC.

**Enviar a SUNAT (opcional, solo con el envío encendido).** Con la versión generada y el periodo «Generado», quien tiene `sire.enviar` (Dueño o Administrador) ve la sección «Envío a SUNAT» en el panel «Generar archivo». Ahí pulsa «Enviar a SUNAT», revisa el resumen, escribe el periodo `202610` y pulsa «Confirmar envío». El estado avanza solo: «Pendiente de envío», «Subiendo el archivo a SUNAT…», «En proceso en SUNAT» con su ticket y, al final, «Procesado por SUNAT» o «Procesado con errores». El periodo pasa a «Enviado a SUNAT». En la campana llega el aviso del resultado. En esta prueba solo funciona con el simulador (`SIRE_ESCRITURA=mock`); el envío real está apagado de fábrica y se activa como explica el [módulo 20](20-enviar-a-sunat.md). Si no lo tienes encendido, descarga el ZIP y súbelo tú.

**Para probar las versiones:**

19. «Reabrir» → «Confirmar» (si ya enviaste a SUNAT, confirma además el aviso «SUNAT ya tiene esa versión…»). En «Excluidas», F001-5070 → «Acciones» → «Restaurar»: «Compra restaurada.».
20. «Generar archivo»: el panel avisa «Reabierto después de la última versión». «Generar» crea la «Versión 2» con 5 líneas, y la versión 1 sigue en la lista con su huella original.

### Momento 2 y 3 en ventas

21. Desde «Compras», el enlace «Ventas» del encabezado, que conserva el periodo. También llegas desde la ficha del cliente (enlace «Ventas»: ahí escribe `202610`) o con la dirección terminada en `/ventas?periodo=202610`. Pulsa «Descargar»: «11 nuevos, 0 difieren».
22. En el resumen, el total del periodo es 1784.30 (10 comprobantes que suman; la F002-2 en dólares no suma porque no trae tipo de cambio). En la correlatividad: «Falta B001-291» y «Faltan B003-402 a B003-404». Justifícalos o agrega las ventas que falten ([módulo 07](07-ventas.md)).
23. **Cruce con SOL.** En la tarjeta «Cruce con SOL» (aún dice «Aún no se cruzó este periodo con SOL.») pulsa «Cruzar con SOL». Espera unos segundos («Cruzando con SOL…»). En «Emitidos en SOL que faltan en la propuesta» aparecen B001-291 (2026-10-04, 118.00, también como B001-00000291), la factura F002-3 y la nota de crédito F001-5, cada una con «Agregar»; en «Anulados en SOL», F001-20, sin botón. Pulsa «Agregar»: el formulario «Agregar venta» sale prellenado. Confírmalo con «Agregar»: «Venta agregada.» y la serie B001 pasa a «Numeración completa». Los emitidos de SOL son simulados ([módulo 07](07-ventas.md)).
24. «Generar archivo»: en «Errores», «F002-2 · Falta el tipo de cambio de un comprobante en USD». Es una venta en dólares sin tipo de cambio: no se corrige en ContApp, y ponerla en 0.00 no quita ese error. Pulsa «Excluir» en ese error con un motivo y genera la versión 1 del RVIE. Si fuera un monto mal en una venta en soles, se corrige en la grilla con «Más» → «Corregir montos» ([módulo 07](07-ventas.md)). Excluir una venta válida baja el IGV del archivo: hazlo solo cuando no hay otra salida.

### Momento 5: controlar

25. **Prorrata e IGV estimado** ([módulo 15](15-prorrata-igv.md)). En la ficha del cliente, enlace «Prorrata» (`/clientes/<id>/prorrata`). En «Mes de cálculo» elige `202610` y pulsa «Obtener declaraciones» (en «Trabajos» aparece `sol.declaraciones.descargar`, simulado). Verás «Sin declaración en: 2026-10»: ese mes toma las ventas del SIRE (origen «SIRE»); los demás, «Declarado» o «Rectificatoria». La tarjeta «Coeficiente de prorrata» sale «Provisional» mientras falte algún mes, y «IGV estimado del mes» descompone IGV de ventas, crédito de compras DG, crédito DGNG por la prorrata y IGV DNG sin crédito. Si falta un mes, usa «Ingresar a mano». El coeficiente sale «73,14 %»; el IGV depende de cómo clasificaste las compras (con las compras sin clasificar, «A pagar» `202.59`). El estimado no incluye saldo a favor anterior, percepciones ni retenciones.26. **Buzón SOL.** En la ficha del cliente pulsa «Revisar buzón ahora» (o espera la revisión automática): «Revisión encolada.». Luego, en el menú, «Buzones» → «Críticos pendientes». Con los datos de prueba verás seis críticos, entre ellos «Crítico · Coactiva». Abre la coactiva, pulsa «Abrir en SUNAT» → «Confirmar» para leerla y, cuando la hayas gestionado, escribe un «Comentario» y pulsa «Marcar como atendido» ([módulo 14](14-buzones-sol.md)).
27. «Auditoría» (en el menú lateral; en celular, dentro de «Más»): verás las acciones de este recorrido, como la creación del cliente, las credenciales guardadas, las sugerencias aceptadas, la exclusión y la generación, con autor y hora.
28. La campana «Notificaciones» del menú muestra los trabajos terminados que lanzaste (verificaciones, descargas, generación) y un aviso «Mensaje crítico en el buzón SOL de PRUEBA CONTRIBUYENTE S.A.C.: …» por cada mensaje crítico nuevo. Los hechos críticos también llegan por correo, y un resumen diario, según lo que elijas en «Correo» de tu cuenta ([módulo 11](11-auditoria-y-notificaciones.md)); con `CORREO_PROVIDER=consola` los verás en la terminal 1.

## Qué ves en pantalla

| Pantalla | Qué tiene que estar bien antes de pasar al siguiente momento |
|---|---|
| Ficha del cliente | Las dos credenciales «Verificada». |
| Compras / Ventas | Estado «Abierto», descarga hecha, alertas revisadas. |
| Generar archivo | «Errores» vacío, avisos leídos, resumen de cambios que tenga sentido. |
| Versiones generadas | La versión con su huella; el periodo «Generado». |
| Envío a SUNAT | Si enviaste: «Procesado por SUNAT» y el periodo «Enviado a SUNAT»; o los errores de SUNAT leídos y corregidos. |
| Ventas, «Cruce con SOL» | Los faltantes agregados o justificados; la serie B001 en «Numeración completa». |
| Prorrata del cliente | Coeficiente y «IGV estimado del mes» revisados (si dice «Provisional», faltan meses). |
| Buzones | «Críticos pendientes» vacío: cada crítico atendido, con su comentario. |

## Reglas y límites

### Lo que ContApp todavía no hace

| Falta | Qué significa para ti hoy | Cuándo |
|---|---|---|
| **Enviar a SUNAT con todos los casos reales** | El envío y el seguimiento del ticket ya existen ([módulo 20](20-enviar-a-sunat.md)), pero vienen apagados, el primer envío real se probó en un piloto y aún se confirman en uso real el reporte de errores de SUNAT y las acciones «Aceptar propuesta en SUNAT» y «Registrar preliminar en SUNAT». Haz un piloto supervisado antes del primer cliente real. | Spec 032, hecha con pendientes |
| **Buzón SOL real** | El buzón es una simulación: ContApp no entra al portal de SUNAT. Tampoco responde ni sube documentos: solo lee. | Spec futura del portal SOL real |
| **Consulta RUC real** | Los datos del contribuyente al crear un cliente salen de un simulador. | Spec futura |
| **XML reales** | La lupa y las reglas que usan el XML (R-MIX, R-ISC, R-GP, R-ICB) leen XML simulados. Con propuestas reales no coinciden. | Spec futura: la fuente XML real la entrega el equipo |
| **Emitidos y PDT 621 reales de SOL** | «Cruzar con SOL» y «Obtener declaraciones» (prorrata) usan datos de prueba. La clave SOL tampoco se verifica contra SUNAT. | Spec futura del portal SOL real |
| **Corregir en ventas la fecha, el tipo de cambio o el documento del cliente** | Los montos de una venta en dólares se corrigen en soles, si tiene tipo de cambio y ya confirmaste sus montos. La fecha, el tipo de cambio y el documento no se corrigen. Una venta en dólares sin tipo de cambio se puede poner en 0.00 o excluir. | Sin fecha (fuera de la spec 072) |
| **Prorrata con las exportaciones del SIRE** | La venta ya guarda su exportación, pero la prorrata aún no la toma: si el cliente exportó, ingresa ese mes a mano ([módulo 15](15-prorrata-igv.md)). | Segunda parte de la spec 060 |
| **Comprobantes agrupados por rango** | Una propuesta de ventas con «Nro Final (Rango)» se rechaza entera. En compras pasa lo mismo, con otro mensaje ([módulo 08](08-compras.md)). | Sin fecha |
| **Producción** | No hay despliegue ni llaves de producción: la llave de cifrado `mock` está en el repositorio. Con claves reales, solo con `KEY_PROVIDER=local` y tu propia llave. En producción el worker no arranca con adaptadores `mock`, salvo `PERMITIR_ADAPTADORES_MOCK=1`. | Spec de despliegue |
| Saldo a favor, percepciones y retenciones en el IGV estimado; generar o presentar el PDT 621 | El «IGV estimado del mes» es solo una guía. | Sin fecha |
| Vencimiento de la prueba | La prueba de 14 días no vence sola; los planes los cambia el super-admin. | R3 |

Sí existen, en cambio, la **descarga real del SIRE** (propuestas de compras y ventas y registro presentado), solo lectura y apagada por defecto ([módulo 19](19-sire-real.md)), y el **envío a SUNAT** con seguimiento del ticket, también apagado por defecto ([módulo 20](20-enviar-a-sunat.md)).

### Detalles de pantalla que vas a notar

Los encontraron la prueba en vivo o la revisión del código. No impiden usar ContApp:

- Al recargar compras o ventas con F5 se pierde el periodo escrito: escribirlo no cambia la dirección. Usa la dirección con `?periodo=AAAAMM`, o entra a Ventas desde el enlace del encabezado de Compras, que lleva el periodo.
- No hay botón «Cerrar todas mis sesiones»: cambiar la contraseña cierra las demás.
- El menú no tiene un enlace «Inicio»: abre `http://localhost:3000/`.
- El panel «Trabajos» no muestra la posición en la cola, y varios tipos de trabajo salen con su nombre técnico (`xml.obtener`, `archivo.generar`, `reglas.historial.importar`, `sol.declaraciones.descargar`, `sol.ventas.cruzar`, `compras.reevaluar`). La campana también nombra «Revisar buzón ahora», «Abrir en SUNAT» e «Importar historial» como «Un trabajo en segundo plano».
- Al abrir un mensaje desde «Buzones», el detalle se abre en el «Buzón SOL» de su cliente; «Volver» regresa a esa bandeja, no a la general.
- La bandeja de buzones no se actualiza sola: se vuelve a leer al cambiar un filtro o al volver a la pestaña.
- La ficha del cliente no muestra el estado ni la condición del contribuyente que trae la consulta RUC.
- Importar ventas con una columna faltante muestra un error genérico («Ocurrió un error. Inténtalo de nuevo.»).

## Pruébalo con los datos de prueba

Todo este módulo es el «Pruébalo»: los pasos 1 a 28 usan el contribuyente `20700000002` y el periodo `202610`. Si quieres repetirlo desde cero, sigue «Empezar de cero» del [módulo 01](01-preparar-entorno.md).

## Problemas frecuentes

| Síntoma | Causa | Solución |
|---|---|---|
| El backend se cae al arrancar con `Falta DATABASE_URL para createDb` | No cargaste el `.env` en la terminal o faltó `--env-mode=loose`. | Arranca como en el [módulo 01](01-preparar-entorno.md): terminal 1 con el `.env` para backend y worker. |
| El backend se cae con `EADDRINUSE … :4000` | El frontend heredó `PORT=4000` del `.env`. | Arranca el frontend en otra terminal sin el `.env`. |
| «Descargar» una versión del archivo da error (`archivo_alterado`) | `STORAGE=mock`: el worker guardó el ZIP en su memoria y el backend no lo encuentra. | `STORAGE=local` y `STORAGE_DIR` con ruta completa; reinicia y genera de nuevo. Lo generado con `mock` no se recupera. |
| Tras recargar, la grilla aparece vacía | La pantalla olvidó el periodo. | Escríbelo de nuevo o usa `?periodo=202610` en la dirección. |
| No aparecen R-GP ni «el XML indica…» | Los XML aún no llegan, o `XML_SIMULADO_EN_REGLAS` no es `1`. | Espera los trabajos `xml.obtener` y vuelve a abrir el periodo. Revisa esa línea del `.env`. |
| «Generar» deshabilitado | Hay errores en el previo, o no tienes `sire.aprobar_generar`. | Corrige o excluye las filas del apartado «Errores»; o pide a alguien con el permiso. |
| «Acciones» deshabilitado en la grilla | El periodo está «Generado». | «Reabrir» → «Confirmar». |
| La clave SOL sale «Inválida» | Guardaste `clave-errada` (el centinela del simulador) o la credencial cambió. | Guarda otra vez la clave de prueba y pulsa «Verificar». |

## Comprueba lo aprendido

1. Generaste la versión 1, reabriste y pulsaste «Generar» sin cambiar nada. ¿Cuántas versiones hay ahora y por qué?
2. Después de aceptar R-MIX y R-ISC, ¿por qué el Total del periodo no cambia?
3. Un compañero no puede descargar ninguna versión del archivo, pero sí las ve en la lista. ¿Qué revisas primero?
4. Una venta en dólares sin tipo de cambio bloquea la generación del RVIE. ¿Puedes corregirla en ContApp? ¿Qué haces?
5. ¿Puedes enviar hoy el ZIP generado a SUNAT desde ContApp? Explica.

<details>
<summary>Soluciones</summary>

1. Sigue habiendo una: si el TXT sale idéntico a la última versión, ContApp no crea otra y el periodo vuelve a «Generado» (módulo 10).
2. Porque las sugerencias mueven montos entre columnas (de base gravada a no gravado o a ISC) sin cambiar la suma. Es una reclasificación, como un asiento que debe y haber compensan.
3. El `.env` del servidor: con `STORAGE=mock` el backend no encuentra los ZIP que guardó el worker (`archivo_alterado`). Hay que pasar a `STORAGE=local` con una ruta completa y volver a generar.
4. No: sin tipo de cambio no se corrige en ContApp, y ponerla en 0.00 no quita el error del tipo de cambio. La corrección de fondo se hace en el sistema de facturación del cliente. Lo que sí haces en ContApp es excluirla con un motivo para poder generar el periodo. Otra descarga no cambia la venta que ya tienes (solo te avisa de lo que difiere), así que si la restauras después de corregirla en tu sistema, se declaran los montos que bajaste la primera vez. Ojo: excluir una venta válida baja el IGV del archivo.
5. Sí, si tu estudio tiene el envío encendido (`SIRE_ESCRITURA` en el servidor y la bandera del estudio) y tienes `sire.enviar` (Dueño o Administrador): pulsas «Enviar a SUNAT» en «Generar archivo» y confirmas escribiendo el periodo. Viene apagado de fábrica, y en desarrollo solo funciona con un simulador. Si no está encendido, descargas el ZIP y lo presentas tú ([módulo 20](20-enviar-a-sunat.md)).

</details>

## Para saber más

- Curso técnico: [10 · Prevalidación y archivo SIRE](../curso/10-prevalidacion-y-archivo-sire.md), [12 · Compras](../curso/12-compras.md) y [15 · Pruebas E2E](../curso/15-pruebas-e2e.md), que automatiza un recorrido parecido a este.
- Envío a SUNAT: [20 · Enviar a SUNAT y seguir el ticket](20-enviar-a-sunat.md).
- Siguiente paso: [13 · Reglas aprendidas](13-reglas-aprendidas.md), para que el mes siguiente las compras de tus proveedores recurrentes lleguen ya clasificadas. Para conectar con el SIRE real: [19 · SIRE real](19-sire-real.md).
- Tablero del proyecto: [`docs/specs/ESTADO.md`](../specs/ESTADO.md), con lo hecho y la hoja de ruta de R2.
