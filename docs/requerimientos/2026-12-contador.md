<!--
Documento del contador (2.ª versión, diciembre de 2026), copiado sin cambios desde la línea siguiente al cierre de este comentario.
REEMPLAZADO el 2026-12-25 por 2026-12-25-contador-compras-igv.md y 2026-12-25-contador-ventas.md. Se conserva porque las specs 053 y 054 citan sus secciones.
Fuente de los requerimientos REQ-* que usan las specs 053 a 071. Léelo por sección, no completo.
Ojo al usarlo:
- §0 y §1.2 dicen que falta la grilla; §1.6 y §1.7, que la exclusión y los correlativos son nuevos. Ya existen: ver la columna «Ya existe» de docs/specs/HOJA-DE-RUTA.md.
- §2.5 no menciona que la tasa especial sube a 15 % en 2027: ver la spec 053.
- El Apéndice A y §1.8.7 se contradicen sobre cómo llegar a «Presentado»: decisión D-5 de la hoja de ruta.
-->

# Requerimientos ContApp — SIRE, IGV y Prorrata

**Para:** equipo de desarrollo de ContApp
**Alcance de esta entrega:** flujo completo del SIRE (Compras RCE y Ventas RVIE), determinación mensual del IGV y cálculo de la prorrata del crédito fiscal (con el detalle de las ventas inafectas).
**Fecha:** diciembre 2026

> Nota legal: los importes, tasas y listas de esta especificación describen el comportamiento del software. Las reglas tributarias exactas (qué operación entra o no en la prorrata, tasas, plazos) las fija y confirma el contador antes de programar. Donde dice **(confirmar)** hay que validar la norma vigente.

---

## Cómo usar este documento (para el asistente de código)

- Cada requerimiento clave tiene un **ID** (p. ej. `REQ-SIRE-CONCILIA`). Úsalo en commits, ramas y pruebas.
- Los **criterios de aceptación** van en formato **Dado / Cuando / Entonces**: conviértelos en pruebas automatizadas, no solo en código.
- Lo marcado **(confirmar)** es una regla tributaria o un endpoint que define el contador o SUNAT. **No inventes valores** (tasas, umbrales, decimales, nombres de servicio): déjalo como parámetro configurable y deja escrito el supuesto que usaste.
- **Audita todo** cambio de datos tributarios con su valor anterior y el nuevo (ver Apéndice B, entidad `Auditoria`).
- Toda llamada a SUNAT debe ser **idempotente y reintentable**: guarda el ticket/identificador y nunca dupliques un envío.
- El **estado del periodo manda**: ver la máquina de estados (Apéndice A). Ninguna acción salta estados, y cada transición se audita.
- Los cálculos son **deterministas y trazables**: desde cualquier total se debe poder llegar a los comprobantes que lo forman.
- **El app nunca frena al contador; solo informa.** Avisa de pendientes, riesgos e inconsistencias, pero **el contador puede continuar, modificar o sobrescribir** cualquier cosa bajo su criterio. La decisión final siempre es suya.
- **Honestidad con los estados, no bloqueo:** ante la duda, el app marca lo pendiente o no verificado como tal (no lo da por "definitivo" ni por "completo"), pero **no impide la acción**. Todo lo que el contador cambie o fuerce queda en auditoría.

### Factibilidad y cero errores (regla que manda sobre todo lo demás)

- **Cada mejora debe poder programarse de forma confiable.** Si la forma "ideal" (por ejemplo, leer un dato de un archivo que no siempre está) no se puede garantizar, usar el **método estándar y seguro** que sí funciona.
- **El objetivo número uno es cero errores.** Vale más un paso manual confirmado por el contador que un dato automático equivocado. El app no debe dejar mal al contador nunca.
- **No adivinar:** si falta un dato confiable, se **pide o se confirma**, no se inventa.
- Donde la versión automática tenga riesgo, el requerimiento trae un **Plan seguro (fallback)**: qué hace el app cuando no se puede hacer lo ideal.

---

## 0. Estado actual (lo que ya existe, para no rehacerlo)

- **Clientes:** lista con estado de credencial (No configurada / Configurada / Verificada / Inválida), importar, asignación a usuarios (colaborador/responsable), datos fiscales (régimen, zona Amazonía, ventas exoneradas, ventas mixtas, moneda).
- **Credenciales por cliente:** SOL (usuario/clave) y SIRE (client id / client secret), con botón Verificar.
- **Compras / Ventas:** pantalla con Periodo (AAAAMM), Importar propuesta, Exportar a Excel, Descargar y **alta manual de comprobantes faltantes** (compra, venta, nota, boleta). **Falta** la grilla de trabajo (clasificación, lupa, exclusión, envío, ajustes).
- **Prorrata e IGV estimado:** tabla de 12 meses (gravadas, exportaciones, no gravadas), coeficiente, IGV estimado, prorrata usada, gráfico, "Obtener declaraciones".
- **Motor de reglas:** R-ISC, R-ICB, R-MIX, R-RED, R-NEW, R-GP, R-STD, R-HIS, catálogo compartido y lista de gastos no deducibles.
- **Transversal:** Usuarios, Roles, Auditoría, Buzón SOL, Trabajos, Notificaciones.

Este documento parte de ese estado: cada punto dice si es **nuevo** o una **extensión** de lo que ya hay.

---

## 1. Flujo SIRE — Compras (RCE) y Ventas (RVIE)

El objetivo es que, para un periodo, el contador pueda: traer la propuesta, revisarla y corregirla, clasificarla, excluir lo que no va, detectar faltantes, enviarla a SUNAT, confirmar que se cargó completa y, si el periodo ya se presentó, hacer el ajuste posterior.

### 1.1 Traer la propuesta (extensión de "Importar propuesta")
- Entrada: periodo (AAAAMM) y cliente con credencial SIRE verificada.
- El sistema llama a la API SIRE y descarga la propuesta de **Compras (RCE)** o **Ventas (RVIE)** según la pantalla.
- Debe guardar, además de las filas, una **"foto" del origen**: total de comprobantes y totales por tipo (base, IGV, no gravado, total), para la verificación de carga completa (ver 1.8).
- Estados del periodo: `Sin traer → Propuesta traída → En revisión → Preliminar → Enviado → Cargado completo / Carga incompleta / Rechazado → Presentado` (detalle, y el estado `Enviado · pendiente de confirmar`, en el Apéndice A).
- Si la credencial SOL cambió, avisar que hay que verificar de nuevo la credencial SIRE (ya existe el aviso en la ficha del cliente).

