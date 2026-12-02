# 19 · Buzones SOL: revisar sin marcar como leído

> Módulo anterior: [18-diseno-visual.md](18-diseno-visual.md) · Siguiente: [20-aprendizaje-inicial.md](20-aprendizaje-inicial.md) · Índice: [00-indice.md](00-indice.md)
>
> Cubre las specs **023** (captura del buzón y aviso crítico) y **024** (bandeja y «atendido»). Conviene haber leído [03](03-rls-y-withtenant.md), [05](05-bullmq-y-la-cola.md), [07](07-seguridad-cifrado-y-sesiones.md) y [14](14-auditoria-y-notificaciones.md).

## Lo que aprenderás

- Por qué el puerto **`SolPortal`** separa «listar» de «abrir», y cómo el tipo obliga a declarar si abrir marcó algo como leído.
- Cómo una captura evita duplicados, rellena la **primera revisión** sin huecos y se corta con un **tope de páginas**.
- Cómo se clasifica un mensaje **crítico** (ante la duda, crítico) y por qué la **base de datos** exige el aviso, no solo el código.
- Cómo se programan cientos de capturas con un **candado en BD**, y qué hace «Revisar buzón ahora».
- Cómo la **bandeja** (024) separa pendientes, atendidos e históricos, y cómo «atendido» queda en un historial que nadie puede reescribir.
- Qué enseñaron los hallazgos: una captura que nunca terminaba y un crítico que podía disfrazarse de «otro».

---

## 1. El problema: mirar el sobre sin abrirlo

SUNAT avisa por el buzón de SOL: resoluciones, requerimientos, coactivas. Con 300 clientes, entrar uno por uno cada día es imposible. Una coactiva que nadie vio termina en embargo.

Piensa en la persona de mesa de partes que revisa cada mañana la casilla de cada cliente. Lee el **remitente y el asunto** de cada sobre y separa lo urgente. Pero **no lo abre**: en SUNAT, abrir un mensaje lo marca como leído, y eso puede correr plazos sin que ningún contador lo haya visto.

Esa regla (RF-126) manda todo el diseño de 023:

1. La captura **solo lista metadatos**: id de SUNAT, asunto, remitente, fecha, tipo, si ya está leído y los adjuntos declarados.
2. El **contenido y los adjuntos** se bajan solo cuando una persona con permiso pide «abrir» (trabajo aparte, auditado).
3. Un mensaje **crítico** avisa en la campana en el mismo instante en que se guarda.

La guía de uso (`docs/guia/14-buzones-sol.md`) explica las pantallas. Aquí vemos cómo está construido por dentro.

## 2. El puerto `SolPortal` y su mock

El worker nunca habla con SUNAT directamente: lo hace por un **puerto**, una interfaz que oculta quién la implementa (módulo 01). `packages/sunat/src/puertos.ts:110` (recortado):

```ts
export interface SolPortal {
  listarMensajes(
    credencial: CredencialSol,
    opciones: { cursor: string | null; limite: number },
  ): Promise<PaginaMensajesSol>;
  obtenerMensaje(
    credencial: CredencialSol,
    idSunat: string,
    opciones: { maxBytesAdjunto: number; maxBytesMensaje: number },
  ): Promise<MensajeSol>;
  // … obtenerDeclaraciones621 (spec 026)
}
```

Dos operaciones, dos riesgos distintos:

- `listarMensajes` devuelve una **página** (de lo más reciente a lo más antiguo) y un cursor para la siguiente. **Nunca marca como leído.**
- `obtenerMensaje` baja contenido y adjuntos. Su resultado `MensajeSol` trae el campo `marcaLeido: boolean`. El tipo obliga a cada adaptador a **declarar** si abrir el mensaje lo marcó.

Los errores son los de `errores.ts` que ya conoces del módulo 05: `ErrorCredencial` (login rechazado, no se reintenta), `ErrorTransitorio` (portal caído, se reintenta), `ErrorDatos` y `ErrorPortal`. Ningún adaptador conserva la credencial.

### `MockSolPortal`: probar RF-126 sin SUNAT

Hoy solo existe el adaptador `mock` (`SOL_PORTAL=mock`); el real con Playwright irá en otra spec cuando haya RUC y clave de prueba. El mock (`packages/sunat/src/mock/sol-portal.mock.ts`) arma un buzón determinista por RUC con una coactiva, una resolución de determinación, una de multa, un requerimiento y mensajes comunes, con adjuntos PDF, XML y uno hostil.

