# Spec 075 · Buzón SOL: lectura completa autorizada por cliente y constancias legibles

Estado: borrador
Nivel de riesgo: A — con la autorización, ContApp abre en SUNAT mensajes no leídos y SUNAT los marca como leídos (no se
deshace). Cambia la regla «solo se abre lo ya leído» de 046 para los clientes autorizados.
Cubre: buzón SOL (023, 024, 046) · pedido del usuario 2026-12-31 · RF-126 (se reemplaza su regla para clientes autorizados)

## Objetivo
El buzón solo sirve si trae el contenido de **todos** los mensajes. Hoy ContApp solo abre los ya leídos en SUNAT y
muestra las constancias como JSON crudo. Con esta spec: (1) el administrador del estudio puede **activar el buzón** de un
cliente, como autorización para que ContApp abra y traiga todos sus mensajes, también los no leídos; (2) las constancias
de notificación se ven como texto legible.

## Alcance

### A · Casilla «Activar buzón» (autorización por cliente)
1. Columna nueva en `cliente`: autorización de lectura completa (por omisión **desactivada**), con quién y cuándo se
   activó (migración **0117**). Toda consulta dentro de `withTenant()`.
2. Permiso nuevo `buzon.autorizar_lectura`: por omisión lo tienen **Dueño** y **Administrador** (roles personalizados de
   030 pueden recibirlo). Sin el permiso, la casilla se ve deshabilitada.
3. En la pantalla de Clientes (ficha del cliente) una casilla **«Activar buzón»**. Al marcarla, confirmación obligatoria:
   «ContApp abrirá en SUNAT todos los mensajes de este cliente, también los no leídos. SUNAT los marcará como leídos y eso
   no se deshace. Confirmo que el titular autoriza esta lectura.». Al desmarcarla vuelve la regla de 046. Activar y
   desactivar quedan en la auditoría (quién, cuándo; antes y después).
4. Con la casilla activa, después de cada revisión del buzón el worker trae el contenido de los mensajes que aún no lo
   tienen, **leídos y no leídos**, hasta un tope por revisión (P-3), los más recientes primero; el resto en las
   revisiones siguientes. Cada apertura es un trabajo «Apertura de mensaje SOL» como hoy (con su auditoría).
5. «Abrir en SUNAT» de un no leído funciona en clientes autorizados (sigue pidiendo confirmación y `buzon.marcar_leido`).
   En clientes no autorizados todo sigue como en 046 (409 `no_leido`).
6. El adaptador (`packages/sunat-sol`) solo abre un no leído si el trabajo trae la autorización vigente del cliente,
   leída en el worker al ejecutar (no la que había al encolar). La guarda sigue bloqueando la apertura automática del
   visor: lo que se abre lo pide ContApp, con el permiso de una sola vez de 046.
7. Adjuntos: igual que hoy (nombre y tamaño, «No descargable desde ContApp: ábrelo en SOL»).

### B · Constancias legibles
8. Función pura `presentarContenidoBuzon(contenido)` en `packages/shared`, usada por el detalle del mensaje:
   - JSON objeto con `numero` y `fecha_deposito` (texto) → «Constancia de Notificación», «La presente constancia acredita
     el depósito de la {numero} de conformidad con lo establecido en el Artículo 10 de la Resolución de Superintendencia
     N° 014-2008/SUNAT y modificatorias.», «Fecha de depósito: {fecha_deposito}», «Destinatario: {nombre} (RUC {numruc})»
     (P-1) y la nota del inciso b) del art. 104° y art. 106° del T.U.O. del Código Tributario. Valores tal como los manda
     SUNAT (sin corregir «Resoluci?n», igual que en SOL).
   - Otro JSON → «Este mensaje llegó con un formato que ContApp aún no muestra. Ábrelo en SOL para verlo.» (nunca crudo).
   - No JSON → el texto tal cual.
   Se guarda lo mismo que hoy: lo ya obtenido se ve bien sin volver a SUNAT ni migrar.
9. Guía 14: corregir «haría correr los plazos» (según la propia constancia, la notificación surte efecto al día hábil
   siguiente al depósito) y explicar la casilla.

## Fuera de alcance
- Descargar adjuntos o el PDF de la constancia.
- Calcular plazos (spec 069).
- Cambiar la puerta de producción salvo lo que decida P-2.

## Criterios de aceptación
- [ ] CA-1: Por omisión la casilla está desactivada y todo funciona como en 046 (no leído → 409, el worker no abre nada solo).
- [ ] CA-2: Solo quien tiene `buzon.autorizar_lectura` la cambia; sin el permiso, 403 y casilla deshabilitada. Otro estudio no la ve ni la cambia (RLS).
- [ ] CA-3: Activar exige la confirmación; activar y desactivar quedan en la auditoría con antes y después.
- [ ] CA-4: Con la casilla activa, tras una revisión el worker encola la apertura de los mensajes sin contenido (hasta el tope), y cada uno termina con su contenido; un no leído queda «Leído en SUNAT».
- [ ] CA-5: Si la casilla se desactiva entre encolar y ejecutar, el trabajo no abre el no leído (`no_leido`, sin pedir nada a SUNAT).
- [ ] CA-6: El adaptador nunca abre un no leído sin la autorización del trabajo (prueba con el SOL falso: `marcadosLeido` 0).
- [ ] CA-7: Constancia JSON → texto legible sin llaves ni datos internos; otro JSON → aviso; texto normal → igual.
- [ ] CA-8: JSON hostil (no texto, `__proto__`, HTML, cadenas enormes) → nunca se interpreta HTML; tope por campo o aviso.
- [ ] CA-9: Ningún log ni respuesta incluye la clave SOL ni el contenido de los mensajes.
- [ ] CA-10: Revisión adversarial (nivel A) de la autorización (B-6, CA-5, CA-6).
- [ ] Casos reales aplicables: constancia de resolución coactiva (con valores sintéticos en las pruebas).

## Dependencias
- Specs: 023, 024, 030 (roles), 046 (adaptador real, permiso de una sola vez), 052 (puerta).
- Externas: prueba manual del usuario con un cliente autorizado.

## Preguntas abiertas
- P-1: ¿Mostrar «Destinatario: razón social (RUC)» de la constancia? Propuesta: sí.
- P-2: En producción, ¿la puerta `SOL_PUERTA_BUZON` sigue siendo obligatoria para los clientes autorizados? Con la casilla
  activa, que se marque leído ya está autorizado, así que la puerta protegería solo a los no autorizados. Propuesta: la
  puerta sigue siendo obligatoria para el **listado** de clientes no autorizados; los autorizados funcionan sin ella.
- P-3: Tope de aperturas automáticas por revisión y cliente. Propuesta: 10 (la primera vez, un buzón de 74 mensajes se
  completa en unas 8 revisiones; luego solo llegan los nuevos).
- P-4: ¿También se abren solos los mensajes críticos (coactivas)? Propuesta: sí, todos; el aviso de crítico de 024 sigue saliendo.