### 1.2 Grilla de trabajo (NUEVO — es lo que falta)
Mostrar la propuesta en una tabla editable. Columnas mínimas:
- Correlativo, correlativo lógico (CUO/orden), fecha de emisión, tipo de cambio, fecha de vencimiento.
- Tipo de comprobante, serie, número.
- RUC/razón social del proveedor o cliente.
- **Bases e IGV por destino: BI1/IGV1 (gravado con derecho a crédito = DG), BI2/IGV2 (gravado y no gravado = DGNG), BI3/IGV3 (no gravado = DNG).**
- No gravado, ISC, ICBPER (bolsas), otros tributos.
- Percepción, retención.
- Total, total en moneda nacional.
- Forma de pago / condición (contado, crédito).
- Datos de detracción: tipo de operación, porcentaje, monto, fecha y número de depósito (ver 1.5).
- Clasificación, glosa/descripción, origen (SUNAT / manual / corregido).
- Columna de estado por fila: OK, con observación, excluida, agregada a mano.
- Filtros por columna, orden, y "mostrar X registros".
- Totales al pie por columna.

Notas de la grilla:
- **Notas de crédito/débito (NC/ND):** llevan su **documento de referencia** y afectan los totales del periodo con el signo correcto (la NC resta, la ND suma).
- **Tipo de cambio:** en comprobantes en dólares se toma el publicado por SUNAT/SBS para la fecha **(confirmar)**; el contador puede ajustarlo con la lupa.

### 1.3 Clasificación DG / DGNG / DNG (extensión del motor)
- Cambiar el destino de una compra entre **DG, DGNG y DNG** en un clic (o selector por fila), y en lote para varias filas.
- Al traer la propuesta, el motor **R-HIS** propone el destino según lo aprendido por proveedor (ya existe "Reglas aprendidas"). El contador confirma o corrige; la corrección alimenta el aprendizaje.
- **R-MIX** marca los comprobantes que traen parte gravada y parte no gravada, para que no se claven todos en DG.
- **R-ISC / R-ICB** reubican montos de ISC e ICBPER que el XML trae pero el SIRE puso en otra columna.
- Mostrar por qué se sugirió cada clasificación (regla + historial), para que sea auditable.

### 1.4 La lupa y la obtención del XML (NUEVO — factible por API)
- En cada fila, un ícono de lupa que abre el detalle del comprobante y su **XML** (y CDR) sin salir de la grilla.

**Cómo obtiene el XML el app (REQ-XML).**
- Partiendo de la lista del **RCE/SIRE** (que ya trae RUC del emisor, tipo, serie y número de cada comprobante), el app descarga el XML **comprobante por comprobante** desde el servicio de consulta de CPE de SUNAT. **(confirmar con la documentación oficial de SUNAT)** el endpoint y los parámetros; según referencias de terceros es `consultacpe` de `api-cpe.sunat.gob.pe` con RUC + tipo + serie + correlativo, donde el sufijo de la URL define el archivo (`/01` = PDF, `/02` = XML, `/03` = CDR), usando la **Clave SOL**.
- Esto trae el XML de **todos los tipos de comprobante**, incluidas las series "F" (emitidas por el sistema del proveedor), no solo las "E" (emitidas vía SUNAT). Así cubre a casi todas las compras.
- La descarga corre **en segundo plano** (módulo Trabajos), en **bucle** sobre la lista del periodo, con **reintentos con backoff** (SUNAT a veces responde "reintentar en 5 minutos"). Los XML se **guardan**; la lupa luego solo abre el guardado (instantáneo), sin depender de que SUNAT esté arriba en ese momento.
- **Fuente de respaldo (importación):** permitir **importar/adjuntar** el XML que el proveedor envía por correo, subirlo a mano o tomarlo del OSE/PSE del cliente. Es la red de seguridad cuando SUNAT está caído o un comprobante no se puede traer por API.

- La lupa permite corregir los campos que salieron mal del SIRE (base mal destinada, IGV, fecha, tipo de cambio) y guardar la corrección como ajuste de la fila, dejando traza del valor anterior y el nuevo.
- **Plan seguro (fallback):** si aun así no hay XML para un comprobante, la lupa muestra los **datos del registro (SIRE)**, que siempre están. Nunca falla por falta del XML; solo muestra menos detalle.

### 1.5 Detracciones y bancarización (NUEVO, en la grilla)
- Leer del **XML** (obtenido como se describe en 1.4 / REQ-XML) los datos de la detracción (tipo de operación, porcentaje, monto, cuenta del Banco de la Nación) y mostrarlos en la fila, en lugar de digitarlos a mano.
- **Plan seguro (fallback):** solo si no hay XML para ese comprobante, tomar los datos que traiga el registro y dejar que el contador **complete y confirme** la fecha y el número de depósito. No inventar nunca el porcentaje ni el monto: si no hay dato confiable, se pide, no se adivina.
- Permitir registrar/adjuntar la **constancia de depósito** (número y fecha) y vincularla al comprobante.
- **Bancarización (todo opcional, nada obligatorio):** poder **adjuntar la foto o PDF** del sustento de bancarización a un comprobante, para que quede guardado como sustento por si el contador lo necesita. **No es obligatorio** y nada se bloquea ni se envía distinto por no tenerlo.
  - Opcional también: marcar el medio de pago (efectivo, transferencia, cheque). Si está marcado, el app puede mostrar un **aviso informativo** de comprobantes grandes (≥ umbral, **confirmar** S/ 2,000 o US$ 500) sin medio de pago bancario, solo como recordatorio. El aviso nunca obliga ni frena el envío.