Lo valioso es que **registra lo que le hicieron**:

```ts
leidosMarcados(): readonly { ruc: string; idSunat: string }[]   // sol-portal.mock.ts:496
llamadasObtener(): number                                        // :500
```

La prueba de CA-4 ejecuta capturas programadas y bajo demanda y afirma que `leidosMarcados()` está vacío y que `llamadasObtener()` es 0. Así la regla «no abrir» no depende de que alguien se acuerde: **una prueba la vigila**. El mismo mock acepta `inyectar` (reemplazar el buzón de un RUC) y `fallar(modo, { veces, despuesDe })`, para simular una credencial rechazada **a mitad** de la captura.

## 3. La captura: duplicados, primera revisión y topes

El procesador `sol.buzon.revisar` (`apps/worker/src/trabajos/procesadores/revisar-buzon.ts`) hace un bucle de páginas. Cada vuelta: pide la página al portal **sin transacción abierta** (regla de 008), consulta cuáles ids ya conoce y deja que una función pura decida qué hacer.

### Deduplicar por id de SUNAT

`buzon_mensaje` tiene una clave única `(tenant, cliente, id_sunat)` (`0054_buzon_tablas.sql`), y la inserción usa `ON CONFLICT DO NOTHING` (`packages/db/src/buzon/escritura.ts:43`). Dos capturas que ven el mismo mensaje nuevo dejan **una** fila. Quien pierde la carrera lo detecta (`insertado === false`) y no avisa otra vez.

### `planificarCaptura`: recorrer de lo reciente a lo antiguo

`packages/domain/src/buzon/captura.ts:103` es pura (sin IO, módulo 08). Su regla central, en el comentario de la propia función:

> Un conocido solo actualiza el leído en SUNAT. Sin relleno, el primer conocido termina la captura: lo que sigue ya se tiene.

Es decir: como la lista viene del más reciente al más antiguo, en la **segunda** captura de un cliente basta leer hasta tropezar con un mensaje que ya tienes. Una revisión diaria cuesta una página, no todo el buzón.

Puedes comprobarlo (los resultados son de una corrida real):

```text
página [a, b, c], conocido {b}            → nuevos [a], terminada, sincronizado false
con relleno pendiente, página [a, b], conocido {a}  → nuevos [b], actualiza [a], terminada, sincronizado true
```

Con `cursorPendiente` (relleno) el conocido **no corta**: sigue y solo actualiza su estado de lectura.

### La primera revisión y el «relleno»

Un cliente nuevo trae un buzón de años. La spec fija (P-5) **hasta 200 mensajes por captura**, los más recientes primero, y lo demás entra en las capturas siguientes. Por eso existen tres constantes en `captura.ts`:

```ts
export const TOPE_MENSAJES_CAPTURA = 200;
export const MAX_PAGINAS_CAPTURA = 20;
export const MAX_PAGINAS_LECTURA = 500;   // línea 9
```

Y un cursor especial, `CURSOR_RELLENO = "relleno"`. Cuando una captura se corta antes de llegar al final, **guarda una marca** en `buzon_estado_cliente.cursor_pendiente`. La captura siguiente ve la marca, entiende que «detrás hay mensajes que faltan» y **no se detiene** en el primer conocido. Sin la marca, la captura siguiente se detendría en lo ya guardado y lo antiguo no se capturaría nunca.

La marca se escribe **antes** de guardar el primer mensaje nuevo (`revisar-buzon.ts`, variable `marcado`). Si el proceso muere a mitad, la marca ya existe. Es el mismo principio del módulo 05: primero deja constancia de que algo quedó pendiente, después trabaja.

### Mensajes viejos: «histórico»

Un crítico de hace dos años que aparece en la primera revisión **no debe sonar** como una emergencia nueva. Por eso `debeAvisar` (`captura.ts:210`):

```ts
if (!p.critico) return false;
if (p.sincronizadoEn !== null) return true;           // cliente ya sincronizado: siempre avisa
// primera sincronización: solo si la fecha es de los últimos 30 días
return fecha >= p.ahora.getTime() - DIAS_AVISO_PRIMERA_SINCRONIZACION * DIA_MS;
```

