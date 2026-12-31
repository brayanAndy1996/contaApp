# Spec 075 · Buzón SOL: mostrar las constancias de notificación como texto

Estado: borrador
Nivel de riesgo: B — solo presentación de un contenido ya obtenido; no cambia cuándo ni cómo se entra a SUNAT ni qué se guarda.
Cubre: RF del buzón SOL (046, «leer un mensaje y obtener su contenido») · hallazgo del usuario 2026-12-31

## Objetivo
En SOL real, algunos mensajes (las **constancias de notificación**, p. ej. de una resolución coactiva) no traen texto en
`msjMensaje`: traen un **JSON de datos** que el visor de SUNAT convierte en la constancia con su plantilla. ContApp guarda
ese JSON y lo muestra crudo («El contenido ya se obtuvo.» con `{"sistema":…,"numero":…}`). El contador debe ver la
constancia legible, como en SOL.

## Evidencia (sin datos del contribuyente)
- Detalle de una «Resolución Coactiva» en SOL real: `msjMensaje` = objeto JSON con las claves `sistema`, `id_archivo`,
  `dependencia`, `cod_mensaje`, `numero`, `id_anexo`, `fecha_deposito`, `nombre`, `numruc`. El visor de SOL muestra
  «Constancia de Notificación», el texto de depósito con `numero`, la «Fecha de depósito» y la nota del art. 104°.
- En el listado, `indTexto` toma 2 valores (1 y 3); se sospecha que 3 = contenido por plantilla (no confirmado).

## Alcance
1. Función pura `presentarContenidoBuzon(contenido: string)` en `packages/shared` (la usa el frontend; sin IO):
   - Si el contenido es un JSON objeto con al menos `numero` y `fecha_deposito` (texto): devuelve la constancia como texto:
     «Constancia de Notificación», «La presente constancia acredita el depósito de la {numero} de conformidad con lo
     establecido en el Artículo 10 de la Resolución de Superintendencia N° 014-2008/SUNAT y modificatorias.», «Fecha de
     depósito: {fecha_deposito}» y la nota «La notificación se considerará efectuada y surtirá efectos al día hábil
     siguiente a la fecha de depósito del documento, de conformidad con lo establecido por el inciso b) del artículo 104°
     y el artículo 106° del T.U.O. del Código Tributario.». Los valores se muestran tal como los manda SUNAT (sin
     corregir su codificación, p. ej. «Resoluci?n», igual que en SOL).
   - Si es otro JSON objeto o arreglo (forma desconocida): «Este mensaje llegó con un formato que ContApp aún no muestra.
     Ábrelo en SOL para verlo.» (nunca el JSON crudo).
   - Si no es JSON: el texto tal cual (como hoy).
2. El detalle del mensaje en el frontend usa esa función. Se guarda lo mismo que hoy (el contenido original, sin
   tocar): los mensajes ya obtenidos se ven bien sin volver a entrar a SUNAT ni migrar datos.
3. Los datos internos (`sistema`, `id_archivo`, `dependencia`, `cod_mensaje`, `id_anexo`) no se muestran. `nombre` y
   `numruc` según P-1.

## Fuera de alcance
- Descargar el PDF de la constancia (sigue «No descargable desde ContApp: ábrelo en SOL»).
- Calcular el día en que surte efectos o plazos (eso es la spec 069, vencimientos).
- Otras plantillas de SOL que aún no hayamos visto (se agregan cuando aparezcan, con su forma).

## Criterios de aceptación
- [ ] CA-1: Contenido JSON de constancia → texto con «Constancia de Notificación», el `numero`, la fecha de depósito y la
  nota; sin llaves, comillas ni los datos internos.
- [ ] CA-2: JSON de otra forma → el aviso de formato no soportado; nunca el JSON crudo.
- [ ] CA-3: Texto normal (no JSON) → igual que hoy.
- [ ] CA-4: JSON hostil (valores no texto, claves con `__proto__`, cadenas muy largas, HTML en los valores) → no se
  ejecuta ni se interpreta HTML; los valores largos se recortan (tope por campo) o cae al aviso de formato.
- [ ] CA-5: El mensaje del 2026-12-31 (ya obtenido) se ve como constancia sin volver a abrirlo en SUNAT.
- [ ] Casos reales aplicables: ninguno de la lista (constancia de resolución coactiva, sin datos en el repo: las pruebas usan valores sintéticos).

## Dependencias
- Specs: 046 (obtener contenido), 024 (detalle del buzón).
- Externas: ninguna.

## Preguntas abiertas
- P-1: ¿Mostrar también la razón social y el RUC que trae la constancia (son los del propio cliente)? Propuesta: sí, en
  una línea «Destinatario: {nombre} (RUC {numruc})», como el encabezado de SOL.
- P-2: ¿Basta con mostrarlo así en el detalle, o también quieres un resumen en la bandeja (p. ej. «Constancia · fecha de
  depósito …»)? Propuesta: solo en el detalle (más corto).