### 1.6 Exclusión (NUEVO)
- Excluir una compra que no corresponde al giro o que es gasto personal, **con motivo obligatorio** y posibilidad de deshacer.
- El motor **R-GP** (gastos personales por descripción) y la lista de gastos no deducibles proponen candidatos a excluir; el contador decide.
- Las filas excluidas no entran en el registro enviado ni en el IGV, pero quedan guardadas y visibles (no se borran), con quién las excluyó y por qué.

### 1.7 Correlativos faltantes (lo nuevo es la detección; el alta ya existe)
- **Ya existe en la app:** agregar a mano un comprobante que falta — una compra, una venta, una nota o una boleta (en ventas).
- **Lo nuevo (REQ-CORREL):** **detectar automáticamente** los huecos en la numeración consecutiva por serie, mostrar los números que faltan y enlazar cada faltante con el alta que ya existe para incluirlo en un clic.
- Avisar antes de enviar si quedan correlativos sin resolver.

### 1.8 Envío a SUNAT y verificación de que se cargó correctamente (REQ-SIRE-ENVIO / REQ-SIRE-CONCILIA) — NUEVO, prioritario

Objetivo: que el contador nunca quede con la duda de "¿se envió bien y completo?". El app lo confirma solo, comprobante por comprobante.

**1.8.1 Antes de enviar (recomendado, no obligatorio).**
- Se recomienda tener la propuesta clasificada, los correlativos resueltos (1.7) y las validaciones previas (1.10) en verde. Si algo queda pendiente, el app **avisa**, pero el contador decide si envía igual (queda en auditoría).
- Guardar una **"foto del envío" (snapshot) inmutable** del periodo y registro (RCE o RVIE):
  - cantidad de comprobantes,
  - totales (base por destino DG/DGNG/DNG, IGV por destino, no gravado, total),
  - la **lista de claves** de cada comprobante: `tipo + serie + número + RUC contraparte + fecha + total`.
- Esta foto es la **verdad** contra la que luego se concilia. No se modifica después de enviar.

**1.8.2 Preliminar (reversible).**
- `Registrar preliminar`: sube el registro a SUNAT en estado preliminar y guarda el identificador que SUNAT devuelve.
- `Eliminar preliminar`: lo borra en SUNAT y devuelve el periodo a `En revisión`.
- Dejar claro en la UI que el preliminar se puede deshacer.

**1.8.3 Generar / Enviar (acción irreversible).**
- Pedir confirmación explícita: "vas a generar el registro del periodo AAAAMM ante SUNAT".
- SUNAT devuelve un **ticket**. Guardarlo con fecha/hora, usuario que envió y la foto asociada.
- **Idempotencia:** si ya hay un ticket vigente para ese periodo/registro, no crear otro; mostrar el existente.

**1.8.4 Seguimiento del ticket (REQ-SIRE-TICKET).**
- Consultar el estado del ticket en segundo plano usando el módulo **Trabajos** que ya existe; no bloquear la pantalla.
- Estados del ticket **(confirmar nombres con la API SIRE):** `En proceso` → `Terminado OK` / `Terminado con error` / `Rechazado`.
- Si la consulta falla (red o SUNAT caído): reintentar con espera creciente (backoff) y dejar el periodo en `Enviado · pendiente de confirmar`. **Nunca** asumir que salió bien.

**1.8.5 Verificar que se cargó correctamente (REQ-SIRE-CONCILIA) — el corazón de todo.**
Cuando el ticket termina:
1. Descargar de SUNAT lo que quedó **efectivamente registrado** del periodo y, si existe, el **archivo de errores/observaciones**. **(confirmar)** los servicios exactos de la API.
2. **Conciliar** contra la foto del envío (1.8.1) en tres niveles:
   - **Cantidad:** nº de comprobantes cargados vs enviados.
   - **Totales:** base / IGV / no gravado / total, cargados vs enviados (tolerancia 0, salvo el redondeo definido).
   - **Comprobante por comprobante** por clave: marcar cada uno como `cargado`, `faltante` (se envió y no está), `sobrante` (está y no se envió) o `distinto` (está, pero con montos diferentes).
3. **Resultado del periodo:**
   - `Cargado completo`: cantidad y totales cuadran y no hay faltantes, sobrantes ni distintos.
   - `Carga incompleta`: hay faltantes o distintos; mostrar la **lista exacta** con el motivo si SUNAT lo da.
   - `Rechazado`: SUNAT rechazó el envío; mostrar el motivo.
4. Guardar el **reporte de conciliación** (quién envió, ticket, foto, resultado y diferencias) en el historial y la auditoría.

**Factibilidad de la conciliación (importante).** El nivel de detalle depende de lo que exponga la API SIRE; el app se adapta sin fallar:
- Si la API devuelve el registro cargado completo → conciliar **comprobante por comprobante** (lo ideal).
- Si solo devuelve cantidad y totales → conciliar por **cantidad y totales**, y marcar el detalle como "no verificable al 100 %".
- Si solo devuelve el estado del ticket → como respaldo, **volver a descargar el registro del periodo** desde el SIRE (eso sí se puede bajar) y conciliar contra la foto.
- **Regla de oro:** el periodo nunca se marca `Cargado completo` sin evidencia descargada de SUNAT. Si no hay con qué comparar, queda `Enviado · pendiente de confirmar`, jamás "completo".

**1.8.6 Corregir una carga incompleta.**
- `Eliminar preliminar y reenviar todo` (camino seguro, por defecto).
- `Enviar solo los faltantes`, si SUNAT lo permite para ese caso **(confirmar)**.
- Los comprobantes marcados `distinto` se abren con la lupa (1.4) para ver qué cambió.

**1.8.7 Avisos (no bloqueos).**
- Si el contador va a marcar el periodo como `Presentado` sin que el resultado sea `Cargado completo`, **avisar claramente** el riesgo, pero dejar que continúe si lo decide (queda en auditoría).
- Si el IGV se calcula sobre un periodo que no está `Cargado completo`, marcarlo como "basado en datos no verificados" y avisar, pero no impedirlo.