Prueba con `ahora = 2026-11-20`: un crítico de agosto de 2026 en la primera sincronización da `false`; el mismo crítico en un cliente ya sincronizado da `true`. En 024 esos mensajes se llaman **históricos** (sección 6).

Tres detalles de robustez:

- **El reloj es el de la BD.** El worker recibe `ahora` con `relojBdBuzon(tx)`. El reloj del servidor del worker no cuenta (decisión U-2): dos máquinas con relojes distintos no deben decidir distinto.
- **Fecha ilegible.** `fechaMensaje` (`captura.ts:196`) solo acepta ISO 8601 con zona y años 1900–9999; si no, guarda la **fecha de la captura**. `fechaMensaje("12/11/2026", …)` devuelve la fecha de captura. Un crítico con fecha rara se avisa: ante la duda, se avisa.
- **Cada mensaje en su propia transacción** (`guardarNuevo`, `revisar-buzon.ts:135`). Si la credencial falla en la página 2, lo guardado de la página 1 **se conserva** y la captura siguiente sigue por id de SUNAT, sin duplicar.

## 4. Críticos: clasificar y avisar

### `clasificarMensaje`

`packages/domain/src/buzon/clasificar.ts:51` es una función pura con un **catálogo versionado** (`catalogo.ts`). Las cuatro categorías críticas son coactiva, resolución de determinación, resolución de multa y requerimiento de fiscalización; todo lo demás es «otro». La decisión sigue un orden:

1. **Código de tipo** de SUNAT (`REC`, `COA`, `RD`, `RM`, `RQF`, `FIS`): gana si existe. Motivo `codigo`.
2. **Frases y siglas** del asunto normalizado: «resolucion de multa», la sigla `rd`. Motivo `asunto`.
3. **Palabras débiles** («embargo», «determinacion», «multa») y **abreviaturas** («Coact.», «Req. Fisc.»): crítico con motivo `duda`.

La regla de oro (D-7): **ante la duda entre crítico y no crítico, gana crítico.** Un falso crítico cuesta un clic de «atendido». Un crítico perdido puede costar un embargo. Es la misma asimetría de costos que verás en cualquier control tributario.

Resultados reales de la función:

```text
"Resolución de Multa N° 012-003-0001"   → resolucion_multa, crítico, motivo asunto
"COBRANZA COACTIVA - Embargo"           → coactiva, crítico, motivo asunto
"Coact. 2026"                           → coactiva, crítico, motivo duda
"Req. Fisc. 2026"                       → requerimiento_fiscalizacion, crítico, motivo duda
código "RD", asunto cualquiera          → resolucion_determinacion, crítico, motivo codigo
"Sin embargo, gracias"                  → otro, no crítico
```

La última línea muestra una **excepción**: «sinembargo» se quita antes de buscar la palabra débil «embargo» (`EXCEPCIONES_DEBILES`). Por la misma razón «fiscal» (domicilio fiscal) no cuenta como abreviatura de «fiscalización».

### Normalizar contra los disfraces

El asunto pasa por `normalizarAsunto`: minúsculas, sin tildes, espacios colapsados y un mapa **cerrado** de homoglifos (letras cirílicas o griegas que se ven como latinas: la «о» cirílica en «coactiva»). Es lineal y sin expresiones regulares, para que un asunto hostil no pueda bloquear al worker con retroceso exponencial.

### El aviso: misma transacción, y la BD lo exige

Cuando un crítico avisable se inserta, un trigger `AFTER INSERT` crea la notificación `buzon_critico` **en la misma transacción** (`0056_buzon_critico.sql:81`, `buzon_mensaje_aviso`). Si la transacción se revierte, ni el mensaje ni el aviso existen. El destinatario es el responsable del cliente o, si no hay, cada Dueño y Administrador activo. La `clave_dedupe` es `buzon_critico:<id del mensaje>`: reclasificar o repetir la captura no crea un segundo aviso. El texto en la campana es «Mensaje crítico en el buzón SOL…» con la categoría; **el asunto no viaja** en los parámetros de la notificación (D-10).

Lo más interesante es el trigger `BEFORE INSERT` `buzon_mensaje_aviso_obligatorio` (`0058_buzon_r2.sql:49`, recortado):