**Criterios de aceptación (REQ-SIRE-CONCILIA):**
- **Dado** un periodo enviado con 36 comprobantes y SUNAT reporta 35 cargados, **Cuando** termina el ticket, **Entonces** el periodo queda `Carga incompleta` y se lista el comprobante faltante por su clave.
- **Dado** un periodo donde cantidad y totales cuadran exactamente, **Cuando** se concilia, **Entonces** queda `Cargado completo` y se habilita marcar `Presentado`.
- **Dado** un ticket cuya consulta a SUNAT falla, **Cuando** se reintenta, **Entonces** el periodo queda `Enviado · pendiente de confirmar` y nunca `Cargado completo` por defecto.
- **Dado** un comprobante con el mismo número pero distinto monto entre lo enviado y lo cargado, **Cuando** se concilia, **Entonces** se marca `distinto` y se puede abrir con la lupa.
- **Dado** un envío ya realizado con ticket vigente, **Cuando** el usuario vuelve a pulsar Enviar, **Entonces** no se crea un segundo ticket y se muestra el existente.

### 1.9 Ajustes posteriores — detección automática por periodo (REQ-SIRE-AJUSTE)
- Al **elegir el periodo/mes**, el app mira su estado. Si ese periodo **ya fue presentado**, entra automáticamente en **modo ajuste posterior**: todo lo que el contador haga ahí se registra como la corrección de un periodo ya presentado, no como un envío nuevo.
- Mostrar un aviso claro y fijo en la pantalla: "Este periodo (AAAAMM) ya se presentó. Lo que cambies se registra como **ajuste posterior**."
- El ajuste posterior es un sub-flujo con su **propia foto del envío** (1.8.1) y su **propia conciliación** (1.8.5); no borra lo ya presentado, lo corrige.
- Registrar el tipo de ajuste y el periodo original, y validar los campos que SUNAT exige para ese tipo de envío antes de generar **(confirmar)**.

**Criterios de aceptación (REQ-SIRE-AJUSTE):**
- **Dado** un periodo en estado `Presentado`, **Cuando** el contador lo abre, **Entonces** el app muestra el aviso de ajuste posterior y marca el trabajo como ajuste, no como envío nuevo.
- **Dado** un periodo que nunca se presentó, **Cuando** el contador lo abre, **Entonces** el flujo es el normal, sin aviso de ajuste.

### 1.10 Validaciones previas al envío (NUEVO)
Antes de enviar, revisar y avisar:
- Codificación y caracteres raros (ñ, tildes, el carácter `|` dentro de una razón social).
- Montos con 2 decimales y cantidad de columnas correcta.
- Fechas dentro del periodo.
- Comprobantes duplicados (misma clave RUC+tipo+serie+número).
- Notas de crédito/débito sin documento de referencia.
- Si el archivo es muy grande, partirlo y conciliar cada parte.

---

## 2. Determinación mensual del IGV (NUEVO)

Objetivo: cerrar el círculo del mes respondiendo "¿cuánto se paga?", reusando los datos ya clasificados del SIRE y la prorrata.

### 2.1 Entradas
- **Débito fiscal:** IGV de las ventas gravadas del periodo (del RVIE del mes, ya clasificado).
- **Crédito fiscal:** IGV de las compras con derecho a crédito del periodo:
  - DG: IGV usa al 100%.
  - DGNG: IGV sujeto al **coeficiente de prorrata** del mes (ver sección 3).
  - DNG: IGV **no** da crédito (va al costo/gasto).
- **Ajustes al crédito:** restar el IGV de las compras excluidas (1.6). La bancarización **no es obligatoria** en el app: no se quita crédito solo porque falte el sustento. Si corresponde quitarlo, lo decide el contador; el app solo lo informa.
- **Saldo a favor** del periodo anterior (arrastre).
- Retenciones y percepciones del periodo que se aplican contra el IGV.
- **Fuera del IGV:** las operaciones de **IVAP** (arroz pilado, 4%) **no** entran en este cálculo; van en su propia liquidación (ver 2.5).

### 2.2 Cálculo
```
Débito fiscal            = IGV ventas gravadas
Crédito fiscal           = IGV(DG) + IGV(DGNG) × coeficiente_prorrata
IGV resultante           = Débito fiscal − Crédito fiscal
IGV a pagar / saldo      = IGV resultante − saldo a favor anterior − retenciones − percepciones
```
- Si el resultado es negativo, se guarda como **saldo a favor** y se arrastra al mes siguiente (automático).
- Guardar la **prorrata usada** en la declaración de ese mes (la pantalla ya lo contempla).

### 2.3 Salidas
- Pantalla con el detalle: débito, crédito por destino, prorrata aplicada, ajustes, saldo anterior, retenciones/percepciones, resultado.
- **Casillas listas para el Formulario 621** (confirmar el mapeo de casillas con el contador).
- **Trazabilidad:** desde cada total, poder ver de qué comprobantes sale.
- Aviso si el SIRE del periodo todavía no está presentado.
- (Fase siguiente) Pago a cuenta de Renta según régimen (RG, RMT, RER). No es parte de esta entrega, pero dejar el espacio.

### 2.4 Controles para que el IGV NO tenga errores (requisito prioritario)
La confiabilidad no sale de "calcular bien una vez", sino de avisos y cuadres que alertan con claridad de lo que no cuadra. El app nunca frena: informa, marca el estado y deja que el contador decida.

- **Una sola fuente de verdad:** el IGV se calcula únicamente desde los datos del SIRE ya clasificados y **verificados como carga completa** (1.8). Nada se redigita. Si la carga no está verificada, el IGV queda marcado "no confiable".
- **Avisar de pendientes (sin bloquear):** si hay comprobantes sin clasificar, prorrata pendiente, inafectas sin decidir (3.3) o correlativos faltantes (1.7), avisar y marcar el resultado como "con pendientes". El contador puede continuar bajo su criterio; queda en auditoría.
- **Redondeo único y definido:** una sola regla (2 decimales) aplicada igual en todo el sistema. **(confirmar)** si se redondea por comprobante o al final, igual que SUNAT. Es la fuente de error más común.
- **Validación de la tasa (el app ya avisa si el IGV no cuadra):** por cada comprobante, verificar que su IGV corresponda a una **tasa válida vigente** (ver 2.5) — 18%, 10.5%, 10% (histórico 2025) o 0% exonerado/inafecto — o que sea **IVAP 4%** (tributo aparte, por su código). Avisar **solo cuando de verdad no cuadra**; **nunca** marcar como error una tasa especial legítima (una factura de restaurante al 10.5% o de arroz al 4% está bien). El objetivo es evitar **falsas alarmas** que dejen mal al contador.
- **Cuadres automáticos (si uno falla, avisa; el contador decide si continúa):**
  - Total del registro = suma de las filas.
  - Débito fiscal = suma del IGV de las ventas gravadas.
  - Crédito fiscal = IGV(DG) + IGV(DGNG) × coeficiente.
  - Saldo a favor arrastrado = saldo del mes anterior.