```sql
IF NEW.critico IS NOT TRUE THEN
  IF NEW.categoria IN ('coactiva', 'resolucion_determinacion', …)
     OR NEW.motivo_critico IN ('codigo', 'asunto', 'duda') THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'buzon_mensaje: una categoria critica o un motivo exigen critico';
  END IF;
  RETURN NEW;
END IF;
…
IF NEW.fecha > clock_timestamp() - interval '30 days' THEN
  RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'buzon_mensaje: un critico reciente debe avisarse';
END IF;
```

La BD rechaza guardar sin aviso un crítico reciente o de un cliente ya sincronizado, y rechaza una categoría crítica con `critico = false`. Es el principio de la «doble firma» que viste en el módulo 16: el dominio decide, la BD comprueba. Un worker con un error (o comprometido) no puede silenciar una coactiva.

## 5. Programar, pedir y abrir

### El programador: un candado en la BD

`buzon.programar` es un trabajo de sistema que BullMQ repite **cada minuto**. Pero el ciclo real corre cada 15 minutos (configurable en BD) y **solo un worker a la vez**. ¿Cómo, si hay tres workers con tick simultáneo? Con una sola sentencia SQL que toma el candado (`0058_buzon_r2.sql:15`, recortado):

```sql
UPDATE public.buzon_programacion p
   SET ciclo_dueno = p_dueno, ciclo_hasta = v_ahora + interval '5 minutes', ultimo_ciclo_inicio = v_ahora
 WHERE p.id = 1
   AND ( (p.ciclo_hasta IS NOT NULL AND p.ciclo_hasta < v_ahora)          -- ciclo muerto: se retoma ya
      OR (p.ciclo_hasta IS NULL AND (p.ultimo_ciclo_inicio IS NULL
          OR v_ahora - p.ultimo_ciclo_inicio >= make_interval(mins => p.intervalo_min))) )
RETURNING …
```

`UPDATE … RETURNING` bloquea la fila: dos workers se serializan y el segundo reevalúa la condición sobre lo ya confirmado. Gana uno; los demás reciben vacío y terminan. El candado vence a los 5 minutos: si el dueño muere, otro lo toma.

### Franjas por cliente

No se encola a todos los clientes a la vez. `ultimaFranja` (`programacion.ts:62`) calcula, en hora de Lima (UTC−5 todo el año), la última franja: **02:00 más un desfase fijo de 0 a 179 minutos por cliente**, más múltiplos de la frecuencia del plan. El desfase sale de un hash FNV-1a del id del cliente: determinista, sin azar ni reloj.

Resultados reales para el cliente `…0001` (desfase 49 min) con un plan de 720 min, a las 14:41 de Lima del 2026-11-20:

```text
última franja → 2026-11-20T07:49:00Z (02:49 de Lima)
capturaVencida con última programada 07:00Z  → true   (antes de la franja)
capturaVencida con última programada 19:50Z  → false  (ya cubierta)
capturaVencida si nunca se capturó           → true
```

El ciclo selecciona los vencidos y los encola con una función acotada, `encolar_buzon_programados` (`0055_buzon_programacion.sql:156`). Esa función **revalida cada cliente** (no archivado, credencial SOL configurada o verificada), respeta el tope de la cola **dejando una reserva libre** para lo interactivo y usa el índice de dedupe de 008 para no duplicar una captura viva.

### «Revisar buzón ahora»

`POST /clientes/:id/buzon/revisar` (`buzon.controller.ts`, permiso `buzon.ver`) encola con prioridad `interactivo`: pasa delante de cientos de programadas. `SolicitudBuzonService.revisar` hace todo en **una transacción**: cliente visible, credencial SOL, estado del cliente `FOR UPDATE`, ¿hay captura viva?, enfriamiento y recién entonces encola.

- Si ya hay una captura viva, la devuelve (200) y, si estaba como `programado`, la **sube a `interactivo`**.
- Si pasaron menos de 10 minutos desde la última solicitud o captura terminada: 429 `captura_reciente` con `Retry-After`. En pantalla: «Se revisó hace poco. Podrás pedirlo de nuevo en N min.»
- Bloquear el estado **antes** de tocar la cola es el orden de bloqueo del plan: 50 pedidos simultáneos dejan un solo trabajo.

### Abrir: storage primero, BD después

`sol.buzon.abrir` (`abrir-mensaje.ts`) exige el permiso `buzon.marcar_leido` (el rol Lectura no lo tiene) porque **este** trabajo sí puede marcar el mensaje como leído en SUNAT. La pantalla lo advierte antes: «Abrir en SUNAT» pide confirmación.

La secuencia (comentario de cabecera, simplificado):

1. Revalida que el mensaje sea del cliente del trabajo. Si ya tiene contenido, termina **sin llamar al portal**.
2. Descifra la credencial una sola vez y llama a `obtenerMensaje` con topes: **20 MB por adjunto, 50 MB por mensaje**.
3. El HTML pasa a **texto plano** con un tokenizador propio (`texto-plano.ts`): ningún HTML de SUNAT llega al navegador.
4. Cada adjunto se valida por **firma de bytes** (PDF, XML, PNG, JPEG, ZIP opaco), no por el MIME declarado; el nombre se sanea y **nunca forma parte de la ruta**: `buzon/{tenant}/{cliente}/{uuid}.{ext}`.
5. Primero se escribe en storage; luego **una** transacción inserta los adjuntos y fija el contenido. Si falla, se borra lo escrito, salvo que el `COMMIT` haya podido aplicarse (sección 7).

## 6. La bandeja (024): atender sin tocar SUNAT

La spec 024 (nivel B, una ronda adversarial) reúne los mensajes de **todos los clientes visibles** en una pantalla («Buzones») y permite marcarlos como atendidos. «Atendido» es un control **interno** del estudio: no llama a SUNAT ni cambia el «leído en SUNAT».

### Tres estados que se calculan, no se guardan

Un mensaje es **atendido** si tiene `atendido_en`; si no, **histórico** si `historico`; si no, **pendiente**. `packages/db/src/buzon/bandeja.ts` lo traduce a SQL con fragmentos fijos:

```ts
case "pendientes": c.push("m.atendido_en is null and not m.historico"); break;
case "atendidos":  c.push("m.atendido_en is not null"); break;
case "historicos": c.push("m.atendido_en is null and m.historico"); break;
```

`historico` lo decide **la base de datos** al insertar (`0059_buzon_atencion.sql:102`, trigger `buzon_mensaje_atencion_inicial`): cliente sin `sincronizado_en` y fecha de hace más de 30 días, con el mismo reloj y la misma regla del aviso. El worker no puede declararlo. Y `REVOKE UPDATE (historico, atendido_en, atendido_por)` quita a todos los roles de la app el derecho de cambiarlos directamente.

### Una función acotada escribe la atención

Marcar y deshacer pasan por `buzon_atencion_aplicar` (`0060_buzon_atencion_funcion.sql:21`, `SECURITY DEFINER`). En una transacción: actualiza el estado del mensaje, inserta un evento en `buzon_atencion` y registra la auditoría (`buzon.atendido` o `buzon.atencion_deshecha`, **sin el texto del comentario**). El historial es solo inserción: el trigger `buzon_atencion_inmutable` responde 42501 a cualquier `UPDATE` y `DELETE` (salvo un superusuario, para el borrado total de 037).

Reglas que la función aplica (D-6, D-7):

- **Compare-and-set.** Marcar exige que el mensaje **no** esté atendido; deshacer, que lo esté. Si otra persona se adelantó, 409 `atencion_cambiada` y la pantalla dice «Otra persona ya cambió este mensaje.» (lib/buzon.ts).
- **Comentario obligatorio en críticos.** Sin comentario, la función lanza `22004` («un critico exige comentario»); el backend lo traduce a 400 `comentario_requerido`. El comentario se recorta y se rechazan controles y marcas bidi.
- **Orden de bloqueo fijo:** clientes `FOR SHARE` en orden de id (serializa con archivar), luego mensajes `FOR NO KEY UPDATE` en orden de id. Dos lotes que se cruzan nunca se esperan en círculo (interbloqueo), porque ambos piden los bloqueos en el mismo orden.
- **Lote de hasta 100** (`cardinality(p_mensajes) BETWEEN 1 AND 100`), todo o nada: un id ajeno da 404 a todo el lote. No hay «deshacer» en lote.

### Cursor por valor, ligado a los filtros

La bandeja pagina con un cursor opaco (`apps/backend/src/modules/buzon/cursor.ts`) que lleva **la posición `(fecha, id)` de la última fila y una huella de los filtros**. `decodificarCursor` (`:62`) rechaza todo lo raro con 400 `cursor_invalido`: largo, base64, JSON con claves extra, fecha mal formada o una huella de otros filtros u otra ruta.