- **Casos borde explícitos:** notas de crédito/débito con el signo correcto; tipo de cambio por la fecha correcta en comprobantes en dólares; DNG no suma crédito; detracción no depositada posterga el crédito **(confirmar)**; una compra que **el contador** marque como no bancarizada puede perder el crédito (lo decide el contador, el app no lo quita solo).
- **Validación cruzada contra SUNAT:** comparar el IGV calculado por el app contra la propuesta/declaración de SUNAT (si hay servicio) y marcar diferencias antes de cerrar.
- **Estado borrador → confirmado:** el app muestra el resultado con los avisos pendientes; el contador revisa y confirma; recién ahí es definitivo.
- **Reconciliación histórica:** antes de confiar, correr el cálculo sobre meses ya presentados y comparar con lo realmente declarado.
- **Trazabilidad total:** cada total abre la lista de comprobantes que lo forman.
- **Guardar la "receta" del cálculo:** coeficiente usado, reglas activas, versión y comprobantes, para poder reproducir el mismo resultado.

### 2.5 Tasas de IGV y el IVAP (tabla parametrizable) — (confirmar con el contador / norma vigente)
No existe una sola tasa. El app **no debe asumir 18%**: toma la **tasa y el monto que trae cada comprobante** (el XML/SIRE ya los dan) y usa una **tabla de tasas con vigencias**.

**Tasas de IGV (total al cliente):**
- **18%** — general (IGV + IPM).
- **10.5%** — reducida para **MYPE de restaurantes, hoteles y alojamientos turísticos** (vigente 2026; era 10% en 2025). Tiene **condiciones** (ser MYPE del rubro, ≥70% de ingresos de esa actividad) y una **vigencia que puede cambiar**.
- **10%** — la misma reducida pero de 2025 (para comprobantes de ese periodo).
- **0%** — exonerado / inafecto (Amazonía, etc.).

**IVAP (Impuesto a la Venta de Arroz Pilado) — tributo APARTE, no es IGV:**
- Tasa **4%** sobre la **primera venta** e **importación** de arroz pilado. Esas operaciones **no llevan IGV/ISC/IPM**.
- El app lo **detecta por su código en el XML** (tributo **1016**, afectación **17 "Gravado – IVAP"**), **no por la tasa**, y lo trata en **columna/bucket propio**, **fuera** del débito/crédito del IGV.
- Tiene su **propia liquidación** (IVAP de ventas − crédito de IVAP por importación) y sus **casillas en el 621** (p. ej. 182 "Otros créditos IVAP").
- El **IGV de compras no acredita contra el IVAP**. Si el cliente es **mixto** (IGV + IVAP), sus operaciones de IVAP entran al juego de la **prorrata** del IGV de compras comunes (enlaza con 3.2) **(confirmar)**.

**Regla de software:** las tasas van en una **tabla con fecha de vigencia y condiciones** (no "quemadas" en el código), el app **lee siempre la tasa/monto del comprobante**, y el **IVAP** va como tributo separado. Así el cálculo (2.1–2.2) y la validación de tasa (2.4) funcionan sin falsas alarmas cuando aparece una tasa especial.

---

## 3. Prorrata del crédito fiscal (incluye el detalle de las inafectas)

Ya existe el módulo. Aquí van las reglas finas y el punto de las ventas inafectas.

### 3.1 Coeficiente (base del cálculo)
Se calcula con los **últimos 12 meses** (incluido el mes que se liquida):
```
coeficiente = (operaciones gravadas + exportaciones, 12 meses)
              ────────────────────────────────────────────────────  × 100
              (operaciones gravadas + exportaciones + operaciones no gravadas, 12 meses)
```
- Se redondea según la norma **(confirmar decimales)**.
- Solo se aplica a las compras **DGNG** (destino común). DG va al 100% y DNG no da crédito.
- Si falta algún mes de los 12, el módulo ya permite ingresarlo a mano (con 0 si no hubo operaciones). Mantener eso.

### 3.2 El punto clave: qué cuenta como "operaciones no gravadas" (las inafectas)
No todas las ventas sin IGV entran en el denominador de la prorrata. Este es el error que hay que evitar.

- **Entran como "no gravadas"** (suman al denominador): las operaciones exoneradas y las inafectas que la norma sí considera operación no gravada **(confirmar la lista con el contador según el Reglamento del IGV)**.
- **NO entran** (se excluyen del cálculo, ni numerador ni denominador): ciertas operaciones inafectas que la norma deja fuera, por ejemplo **(confirmar)** la transferencia de bienes del activo fijo, operaciones que no son del giro habitual, y otras que el reglamento liste expresamente.
- Las **exportaciones** van en el numerador (como gravadas con derecho), no como no gravadas.

### 3.3 Requisito de software para esto (el contador decide, el app avisa)
La decisión de si una venta inafecta entra o no a la prorrata **la toma el contador**, no el sistema. El app solo la detecta y se la pone delante; nada entra al cálculo en silencio.