Dos decisiones importan:

- **Por valor, no por desplazamiento.** La consulta usa `(m.fecha, m.id) < ($fecha, $id)`. Si alguien atiende mensajes mientras tú paginas, no se saltan ni se repiten filas (con `OFFSET` sí pasaría).
- **La fecha viaja como texto con microsegundos** tal como la dio la BD. Pasarla por `Date` de JavaScript perdería el microsegundo y repetiría u omitiría filas con la misma fecha.

El cursor **no está firmado**: no lleva estudio ni usuario ni da acceso a nada. El alcance (clientes visibles, módulo 03) se aplica **siempre en SQL**, así que un cursor armado a mano no amplía nada.

### El indicador de «nuevos»

El listado de clientes muestra cuántos mensajes nuevos y cuántos críticos nuevos tiene cada uno. `packages/db/src/buzon/indicador.ts` lo calcula con **una** consulta para todos los clientes pedidos, usando `unnest` + `LATERAL`:

```sql
from unnest($1::uuid[]) as x(id)
cross join lateral (
  select count(*)::integer as nuevos, (count(*) filter (where m.critico))::integer as criticos
    from buzon_mensaje m
   where m.cliente_id = x.id and m.atendido_en is null and not m.historico) k
```

El comentario del archivo explica el porqué: con ~70 % de pendientes, `cliente_id = any($1)` sobre toda la tabla llevaba al planificador a un barrido secuencial; el recorrido por cliente fuerza un *Index Only Scan* del índice parcial `buzon_mensaje_cliente_pendiente_idx`. Misma lección del módulo [17](17-rendimiento.md): la forma de la consulta decide el plan.

## 7. Lo que enseñaron los hallazgos

023 (nivel A) pasó dos rondas adversariales y una revisión final. 024 (nivel B) tuvo una ronda de 15 pruebas **sin hallazgos**. Los defectos de pantalla de 024 salieron de la prueba manual.

### Una captura que nunca terminaba (R-1 de la revisión final, alta)

El arquitecto encontró que una página **vacía** con `siguiente` no nulo no cortaba el bucle: `captura.ts` solo cortaba la página «todo repetido» si `mensajes.length > 0`, y el bucle de `revisar-buzon.ts` no tenía tope de páginas leídas. Con un portal que repite el cursor, el trabajo corría sin fin **reteniendo el candado del RUC y uno de los dos huecos de la cola `sol`**. Se comprobó llamando a `planificarCaptura` con una página vacía: devolvía `terminada: false`.

La corrección (`de47d5d`) añade dos cortes: una página sin ids sin ver corta con relleno pendiente (`captura.ts:150`), y `MAX_PAGINAS_LECTURA = 500` corta cualquier captura. Ambos dejan el cursor pendiente **no nulo**, así que no se pierde nada. Verifica con el caso real:

```text
página vacía con siguiente "p2" → terminada true, siguienteCursor "p2", sincronizado false
```

**Limitación aceptada** (en `plan.md`): con más de unos 100.000 mensajes conocidos por encima de un hueco, el relleno se queda en el tope en cada captura. No se pierde en silencio: el resultado sale con `pendientes`.

**Lección:** todo bucle que depende de un sistema externo necesita un tope **propio**, además de la condición de término «natural».

### Un crítico que podía disfrazarse de «otro» (H-023-2-9)

La versión inicial del trigger de aviso (0056) solo miraba `critico = true`. Un worker con un defecto podía insertar `critico = false` con `categoria = 'coactiva'` y la BD no se quejaba: no había obligación de avisar. 0058 agrega la comprobación inversa que viste en la sección 4. **Lección:** una restricción debe cubrir también el camino por el que alguien **evitaría** la restricción.

### Otros hallazgos de 023, en una línea cada uno

- **H-023-1-1:** el UUID del cliente llegaba con mayúsculas y minúsculas distintas, y la clave de dedupe del programador dependía de la grafía. Se normaliza a minúsculas.
- **H-023-2-1:** si el proceso moría antes de guardar el primer mensaje de un relleno, la captura siguiente no sabía que faltaba algo. Se escribe la marca **antes** del primer nuevo.
- **H-023-2-4:** el aviso se decidía con el reloj del worker. Ahora es el de la BD (U-2).
- **H-023-2-6:** la respuesta de un `COMMIT` puede perderse con el `COMMIT` ya hecho. Antes de borrar archivos escritos, `abrir-mensaje.ts` relee la fila: si ya los referencia (o no se puede saber), **los conserva**. Un archivo huérfano es mejor que una fila rota.
- **H-023-2-7:** un candado vencido de un ciclo muerto esperaba además el intervalo completo. 0058 permite retomarlo al instante.

### Defectos de pantalla de 024 (prueba manual T15)

La lista se recortaba a 1440 y 1280 px; el foco se perdía al abrir «Filtros» y al atender; tras un 409 quedaba el comentario escrito, y habría pasado al estado nuevo. Se corrigieron en `06dd107`: el cuadro «Comentario» se limpia tras `atencion_cambiada` (hay una prueba que lo fija). **Lección:** un 409 de concurrencia no es solo un código HTTP; también hay que **limpiar la pantalla** que lo causó.

## Práctica

**A. Clasificar asuntos** (desde la raíz, tras `pnpm --filter @contapp/domain build`; solo lectura):

```bash
cd packages/domain && node -e '
const d = require("./dist");
const c = (asunto, codigo) => {
  const r = d.clasificarMensaje({ codigoTipo: codigo ?? null, asunto });
  console.log(JSON.stringify(asunto), codigo ?? null, "->", r.categoria, r.critico, r.motivo);
};
c("Resolución de Multa N° 012-003-0001", "");
c("Coact. 2026");
c("Sin embargo, gracias");
c("Constancia de presentación");
c("lo que sea", "RD");'
# "Resolución de Multa N° 012-003-0001"  -> resolucion_multa true asunto
# "Coact. 2026"                           -> coactiva true duda
# "Sin embargo, gracias"                  -> otro false null
# "Constancia de presentación"            -> otro false null
# "lo que sea" RD                         -> resolucion_determinacion true codigo
```

**B. Probar la captura y la programación** (no necesitan BD):

```bash
pnpm --filter @contapp/domain exec vitest run src/buzon/captura-r3.spec.ts src/buzon/captura.spec.ts src/buzon/clasificar.spec.ts src/buzon/programacion.spec.ts
#  Test Files  4 passed (4)
#       Tests  113 passed (113)
```

**C. Ver el estado de las capturas** (con la app levantada; `psql` como `postgres`; solo lectura, **no se ejecutó al escribir este módulo**). Debes ver una fila por cliente capturado, con `cursor_pendiente` nulo si ya llegó al final:

```sql
SELECT cliente_id, sincronizado_en, cursor_pendiente, ultima_captura_en
FROM buzon_estado_cliente ORDER BY ultima_captura_en DESC NULLS LAST LIMIT 10;
```

**D. Contar mensajes por estado de atención** (misma advertencia). Los tres números deben sumar el total del cliente:

```sql
SELECT count(*) FILTER (WHERE atendido_en IS NOT NULL)                 AS atendidos,
       count(*) FILTER (WHERE atendido_en IS NULL AND historico)       AS historicos,
       count(*) FILTER (WHERE atendido_en IS NULL AND NOT historico)   AS pendientes
FROM buzon_mensaje;
```

<!-- VERIFICAR: la siembra de desarrollo (packages/db/src/seed) no incluye mensajes de buzón; confirmar con el mock (SOL_PORTAL=mock) qué buzón genera para el RUC 20700000002 antes de dar cifras en C y D. -->

## Impacto en ContApp

- Una coactiva, una resolución o un requerimiento **suena en la campana el mismo día**, sin que nadie entre a SOL y sin marcar nada como leído.
- El estudio reparte el trabajo: la bandeja muestra lo pendiente de todos los clientes visibles y deja constancia de quién atendió qué, con comentario.
- Nada de la clave SOL llega al navegador ni al backend: el backend solo encola y lee; el worker descifra en memoria.
- Los adjuntos de SUNAT (archivos de origen no confiable) se validan por firma, se guardan sin su nombre en la ruta y se descargan con `attachment` y `nosniff`.

## Errores comunes