- **Detección y aviso:** al calcular el coeficiente de un mes, el app identifica las ventas **inafectas** (por tipo de comprobante / tipo de operación) y las muestra en una lista aparte, con un aviso del tipo "Hay N operaciones inafectas: decide cuáles entran a la prorrata".
- **El contador elige por operación, o en lote:** cada una tiene un interruptor **"Incluir en prorrata" / "No incluir"**. (Las ventas gravadas y las exportaciones no necesitan decisión: van siempre al numerador. Las no gravadas comunes van siempre al denominador. La decisión manual es solo para las inafectas.)
- **Vista previa del impacto:** mostrar cómo queda el coeficiente **con y sin** esas operaciones, para que el contador decida informado.
- **Memoria de la decisión:** el app recuerda qué eligió el contador para ese tipo de operación (igual que R-HIS con los proveedores) y el mes siguiente ya viene propuesto, pero siempre visible y cambiable. Nunca lo aplica como definitivo sin que esté a la vista.
- **Coeficiente pendiente (aviso, no bloqueo):** mientras haya inafectas **sin decidir**, el app lo marca como "pendiente" y lo avisa, pero no frena: el contador puede continuar o ajustar a su criterio.
- **En la tabla de 12 meses**, separar visualmente: **gravadas**, **exportaciones**, **no gravadas que cuentan**. Las inafectas marcadas como "no incluir" se muestran aparte (informativas) y no se suman al coeficiente.
- Mostrar el coeficiente con su fórmula desplegada (qué sumó en cada parte), para que sea auditable.
- **Auditoría:** guardar la elección (incluir / no incluir) por operación, con quién y cuándo.

> Nota: si más adelante se quiere acelerar, se puede tener una **sugerencia por defecto** por tipo de comprobante, pero como propuesta visible que el contador confirma, nunca como decisión automática.

### 3.4 Enlace con el IGV (sección 2)
- El coeficiente del mes se aplica automáticamente al IGV de las compras DGNG en la determinación del IGV.
- Guardar la prorrata efectivamente usada en la declaración de cada mes (ya existe el campo).

---

## 4. Motor de reglas (extensiones sobre lo existente)

- **R-MIX** debe alimentar la clasificación DGNG y marcar los comprobantes mixtos para la prorrata.
- Nueva regla sugerida **R-INAF**: **detectar** las ventas inafectas y avisarle al contador para que él decida si entran a la prorrata (sección 3.3). No clasifica sola; solo detecta, propone lo recordado y deja la decisión al contador.
- **R-GP** y lista de gastos no deducibles: conectar con la exclusión (1.6) como candidatos.
- Mantener el aporte al catálogo compartido sin exponer montos ni datos de clientes (ya está bien resuelto).

---

## 5. No funcionales y soporte del flujo

### 5.1 Seguridad, permisos y auditoría
- **Permisos por rol y por acción:** ver, editar, clasificar, excluir, enviar a SUNAT, eliminar preliminar, hacer ajustes.
- **Auditoría con valor anterior y nuevo** en: clasificación, exclusión, tratamiento de prorrata, correcciones con la lupa, envíos y decisiones del IGV. (Hoy se registra la acción; agregar el antes/después.)
- Credenciales SOL/SIRE **cifradas**; toda acción irreversible contra SUNAT pide confirmación.

### 5.2 Multiempresa por paquete
- Mostrar uso de RUC ("X de 5"), avisar al acercarse al límite y subir de plan. Definir qué pasa al bajar de plan (RUC excedentes en solo lectura) y el límite de cambios de un RUC por otro.

### 5.3 Edición concurrente (REQ-CONCURR)
- Si dos usuarios abren el mismo cliente/periodo, **avisar** quién lo está trabajando y evitar que se pisen (bloqueo suave o aviso de cambios recientes). Nunca perder datos sin avisar.

### 5.4 Notificaciones y vencimientos (REQ-NOTIF)
- Usar el módulo **Notificaciones** (ya existe) para avisar los eventos clave: **ticket terminado**, **carga incompleta o rechazada**, **buzón con mensajes nuevos** y **vencimiento del SIRE próximo**.
- **Calendario/listado de vencimientos** del SIRE por cliente y periodo, con aviso anticipado según el cronograma SUNAT **(confirmar)**.

### 5.5 Buzón SOL (REQ-BUZON)
- Revisar el buzón SUNAT del cliente (ya existen "Revisar buzón ahora" y "con mensajes nuevos"): listar mensajes, marcar leídos, notificar los nuevos y vincularlos al cliente.

### 5.6 Trabajos — procesos en segundo plano (REQ-TRABAJOS)
- Las tareas largas (seguir el ticket, descargar XMLs, revisar buzón, conciliar) corren en el módulo **Trabajos**: con estado, **reintentos con backoff**, avance visible y **reanudación** si se corta. No bloquean la pantalla.

### 5.7 Periodos sin movimiento (REQ-SINMOV)
- Permitir generar/enviar un periodo **sin operaciones** (el SIRE lo admite, **confirmar**), marcándolo como "sin movimiento".

---

## 6. Qué agregar (detracciones y demás)

Funciones nuevas para la app, además del flujo del SIRE (sección 1).

- **Obtención del XML por API (REQ-XML):** bajar el XML (y PDF/CDR) de cada comprobante del periodo desde el servicio de consulta de CPE de SUNAT (ver 1.4), en segundo plano, en bucle y con reintentos, guardándolos; más **importación** por correo/subida/OSE como respaldo. Cubre series "E" y "F". **(confirmar el endpoint con la documentación oficial de SUNAT.)**
- **Detracciones (REQ-DET):** leer del XML (ver 1.4 / REQ-XML) el tipo de operación, porcentaje, monto y cuenta del Banco de la Nación; **controlar la fecha de depósito**, porque de ahí depende cuándo se usa el crédito fiscal **(confirmar)**; y **vincular la constancia** de depósito al comprobante, no como registro aparte.
- **Validación de CPE con SUNAT (REQ-CPE):** validar en lote el estado de cada comprobante (válido / anulado / no existe) **antes de enviar**, para no mandar anulados.
- **Adjuntar sustentos (REQ-SUST):** pegar PDF o foto (constancia de bancarización, de detracción, etc.) a cada operación.
- **Retención y percepción (REQ-RETPER):** columnas en la grilla y módulo **vinculado al comprobante**, no como registros sueltos.
- **No Domiciliados — 080500 (REQ-NODOM):** manejar ese registro.
- **Reordenar CUO / correlativo lógico (REQ-CUO).**
- **Resumen de "No incluidos" (REQ-NOINC):** vista de lo excluido / no incluido, enlazada con la exclusión (1.6).

## 7. Orden sugerido de construcción

1. Grilla de trabajo de Compras/Ventas con clasificación DG/DGNG/DNG y la lupa (1.2–1.4).
2. Exclusión y correlativos faltantes (1.6–1.7).
3. Envío + seguimiento de ticket + verificación de carga completa (1.8).
4. Obtención del XML por API (REQ-XML, 1.4), detracción desde XML, bancarización (1.5), validación de CPE y adjuntar sustentos (sección 6).
5. Prorrata con el tratamiento de inafectas (sección 3).
6. Determinación mensual del IGV con todos los controles antierror (sección 2, en especial 2.4).
7. Ajustes posteriores y validaciones previas (1.9–1.10).

---

## Apéndice A — Máquina de estados del periodo

```
Sin traer
  → Propuesta traída
    → En revisión
      → Preliminar
        → Enviado (ticket en proceso)
          → Enviado · pendiente de confirmar   (si la consulta a SUNAT falla)
          → Cargado completo
          → Carga incompleta
          → Rechazado
```
Transiciones permitidas:
- `Preliminar → En revisión` (eliminar preliminar).
- `Carga incompleta` / `Rechazado` → corregir → `Preliminar` o `Enviado` (reenvío).
- `Cargado completo → Presentado` (único camino a Presentado).
- `Presentado` + nuevo cambio → `Ajuste posterior` (1.9): sub-flujo con su propia foto (1.8.1) y su propia conciliación (1.8.5).

Reglas: ninguna acción salta estados; cada transición se guarda en auditoría con usuario, fecha/hora y motivo cuando aplique.

---

## Apéndice B — Modelo de datos (entidades y campos clave)

Orientativo; el programador ajusta nombres y tipos.

- **Estudio**: id, nombre, plan, límite de RUC, límite de usuarios.
- **Usuario**: id, estudio, nombre, correo, estado.
- **Rol / Permiso**: id, nombre, permisos por acción (ver, editar, clasificar, excluir, registrar/eliminar preliminar, enviar, ajustar) y por módulo.
- **Cliente**: id, estudio, RUC, razón social, régimen, zona, ventas_exoneradas, ventas_mixtas, moneda, responsable.
- **CredencialSOL**: cliente, usuario_sol, clave (cifrada), estado (no configurada/configurada/verificada/inválida).
- **CredencialSIRE**: cliente, client_id, client_secret (cifrado), estado.
- **PeriodoRegistro**: cliente, periodo (AAAAMM), tipo (RCE/RVIE), **estado** (Apéndice A), fecha de presentación.
- **Comprobante**: periodo_registro, tipo, serie, número, RUC contraparte, fecha_emisión, fecha_vcto, moneda, tipo_cambio, base_DG, igv_DG, base_DGNG, igv_DGNG, base_DNG, igv_DNG, no_gravado, isc, icbper, percepción, retención, total, total_mn, forma_pago, clasificación, **estado_fila** (ok/observado/excluido/agregado/corregido), motivo_exclusión, origen (sunat/manual/corregido), glosa.
- **Detraccion**: comprobante, tipo_operación, porcentaje, monto, cuenta_BN, fecha_depósito, nro_depósito, constancia (ref. a Sustento).
- **Bancarizacion**: comprobante, medio_pago, bancarizado (sí/no), referencia.
- **SnapshotEnvio**: periodo_registro, fecha, usuario, cantidad, totales (json), claves (lista). Inmutable.
- **Ticket**: periodo_registro, snapshot, id_sunat, estado, fecha_envío, usuario, intentos_consulta.
- **Conciliacion**: ticket, resultado (completo/incompleta/rechazado), diferencias (lista de {clave, tipo_dif}), archivo_errores (ref).
- **Prorrata12M**: cliente, mes_cálculo, filas por mes {mes, gravadas, exportaciones, no_gravadas, origen}, coeficiente, estado (ok/pendiente).
- **TratamientoInafecta**: comprobante_venta o tipo_operación, decisión (incluir/no incluir), recordado (sí/no), usuario, fecha.
- **DeterminacionIGV**: cliente, periodo, débito, crédito_DG, crédito_DGNG, coeficiente_usado, ajustes, saldo_anterior, retenciones, percepciones, resultado, estado (borrador/confirmado), receta (json con reglas y versión).
- **ReglaMotor**: código (R-ISC, R-ICB, R-MIX, R-RED, R-NEW, R-GP, R-STD, R-HIS, R-INAF), activa, parámetros.
- **ReglaAprendida**: cliente, proveedor/RUC o tipo_operación, valor aprendido (clasificación o tratamiento), fecha.
- **Sustento**: entidad (comprobante/operación), archivo, tipo (constancia bancarización/detracción/otro).
- **Auditoria**: entidad, campo, valor_anterior, valor_nuevo, usuario, fecha, acción, cliente, periodo.

---

## Apéndice C — Glosario SIRE

- **RCE / RVIE**: Registro de Compras Electrónico / Registro de Ventas e Ingresos Electrónico.
- **Propuesta**: borrador que SUNAT arma con la info de los comprobantes electrónicos.
- **Preliminar**: estado reversible del registro subido antes de generarlo en firme.
- **Ticket**: identificador que SUNAT da a un envío para seguir su proceso.
- **Constancia / CAR**: comprobante de que el registro se presentó.
- **DG / DGNG / DNG**: destino del crédito fiscal — gravado con derecho (DG), común gravado y no gravado (DGNG, sujeto a prorrata), no gravado sin derecho (DNG). También BI1/BI2/BI3.
- **CUO / correlativo lógico**: orden único de la operación en el registro.
- **080400 / 080500**: estructuras del archivo; 080500 = no domiciliados.
- **Ajuste posterior**: cambio a un periodo ya presentado.
- **Detracción (SPOT)**: depósito de parte del pago en el Banco de la Nación; condiciona el uso del crédito fiscal.
- **Bancarización**: pago por medio bancario exigido desde cierto monto para tener derecho a crédito/gasto.
- **IVAP**: Impuesto a la Venta de Arroz Pilado; 4% sobre la primera venta/importación de arroz pilado. Reemplaza al IGV en esas operaciones; se reconoce por el código de tributo (1016) / afectación (17).
- **Tasa reducida de IGV**: 10.5% (2026) para MYPE de restaurantes, hoteles y alojamientos turísticos (era 10% en 2025).
- **Prorrata**: proporción del IGV de compras comunes (DGNG) que da crédito.
- **Inafecta / exonerada**: ventas sin IGV; algunas cuentan para la prorrata y otras no (sección 3).