- **«Programé la captura pero un cliente no se revisa.»** La función solo toma clientes no archivados con credencial SOL `configurada` o `verificada` y estudios con suscripción activa o prueba vigente. Una credencial `invalida` espera a que se corrija.
- **«Pedí “Revisar buzón ahora” dos veces y la segunda dio 429.»** Es el enfriamiento de 10 minutos. Si la anterior terminó por credencial inválida, no cuenta (U-4).
- **«Quiero que la captura baje el contenido para tenerlo a mano.»** No: bajaría el contenido y SUNAT lo marcaría como leído. Es el objetivo que se evita (P-1, RF-126).
- **«Cambié las palabras del catálogo y no subí la versión.»** Cada mensaje guarda `version_catalogo`; un cambio de patrones o códigos sube `CATALOGO_BUZON.version` y va con spec y pruebas.
- **«Atendí un mensaje y el “leído en SUNAT” no cambió.»** Son dos cosas independientes: «atendido» es del estudio.

## Ejercicios

1. ¿Por qué `planificarCaptura` es una función pura y no está dentro del procesador?
2. Un portal devuelve páginas con cursores distintos, todas con mensajes que ya conoces. ¿Qué cortes lo detienen?
3. ¿Por qué el trigger `buzon_mensaje_aviso_obligatorio` rechaza `critico = false` con `categoria = 'coactiva'`?
4. Dos personas atienden el mismo mensaje a la vez. ¿Cuántos eventos quedan en `buzon_atencion` y qué ve la segunda?
5. ¿Por qué el cursor de la bandeja lleva la fecha como texto y no como `Date`?
6. ¿Por qué se escribe en storage **antes** de la transacción de BD al abrir un mensaje, y no al revés?

<details><summary>Soluciones</summary>

1. Porque la decisión («qué mensajes son nuevos, cuándo cortar») se prueba con tablas de casos sin BD ni portal (`captura.spec.ts`, `captura-r3.spec.ts`). El procesador solo hace IO alrededor de ella. Es el mismo reparto dominio/IO del módulo 08.
2. Dos cortes: `MAX_PAGINAS_CAPTURA` (20) cuenta solo páginas **con nuevos**, así que no corta aquí; lo corta `MAX_PAGINAS_LECTURA` (500), que cuenta toda página leída, y deja `siguiente` como cursor pendiente (H-023-2-3, R-1). Una página repetida o vacía corta antes.
3. Porque, si no, un worker defectuoso podría guardar una coactiva como «no crítica» y evitar el aviso obligatorio. La BD comprueba la consistencia entre categoría, motivo y `critico` (H-023-2-9).
4. Un evento. La función bloquea el mensaje `FOR NO KEY UPDATE`, relee el estado y solo aplica si sigue sin atender. La segunda recibe 409 `atencion_cambiada` con el estado vigente y la pantalla dice «Otra persona ya cambió este mensaje.».
5. Porque `Date` de JavaScript tiene precisión de milisegundos y la BD guarda microsegundos. Con la fecha truncada, `(fecha, id) < (…)` podría repetir u omitir filas con la misma fecha.
6. Porque un archivo huérfano en storage es inofensivo (se puede limpiar), mientras que una fila que apunta a un archivo inexistente rompe la descarga. Si el `COMMIT` falla de forma ambigua, el procesador relee la fila y conserva el archivo si ya está referenciado (H-023-2-6).

</details>

## Para profundizar

- Specs del proyecto: [023 spec](../specs/023-buzones-captura/spec.md) (decisiones D-1 a D-10 y P-1 a P-10) y su `plan.md` («Desvíos ratificados»); [024 spec](../specs/024-bandeja-buzones/spec.md) (D-1 a D-14).
- Cierres: [023](../specs/023-buzones-captura/cierre.md) y [024](../specs/024-bandeja-buzones/cierre.md), con los riesgos aceptados.
- Migraciones: `0054_buzon_tablas.sql` a `0058_buzon_r2.sql` (023) y `0059_buzon_atencion.sql`, `0060_buzon_atencion_funcion.sql` (024).
- Pantallas: `apps/frontend/components/buzon/` y los textos en `apps/frontend/lib/buzon.ts`.
- `UPDATE … RETURNING` y bloqueos de fila en PostgreSQL: <https://www.postgresql.org/docs/17/explicit-locking.html#LOCKING-ROWS>
- Paginación por clave (*keyset*) frente a `OFFSET`: <https://use-the-index-luke.com/no-offset>