---

## Apéndice D — Convención de criterios de aceptación y casos de prueba base

Formato: **Dado** (estado inicial) **Cuando** (acción) **Entonces** (resultado esperado). Cada `REQ-*` debería tener al menos una prueba automatizada.

**IGV (REQ-IGV):**
- Dado un mes con DG, DGNG y DNG, Cuando se calcula el IGV, Entonces el crédito = IGV(DG) + IGV(DGNG)×coeficiente y el IGV(DNG) no suma crédito.
- Dado un mes con comprobantes sin clasificar, Cuando se calcula el IGV, Entonces el app avisa y lista los pendientes, marca el resultado como "con pendientes" y permite continuar bajo criterio del contador.
- Dado un resultado negativo, Cuando se cierra el mes, Entonces se guarda como saldo a favor y aparece como arrastre en el mes siguiente.
- Dado un mes ya presentado en el pasado, Cuando se corre la reconciliación histórica, Entonces el IGV calculado coincide con lo declarado (o marca la diferencia).

**Prorrata inafectas (REQ-PRORRATA):**
- Dado un mes con una venta inafecta sin decidir, Cuando se pide el coeficiente, Entonces queda `pendiente` y el app pide la decisión del contador.
- Dado que el contador marca una inafecta como "no incluir", Cuando se recalcula, Entonces esa venta no entra al denominador y el coeficiente cambia según la vista previa mostrada.
- Dado que el contador cambia una decisión, Cuando guarda, Entonces queda en auditoría el valor anterior y el nuevo.

---

## Apéndice E — Puntos a confirmar antes de programar

Todo lo marcado **(confirmar)** en el documento. **No se inventan valores:** cada uno va como parámetro configurable, con el supuesto que se usó anotado, hasta que se cierre. No son requerimientos faltantes: son datos de la norma o de la API que fija el contador o SUNAT.

### E.1 Reglas tributarias — las define el contador

| # | Punto | Dónde | Qué hay que definir |
|---|-------|-------|---------------------|
| 1 | **Umbral de bancarización** | 1.5 | ¿S/ 2,000 y US$ 500, o el vigente? Solo para el aviso informativo (no obligatorio). |
| 2 | **Redondeo del IGV** | 2.4, 3.1 | ¿Se redondea por comprobante o al final? ¿Cuántos decimales, igual que SUNAT? Es la fuente de error más común. |
| 3 | **Detracción y crédito fiscal** | 2.4, 6 (REQ-DET) | Cómo la fecha de depósito condiciona cuándo se usa el crédito, y qué pasa si no se depositó. |
| 4 | **Inafectas que SÍ entran a la prorrata** | 3.2 | La lista de operaciones inafectas que la norma considera "no gravadas" (van al denominador), según el Reglamento del IGV. |
| 5 | **Inafectas que NO entran a la prorrata** | 3.2 | Las que el reglamento deja fuera (p. ej. venta de activo fijo, operaciones fuera del giro habitual). |
| 6 | **Decimales del coeficiente de prorrata** | 3.1 | Cómo se redondea el coeficiente según la norma. |
| 7 | **Mapeo del Formulario 621** | 2.3 | A qué casilla del 621 va cada resultado del cálculo. |
| 8 | **Tipo de cambio** | 1.2 | Fuente (SUNAT/SBS) y qué fecha se usa para comprobantes en dólares. |
| 9 | **Cronograma de vencimientos** | 5.4 | Las fechas de vencimiento del SIRE (último dígito del RUC / cronograma SUNAT) para el calendario y los avisos. |
| 10 | **Tasas de IGV vigentes y condiciones** | 2.4, 2.5 | Las tasas aplicables (18%, 10.5%, 10% histórico, 0%), sus condiciones y fechas de vigencia; contra qué tasas valida el app el IGV de cada comprobante. |
| 11 | **IVAP (arroz pilado)** | 2.5 | Tratamiento del IVAP 4% como tributo aparte: cómo se liquida, su relación con la prorrata en sujetos mixtos y sus casillas en el 621. |

### E.2 Datos técnicos — se confirman con la documentación de la API del SIRE

| # | Punto | Dónde | Qué hay que definir |
|---|-------|-------|---------------------|
| 12 | **Nombres de los estados del ticket** | 1.8.4 | Los estados reales que devuelve la API (`En proceso` / `Terminado OK` / etc.). |
| 13 | **Servicios para descargar lo registrado** | 1.8.5 | Qué endpoints devuelven lo efectivamente cargado y el archivo de errores/observaciones (de esto depende el nivel de conciliación). |
| 14 | **¿Se puede "enviar solo los faltantes"?** | 1.8.6 | Si SUNAT permite completar una carga incompleta sin reenviar todo. |
| 15 | **Campos del ajuste posterior** | 1.9 | Qué campos exige SUNAT para el envío de un ajuste posterior según su tipo. |
| 16 | **Periodo sin movimiento** | 5.7 | Si el SIRE admite generar/enviar un periodo sin operaciones y cómo. |
| 17 | **Endpoint de descarga del XML** | 1.4 (REQ-XML) | El servicio/parámetros reales para bajar XML/PDF/CDR por comprobante (referencia de terceros: `consultacpe` de `api-cpe.sunat.gob.pe`, sufijos `/01 /02 /03`, con Clave SOL). Validar en la doc oficial. |

> Mientras un punto siga abierto, el app lo trata como parámetro y, si afecta un resultado, lo muestra como **supuesto** (no como dato cerrado). Así nunca entrega un número apoyado en algo sin confirmar.
