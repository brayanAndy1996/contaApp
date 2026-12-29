# 25 · SIRE real: el primer adaptador que habla con SUNAT

> Módulo anterior: [24-catalogo-lupa-ventas-y-cruce-sol.md](24-catalogo-lupa-ventas-y-cruce-sol.md) · Siguiente: [26-eliminar-cliente.md](26-eliminar-cliente.md) · Índice: [00-indice.md](00-indice.md)
>
> Cubre la spec **041** (SIRE real de solo lectura: `HttpSireAuth` y `HttpSireApiClient`) y, en la sección 9, la **044** (importar el archivo real del SIRE con el mismo lector). Conviene haber leído [01](01-arquitectura-general.md), [04](04-redis.md), [05](05-bullmq-y-la-cola.md), [07](07-seguridad-cifrado-y-sesiones.md) y [11](11-ventas-y-correlatividad.md).

## Lo que aprenderás

- Qué es el patrón **puertos y adaptadores** y cómo `SIRE_CLIENT=mock|http` cambia de SUNAT falsa a SUNAT real sin tocar un procesador.
- Por qué **todo lo demás** (buzones SOL, consulta de RUC, XML, emitidos) sigue simulado.
- El camino de una descarga real: **token → exportar → ticket → consultar → descargar**.
- Cómo un **ticket pendiente** se guarda en Redis y el reintento lo retoma sin pedir otro.
- Cómo se abre un ZIP que **no es de fiar**: zip bomb, topes y estructura estricta.
- Por qué el TXT se lee **por nombre de encabezado** y nunca por posición.
- Cómo se prueba contra SUNAT sin llamar a SUNAT: servidor falso y una prueba de contrato que **tú** corres a mano.

---

## 1. El problema: probar con un banco de mentira

Hasta el módulo 24 ContApp trabajó con un SIRE **simulado**. El adaptador `MockSireApiClient` devolvía propuestas desde archivos JSON de `fixtures/`. Servía para desarrollar sin claves reales.

Pero un banco de mentira no te dice cómo responde el banco de verdad. SUNAT entrega un ZIP con un TXT de 80 columnas, tickets que tardan, errores con códigos propios. Eso hay que construirlo y probarlo.

Es como ensayar una obra con actores que leen el guion: ordena la escena, pero el día del estreno entra el público. La spec 041 es el estreno, **solo de lectura**: descarga la propuesta de compras (RCE), la de ventas (RVIE) y el registro de compras ya presentado. No escribe nada en SUNAT (eso es la spec 032).

### Puertos y adaptadores

Un **puerto** es una interfaz: «lo que ContApp necesita que alguien haga». Un **adaptador** es quien lo hace. `packages/sunat/src/puertos.ts` define el puerto y el procesador solo conoce el puerto:

```ts
export interface SireApiClient {
  descargarPropuesta(token: TokenSire, solicitud: SolicitudPropuesta): Promise<PropuestaSire>;
  descargarRegistroPresentado(token: TokenSire, solicitud: SolicitudRegistroPresentado): Promise<RegistroPresentadoSire>;
}
```

Es un enchufe de pared: no importa si detrás hay una batería (`mock`) o la red eléctrica (`http`). El procesador pide «la propuesta de ventas de 202610» y nunca sabe con quién habla.

### Elegir con una variable

El worker elige adaptador al arrancar. `apps/worker/src/adaptadores/adaptadores.module.ts:97-102` y `:149-160`:

```ts
function modoSire(env: Entorno): "mock" | "http" {
  const valor = env.SIRE_CLIENT ?? "mock";
  if (valor !== "mock" && valor !== "http")
    throw new ConfiguracionAdaptadoresError("SIRE_CLIENT no soportado", "SIRE_CLIENT");
  return valor;
}

export function sireApiClientDesdeEntorno(env: Entorno, opciones?: OpcionesSireHttp): SireApiClient {
  if (modoSire(env) !== "http") return new MockSireApiClient();
  return new HttpSireApiClient(
    opciones === undefined ? {} : { almacenTickets: new AlmacenTicketsRedis(opciones) },
  );
}
```

Cuatro reglas se leen ahí:

- **`mock` es el valor por defecto.** Sin la variable, nada sale a internet (CA-1).
- **Otro valor es un error de arranque** que nombra la variable, nunca su valor.
- **Los hosts de SUNAT no vienen del entorno.** Están fijos en `endpoints.ts`. Una variable mal puesta podría mandar el token a otro servidor.
- **`SIRE_AUTH` y `SIRE_API_CLIENT` comparten variable**: no existe un SIRE con token real y propuestas falsas.

### Por qué lo demás sigue simulado

`SIRE_CLIENT` es **la única** de las cuatro variables que admite `http`. En el mismo archivo, `soloMock` (`adaptadores.module.ts:104`) rechaza cualquier valor distinto de `mock` en `SOL_PORTAL`, `RUC_CLIENT` y `XML_PROVIDER`.

| Puerto | Variable | Hoy |
|---|---|---|
| `SireAuth` y `SireApiClient` | `SIRE_CLIENT` | `mock` o **`http`** (041) |
| `SolAuth`, `SolPortal` (buzones, PDT 621) y `SolEmitidos` (módulo 24) | `SOL_PORTAL` | solo `mock` |
| `ConsultaRuc` | `RUC_CLIENT` | solo `mock` |
| `XmlProvider` | `XML_PROVIDER` | solo `mock` |

Hay tres razones:

1. **El SIRE tiene API oficial** (OAuth y servicios web de los manuales de SUNAT). SOL no: leer buzones o emitidos exige automatizar el portal con un navegador (Playwright), que es otra spec.
2. **La fuente real del XML la entrega el equipo después** (CLAUDE.md).
3. **Un adaptador por vez.** Cada uno trae sus propios riesgos de seguridad.

Y hay una **guarda de producción** (`verificarGuardaProduccion`, `adaptadores.module.ts:248`): con `NODE_ENV=production` y algún adaptador en `mock`, el arranque **falla**, salvo `PERMITIR_ADAPTADORES_MOCK=1` (entonces avisa). Hoy, por lo dicho, producción real exige esa excepción para las tres variables que no tienen adaptador real.

## 2. El token y el transporte

### `HttpSireAuth`: pedir el pase

SUNAT usa OAuth con el flujo `password`: para darte un token pide **seis datos** (`client_id`, `client_secret`, usuario SOL con su RUC, clave SOL, `grant_type` y `scope`). `packages/sunat/src/http/sire-auth.http.ts:71-96` (recortado):

```ts
async obtenerToken(credencial: CredencialSire): Promise<TokenSire> {
  if (!GRAMATICA_CLIENT_ID.test(credencial.clientId)) throw new ErrorCredencial();
  const formulario = new URLSearchParams({
    grant_type: "password",
    scope: SCOPE_SIRE,
    client_id: credencial.clientId,
    client_secret: credencial.clientSecret,
    username: `${credencial.ruc}${credencial.usuarioSol}`,
    password: credencial.claveSol,
  });
  const r = await pedir({ url: armarUrl(this.origen, rutaToken(credencial.clientId)), metodo: "POST", /* … */ });
  const t = esquemaToken.safeParse(parsearJson(r.cuerpo));
  if (!t.success) throw new ErrorPortalSire("respuesta_inesperada");
  const expiraEn = new Date(this.ahora().getTime() + t.data.expires_in * 1000);
  return { token: t.data.access_token, expiraEn };
}
```

Tres cuidados:

- **`client_id` se valida antes de ir a la URL** (`[A-Za-z0-9-]{1,64}`): va dentro de la ruta y un valor con `/` o `..` cambiaría de endpoint. Si no cumple, `ErrorCredencial` **sin llamar**.
- **Los secretos solo viajan en el cuerpo del formulario**, al host de seguridad. El token solo viaja en la cabecera `Authorization` al host del SIRE. Nunca al revés (CA-12).
- **`expires_in` está acotado** a 1..86.400 segundos enteros. Un valor como `1e13` dejaría una fecha inválida (hallazgo H-041-1-2, sección 7).

`HttpSireAuth` **no guarda el token**. La caché es del worker (spec 008, módulo 04): cifra el token en Redis y lo reutiliza. Si la API responde 401, `conToken` lo renueva **una sola vez** y, si vuelve a fallar, convierte el rechazo en `ErrorCredencial` (`apps/worker/src/trabajos/token-sire/cache-token.ts:82-98`).

### `pedir`: una sola puerta HTTP

Toda petición pasa por `pedir` (`packages/sunat/src/http/transporte.ts:43`). Sus reglas:

- **Timeout por petición** con `AbortSignal.timeout`: 10 s para token, exportar y ticket; 60 s para descargar.
- **Sin redirecciones** (`redirect: "manual"`): un 3xx es un cambio del portal, no se sigue.
- **Tope de bytes contado al leer**, no por `Content-Length`: 1 MiB para JSON y 32 MiB para el ZIP. Al pasarse, cancela el flujo.
- **Sin logger.** Los errores llevan mensaje fijo y un `detalle` literal: nunca la URL, las cabeceras, el cuerpo ni la causa original, que pueden contener un secreto.

### Mapeo de errores HTTP

`errorDeEstado` (`transporte.ts:76`) traduce el estado HTTP a las **cuatro clases de error** de 009 (módulo 05), que deciden si el trabajo se reintenta:

| Respuesta de SUNAT | Error | Efecto en el worker |
|---|---|---|
| Token: 400 o 401 | `ErrorCredencial` | Sin reintento; el motivo es `credencial_invalida` |
| API: 401 | `TokenRechazadoError` | La caché renueva el token **una vez** |
| API: 403 | `ErrorCredencial` | Sin reintento |
| API: 422 | `ErrorDatos` | Sin reintento |
| 429, 5xx, timeout, red cortada | `ErrorTransitorioSire` | **Se reintenta** |
| 404 al descargar el archivo | `ErrorTransitorioSire` | Se reintenta (el archivo aún no está listo) |
| 404 en cualquier otra llamada | `ErrorPortalSire` | Sin reintento: el portal cambió |
| 3xx, cuerpo que no cumple el esquema | `ErrorPortalSire` | Sin reintento; alerta |

El 404 distinto según el paso es el hallazgo H-2 de la revisión final: antes era transitorio en todos y un portal que cambiaba una ruta se reintentaba para siempre.

## 3. El camino de una descarga

Las URL base de `packages/sunat/src/http/endpoints.ts`, con los mismos parámetros que se probaron en Postman:

| Paso | Qué hace |
|---|---|
| 1. **Exportar** | `GET …/rce/propuesta/…/exportacioncomprobantepropuesta` (compras) o `…/rvie/propuesta/…/exportapropuesta` (ventas). Responde un `numTicket`, **no datos** |
| 2. **Consultar ticket** | `GET …/consultaestadotickets` con ese `numTicket` |
| 3. **Descargar** | `GET …/archivoreporte` con el nombre del archivo; devuelve un ZIP |
| 4. **Leer** | ZIP → TXT → filas del puerto |

SUNAT no entrega la propuesta de golpe: arma el archivo en segundo plano y te da un **comprobante de pedido**, el ticket. Como pedir un certificado en ventanilla: «vuelva en un rato con este número».

### Una función por paso

`descargarPropuesta` (`sire-api-client.http.ts:105-124`, recortado):

```ts
const ticket = await this.obtenerTicketListo(token, () => this.exportar(token, url, inicio), periodo, clave, inicio);
propuesta = libro === "compras"
  ? { libro, periodo, filas: await this.leerPartes(token, libro, ticket, inicio, (txt) => mapearCompras(txt, contexto)) }
  : { libro, periodo, filas: await this.leerPartes(token, libro, ticket, inicio, (txt) => mapearVentas(txt, contexto)) };
```

Dos validaciones previas: RUC de 11 dígitos y periodo `AAAAMM` con mes 01-12; si no, `ErrorDatos` antes de pedir nada.

### Los estados del ticket

`interpretarConsultaTicket` (`packages/sunat/src/http/ticket.ts:42`) es **pura** y decide con el `codEstadoProceso`:

| Estado | Significa | Qué hace ContApp |
|---|---|---|
| 01, 02, 05 | Pendiente | Espera y vuelve a consultar |
| 04, 06 | Listo | Descarga las partes |
| 03 | Con errores | `ErrorDatos` `ticket_con_errores` |
| Otro | Desconocido | `ErrorPortal` `estado_desconocido` |

El registro del ticket se busca por **`numTicket` exacto**, nunca por «el primero de la lista» (CA-8). Si SUNAT lista otros tickets y el tuyo no aparece, no se asume que el primero sea el tuyo: se lanza `respuesta_ajena`. Tomar el primero sería descargar la propuesta de **otro contribuyente**.

### Esperas y presupuesto

La espera es corta y creciente: 0,5 / 1 / 2 / 4 s, y luego 4 s, hasta **20 s** (`planEsperaTicket`, `ticket.ts:82`). La operación completa tiene un **presupuesto de 90 s**. Cada petición usa `min(timeout del paso, tiempo restante)`; sin presupuesto, `ErrorTransitorioSire("timeout")` **sin hacer la petición** (`timeoutPaso`, `sire-api-client.http.ts:337`).

Sin ese recorte una operación podía tardar 150 s (H-041-2-5).

### Varias partes

El campo `archivoReporte` puede traer **varios ZIP**. Se descargan **de uno en uno**, en el orden del ticket: cada parte se baja, se valida y se suelta antes de pedir la siguiente. Al primer error se corta. Si el encabezado de una parte difiere del de la primera, `ErrorPortal` `encabezado`.

### El registro presentado

La spec 025 (historial de reglas) necesita el **registro de compras ya presentado**. Es el servicio 5.51 del manual. Después de probarlo con datos reales de dos RUC se fijó su forma (`endpoints.ts:37-66`):

- `codProceso` es **70 fijo**: con 00, 01 o 02, SUNAT responde 422 `cod` 1026.
- `codMoneda` es **obligatorio** (sin él, 422 `cod` 1061), pero **no filtra**: con `PEN` llegan todas las monedas, cada fila con la suya.
- Una sola solicitud y un solo ticket por periodo.

Si SUNAT responde 422 `cod` 1070, es «sin datos»: `ErrorDatosSire("sin_datos")`, y 025 cuenta ese periodo como «sin registro» y sigue. Con otro `cod`, es `solicitud_rechazada` y el error lleva **solo los códigos numéricos**, nunca el `msg`: el mensaje de SUNAT podría contener datos del contribuyente.

## 4. Tickets reanudables en Redis

### El problema

Si el ticket tarda más de 20 s, el trabajo termina con `ErrorTransitorioSire("ticket_pendiente")`. El ejecutor (módulo 05) lo reintenta más tarde. Si el reintento **exporta de nuevo**, SUNAT crea otro ticket y otro archivo: se acumulan pedidos y el siguiente sigue sin estar listo.

La solución (P-4 c): **guardar el número de ticket** y retomarlo.

```ts
export interface AlmacenTicketsSire {
  leer(clave: string): Promise<string | null>;
  guardar(clave: string, numTicket: string, ttlMs: number): Promise<void>;
  borrar(clave: string): Promise<void>;
}
```

Es otro puerto. El adaptador del worker, `AlmacenTicketsRedis` (`apps/worker/src/trabajos/token-sire/almacen-tickets-redis.ts:18`), usa `SET … PX` con **TTL de 1 hora**. El valor es **solo el número de ticket**: no es un secreto ni lleva token.

### La clave

`{estudio}:{cliente}:{libro}:{periodo}:{operación}`, con operación `propuesta` o `registro`. En Redis queda como `sire:ticket:…` (`packages/queue/src/claves.ts:84`). La clave incluye **estudio y cliente**: dos clientes con el mismo periodo nunca comparten ticket. `AlmacenTicketsRedis` exige **exactamente cinco partes** y rechaza otras (`claveRedis`, línea 48).

### Cuándo se guarda y se borra

Se afinó en la ronda 2 (sección 7), y quedó así:

- Se **guarda una sola vez, justo después de exportar**, antes de esperar.
- Se **borra** solo cuando todas las partes ya se validaron, o ante un error **permanente** (estado 03, estado desconocido, cualquier `ErrorPortalSire` o `ErrorDatosSire`).
- Se **conserva** ante un error **transitorio** (`ticket_pendiente`, red, timeout, servidor) o un token rechazado: el próximo intento lo retoma.
- Si SUNAT ya no lista un ticket guardado, se borra y se exporta **una vez más** en ese intento.

Sin almacén (`almacenTickets` ausente), el cliente cae a «exportar de nuevo en cada reintento»: sigue funcionando, solo con más pedidos.

## 5. El lector seguro de ZIP

### El problema: una zip bomb

Un archivo ZIP puede declarar 100 bytes comprimidos y esconder 4 GB descomprimidos. Si lo abres sin cuidado, la memoria del worker se acaba y **cae el proceso que atiende a todos los estudios**. Es una **zip bomb**.

El ZIP llega de un servidor que **no controlas**. `zip-seguro.ts` trata todo lo que contiene como hostil. No usa una librería: lee la estructura a mano con `node:zlib` (el plan hablaba de `fflate`; el cierre registra el cambio).

### Qué se exige

`packages/sunat/src/http/zip-seguro.ts:92-105` es la entrada, y la cabecera del archivo (líneas 1-22) resume el contrato:

| Regla | Valor |
|---|---|
| ZIP comprimido | ≤ **32 MiB** |
| Descomprimido por parte | ≤ **64 MiB** |
| Descomprimido acumulado entre partes | ≤ **256 MiB** (decisión del usuario, 2026-11-27) |
| Razón descomprimido / comprimido | ≤ **200 : 1** |
| Entradas en el directorio central | ≤ **8** |
| Entradas con datos | **exactamente una**, y `.txt` |
| Nombres | solo `[A-Za-z0-9._-]`, a lo sumo una carpeta, sin `..` ni reservados de Windows |
| Cifrado, ZIP64, discos partidos | **rechazados** |

Además, el archivo debe ser **contiguo**: sin huecos, sin entradas solapadas, un único registro final (EOCD) y nada después. Cada cabecera local debe **coincidir** con la del directorio central (nombre, método, tamaños y CRC).

Se acepta el prefijo `PK\x07\x08`, que lleva el ZIP real de SUNAT. Los ZIP reales traen 3 entradas: una carpeta, un archivo vacío y el `.txt`.

### Inflar con un tope de memoria

`inflar` (`zip-seguro.ts:347-366`, recortado):

```ts
const limite = Math.min(e.descomprimido, e.tope, RAZON_MAX_ZIP * datos.length);
// …
const r = inflateRawSync(datos, { info: true, maxOutputLength: Math.max(1, limite), chunkSize: TROZO_INFLATE });
// …
if (consumidos !== datos.length || salida.length !== e.descomprimido || salida.length > limite) throw invalido();
```

`maxOutputLength` **corta el motor** apenas produce más de lo permitido: una bomba de 1 GiB nunca llega a la memoria. Luego se exige que el flujo consuma **exactamente** lo declarado y produzca **exactamente** lo declarado. Eso cierra una trampa: basura detrás del bloque final del deflate, que escaparía a la razón 200:1 (H-041-3-1).

Al final se compara el **CRC-32**. Todo rechazo es `ErrorPortalSire("zip_invalido")` con mensaje fijo: ni el nombre de una entrada ni un solo byte.

## 6. El TXT por nombre de encabezado

### Por posición se rompe

La propuesta de compras trae **80 columnas**, la de ventas **40**. Si el código dijera «el monto está en la columna 24», el día que SUNAT inserte una columna, cada monto se desplazaría **sin error**: el IGV quedaría en el lugar de la base y nadie lo notaría en una grilla. Es el riesgo (3) de la spec: un desplazamiento no se ve.

Por eso las columnas se buscan **por nombre**. `indicesPorEncabezado` (`txt/encabezados.ts:16`) normaliza cada nombre (quita BOM, normaliza Unicode, colapsa espacios, minúsculas) y exige:

- Toda columna **requerida** presente y **sin repetir**, o `ErrorPortalSire("encabezado")`.
- Las columnas **extra** se ignoran: si SUNAT agrega una, no pasa nada.
- Columnas **permutadas** dan el mismo resultado.

Se eligió `ErrorPortal` y no `ErrorDatos` (P-1). Con `ErrorDatos`, la spec 025 habría tomado cada periodo como «sin datos» y **ocultado** el cambio. Con `ErrorPortal` no se reintenta y dispara la alerta de que SUNAT cambió de forma.

Los nombres tienen detalles reales que se respetaron: `Apellidos Nombres/ Razón  Social` lleva **doble espacio** en compras. En ventas, el BOM UTF-8 va delante de `Ruc` y la razón social no lleva tilde.

### Leer el TXT

`leerTxt` (`txt/leer-txt.ts:16`) es estricto: UTF-8 **sin adivinar** (otro formato es `ErrorPortal` `codificacion`), separador `|`, `\n` o `\r\n`, y acepta una celda vacía de más (el `|` final de cada fila). Cualquier otra cantidad de celdas es `fila_invalida`.

### Mapear a filas del puerto

`mapearCompras` y `mapearVentas` convierten celdas en `FilaPropuestaSire` y `FilaVentaSire`, las mismas que ya producía el mock. Por eso procesadores y persistidores **no cambian**. Las reglas de valores (`txt/valores.ts`):

- **Montos con `Money`**, nunca `number` (módulo 08). La gramática es `^-?\d{1,12}(\.\d{1,2})?$`; si no cumple, `fila_invalida`. **Nunca se redondea**: un monto con tres decimales es un error, no un 0.05 de menos.
- **Ventas** acepta `500` y `1837.5` y los entrega como `500.00` y `1837.50`.
- **Fechas** `dd/mm/aaaa` con calendario real, entregadas como `aaaa-mm-dd`.
- **Tipo de cambio** solo cuando la moneda es USD.
- **Consumidor final** en ventas: documento vacío pasa a `-`, igual que en 013 (módulo 11).
- **Recortes de espacios**: solo espacio y tabulador ASCII. Un NBSP detrás del monto (`500 `) lo rechaza la gramática (H-041-1-3).
- **Proveedor y contribuyente**: el RUC de la fila debe ser el pedido y el periodo también. Una fila de otro RUC o periodo hace que **no se devuelva ninguna** (`respuesta_ajena`).

### Lo que el modelo no tiene

La propuesta real traía columnas **sin equivalente**: exportación, descuentos, IVAP, FOB y operaciones gratuitas en ventas; `IMB` y rango final en compras (P-2). Había tres opciones, y se tomó la primera: con un valor distinto de cero, la descarga **falla** con `ErrorDatos` `columna_no_soportada`. Sumarlas a «otros» o ignorarlas cambiaría el sentido tributario de un monto.

La 060 amplió el modelo de **ventas** ([módulo 11](11-ventas-y-correlatividad.md), sección 10): ahora se leen exportación, descuentos, IVAP, FOB y gratuitas. Siguen frenando todo dos casos: en ventas, el rango final (`rango_no_soportado`, con su propio motivo); en **compras**, `IMB` y el rango final (`columna_no_soportada`, y al importar la respuesta `422` dice cuál de las dos columnas es).

Todo se valida **antes** de devolver filas: un error no deja filas a medias, igual que en 013.

## 7. Servidor falso y prueba de contrato

### Un SUNAT de bolsillo

`packages/sunat/src/http/pruebas/servidor-sire-falso.ts` levanta un servidor `node:http` en `127.0.0.1` con puerto efímero. Se le **guionan** respuestas por ruta:

```ts
const srv = await iniciarServidorSireFalso();
const urlsDePrueba = { seguridad: srv.origen, sire: srv.origen };
srv.guionar("GET", /consultaestadotickets/, { json: { registros: [/* … */] } });
```

Puede responder JSON, texto o bytes, **colgarse**, **cortar el socket** (simula `ECONNRESET`) o repetir un byte millones de veces sin gastar memoria. Guarda un **log de peticiones**, útil para comprobar que un secreto solo llegó a **su** host.

La única forma de apuntar el cliente a ese servidor es `urlsDePrueba`, **por constructor**. Ninguna variable de entorno lo permite: así producción jamás se desvía por un error de configuración.

Los fixtures son **sintéticos** y se arman con el **encabezado real**: `fixtures/sire/http/compras-propuesta-202610.txt` tiene 80 columnas y `ventas-propuesta-202610.txt`, 40. Las filas usan el RUC de prueba `20700000002`. No hay una sola fila real en el repositorio.

### La prueba que corres tú

Hay cosas que solo SUNAT sabe: ¿el encabezado real sigue igual?, ¿cómo llega una nota de crédito? Para eso existe `sire.contrato.spec.ts` (CA-15). Es una prueba **manual**, **apagada por defecto**:

- **Excluida** de `test`, `test:int` y del CI. `vitest.config.mts:4-31` solo la incluye con `--mode contrato` **y** `SIRE_CONTRATO=1`; sin ellos, `include` queda vacío y no corre nada. Una prueba normal comprueba esa exclusión.
- **Solo lectura**: un POST del token y GETs. Nunca escribe en SUNAT.
- **Imprime formas, no valores**: cantidad de columnas, si el encabezado coincide, estados del ticket vistos, tiempos. **Nunca** filas, montos, RUC, tickets ni tokens.
- Cuatro casos: token, compras, ventas y registro presentado. El fallo de uno no impide los demás.

Se usa así (con tus credenciales en variables `SIRE_CONTRATO_*`, en tu máquina):

```bash
SIRE_CONTRATO=1 SIRE_CONTRATO_PERIODO=202510 pnpm --filter @contapp/sunat test:contrato
```

El usuario la corrió el 2026-11-28 con **dos RUC reales**, y resultó **favorable**: token de 3.600 s, propuestas de 80 y 40 columnas con el encabezado igual al sintético, y registro 5.51 con un ZIP de tres entradas legible. Esa corrida también resolvió tres preguntas abiertas: la forma del registro (P-3), las notas de crédito negativas, USD con tipo de cambio y boletas sin documento (P-5) y que bastaba UTF-8 estricto (P-6).

> **Lo que no se verificó.** Las **notas de débito** no aparecieron en esos datos: su forma real queda sin confirmar (nota futura [real] del cierre).

## 8. Lo que enseñaron los hallazgos

041 es de riesgo **A** y pasó **tres rondas adversariales** y una revisión final: 3 + 8 + 8 hallazgos y 3 de la revisión, todos corregidos (`docs/specs/HALLAZGOS.md`). Cinco merecen quedarse.

### H-041-2-1 a 2-3: el ticket que se perdía (media)

La versión inicial guardaba el ticket **solo si quedaba pendiente**. Tras un 401, un 503 o un reset de conexión, el ticket recién exportado se perdía y el reintento exportaba otro (H-041-2-1). Además se borraba **al quedar listo, antes de bajar las partes** (H-041-2-2), y un ticket guardado que SUNAT ya no listaba daba un `respuesta_ajena` **permanente** en vez de exportar de nuevo (H-041-2-3).

La regla actual (sección 4) sale de ahí: guardar de inmediato, borrar solo al terminar o ante error permanente, y re-exportar una vez si el guardado desapareció.

**Lección:** un estado que ayuda a **reintentar** debe vivir **mientras exista el riesgo de reintento**, no hasta el primer éxito parcial.

### H-041-2-4: dos operaciones, una clave (media, latente)

La clave no llevaba `:operación`. La propuesta de compras y el registro presentado (P-3) habrían **compartido ticket** y cada uno habría leído el archivo del otro. Estaba **latente**: P-3 aún no existía cuando se encontró. Hoy la clave tiene cinco partes y `AlmacenTicketsRedis` rechaza cuatro o seis.

**Lección:** una clave de caché debe incluir **todo** lo que distingue al dato, también lo que aún no existe.

### H-041-2-6 y 2-7: la memoria no tenía techo (media)

El cliente retenía **todas** las partes antes de validar la primera, y el tope de 64 MiB era **por ZIP**, no total: tres ZIP podían sumar 192 MiB, pese a lo que decía CA-10. Se corrigió procesando de una parte por vez y fijando el tope acumulado (256 MiB, decisión del usuario).

**Lección:** un límite «por pieza» no es un límite del conjunto. Pregunta siempre cuántas piezas puede haber.

### H-041-3-1 a 3-8: el ZIP bien portado pero mal cerrado (media y baja)

La ronda 3 se dedicó solo al ZIP y encontró ocho brechas: basura detrás del bloque final que evade la razón 200:1 (3-1), datos ocultos en una entrada vacía (3-2), cabecera local con otro tamaño o CRC (3-3), bytes antepuestos (3-4), huecos (3-5), entradas solapadas (3-6), barras Unicode y nombres reservados (3-7) y varios EOCD (3-8). Todas se cerraron con la regla de **archivo contiguo**: cada byte pertenece a algo declarado.

**Lección:** al parsear un formato hostil, no basta con «leer lo que necesito». Hay que **reclamar todos los bytes**: lo que nadie reclama es donde se esconde un ataque.

### H-1 de la revisión final: el periodo que desapareció (media)

En `importar-historial`, todo `ErrorDatos` contaba como «periodo sin datos». Con una fila de otro periodo o un monto ilegible, el trabajo terminaba `completado` y el periodo quedaba **vacío sin avisar**. Hoy solo `sin_datos` es «sin registro»; el resto es un error visible.

**Lección:** «no hay nada» y «no pude leerlo» son cosas distintas. Mezclarlas esconde errores bajo una respuesta tranquila.

## 9. El mismo lector para importar (spec 044)

La 041 descarga la propuesta con la API. El contador, además, puede bajar **el mismo archivo** del portal SIRE y subirlo a ContApp en «Importar propuesta», en ventas y en compras (guías [07](../guia/07-ventas.md) y [08](../guia/08-compras.md)). Antes, ventas solo entendía un CSV provisional de la 013 y compras no importaba nada. La 044 no escribe otro lector: **reutiliza el de las secciones 5 y 6**.

### Un paquete nuevo, `packages/sire-archivo`

El lector (ZIP seguro, `leerTxt`, encabezados, valores, `mapearCompras` y `mapearVentas`) se **movió sin cambiar su lógica** de `packages/sunat` a `packages/sire-archivo`. `packages/sunat` lo reexporta, así que la descarga de la 041 no se entera. El motivo es una regla de arquitectura: el backend recibe el archivo y necesita leerlo, pero **nunca importa `packages/sunat`** (03-arquitectura; la regla vive en `tests/limites`).

¿Por qué no en `packages/domain`, que es puro y lo importa todo el mundo? Porque `domain` no puede tocar el sistema: la regla de la spec 010 (CA-12) le prohíbe `node:*`, `Buffer` y `TextDecoder`, y el lector usa `node:zlib` para inflar el ZIP y `TextDecoder` para decodificar el TXT. Que sea «cálculo» no basta: el lenguaje y las APIs que usa lo sacan de `domain`. Se prefirió un paquete propio (decisión P-1 = b) antes que aflojar la regla.

### `detectarFormato`

El usuario puede subir cualquier cosa. `detectarFormato(bytes)` decide qué es: `sire-ventas`, `sire-compras`, `zip-sire`, `xlsx` o `texto` (el provisional). Mira solo los **primeros bytes y el encabezado** (saltando el BOM y las líneas vacías, como `leerTxt`) y **nunca adivina la codificación**: un TXT en latin1 o UTF-16 se rechaza con `archivo_invalido` y un mensaje claro, en vez de caer en el formato provisional.

### Topes de importación

Los de la 041 más uno propio: **8 MB** de cuerpo, **16 MiB** descomprimidos (`TOPE_IMPORTACION_DESCOMPRIMIDO`, solo al importar: la descarga conserva sus 64 MiB) y **20.000 filas** (`TOPE_FILAS_IMPORTACION`). `superaFilasTxt` los comprueba sobre los bytes **antes** de partir el TXT en celdas.

### El trabajo `sire.propuesta.importar`

En compras, «Confirmar importación» no guarda: el backend deja el archivo en `importaciones/{estudio}/{cliente}/{uuid}` del almacenamiento y encola `sire.propuesta.importar`. El procesador del worker (`apps/worker/src/trabajos/procesadores/importar-propuesta.ts`) lo lee con `leerArchivoCompras` (la **misma función** que la vista previa, para que lo que ella acepta no falle después) y lo entrega a `persistirPropuesta`, **el mismo persistidor de la descarga**, con `fuente = "importacion"`. Reglas del motor, reglas aprendidas, gastos no deducibles y obtención de XML salen gratis: hay un solo camino. El archivo se borra al terminar, al fallar, al cancelar y al eliminar el cliente (037).

### Los hallazgos como lección

- **H-044-1-1 (alta).** El tope de 20.000 filas se comprobaba **después** de decodificar, partir y mapear todo. Un ZIP de menos de 8 MB que se expande a ~60 MiB y ~238.000 filas subía ~530 MiB de memoria por petición. Se corrigió contando filas sobre los bytes antes de parsear.
- **H-044-2-1 (alta).** La corrección anterior **contaba líneas**, no celdas. Con las filas separadas solo por `\r` el archivo era «una línea» enorme y, al partirla por `|`, se creaban ~10 millones de celdas (+518 MiB). La segunda ronda reabrió el hallazgo. Hoy `superaFilasTxt` acota también las celdas que crearía `leerTxt`.

**Lección:** un tope debe medir **lo que consume el recurso** (aquí, celdas) y ejecutarse **antes del trabajo caro**. Medir un sustituto (líneas) deja la misma puerta abierta con otro disfraz, y por eso una corrección de seguridad merece otra ronda adversarial.

## Práctica

**A. Pruebas del adaptador** (no necesitan PostgreSQL ni Redis):

```bash
pnpm --filter @contapp/sunat exec vitest run src/http/zip-seguro.spec.ts src/http/ticket.spec.ts src/http/sire-auth.http.spec.ts src/http/txt
#  Test Files  7 passed (7)
#       Tests  316 passed (316)
```

**B. Flujo completo contra el servidor falso, con la ronda del ZIP:**

```bash
pnpm --filter @contapp/sunat exec vitest run src/http/sire-api-client.http.spec.ts src/http/registro-presentado.http.spec.ts src/http/pruebas/servidor-sire-falso.spec.ts src/http/ronda3.adv.spec.ts
#  Test Files  4 passed (4)
#       Tests  184 passed (184)
```

**C. La prueba de contrato está apagada por defecto:**

```bash
pnpm --filter @contapp/sunat test:contrato
#  No test files found, exiting with code 0
```

Sin `SIRE_CONTRATO=1`, el script no encuentra ningún archivo y termina bien. Eso es lo esperado.

**D. El encabezado real, sin datos reales:**

```bash
head -1 fixtures/sire/http/compras-propuesta-202610.txt | tr '|' '\n' | wc -l   # 80
head -1 fixtures/sire/http/ventas-propuesta-202610.txt | tr '|' '\n' | wc -l    # 40
```

**E. Variable y ejecución real** (con la app levantada; **no se ejecutó al escribir este módulo**): arranca el worker con `SIRE_CLIENT=http` y credenciales SIRE reales cargadas en un cliente (módulo 07). Descarga un periodo pasado desde la pantalla de ventas. <!-- VERIFICAR: la pantalla y los pasos exactos para lanzar una descarga real desde la UI con SIRE_CLIENT=http, y que el worker lea el client_id/client_secret de la credencial del cliente; no se levantó la app -->

## Impacto en ContApp

- La descarga ya no depende de archivos de ejemplo: con `SIRE_CLIENT=http`, el contador trae la propuesta **real** de cada cliente.
- Un cambio del portal (columna nueva, estado raro, ZIP extraño) es una **alerta clara**, no montos corridos en silencio.
- Un ticket lento no genera pedidos duplicados: el reintento retoma el mismo.
- Ningún secreto (clave SOL, `client_secret`, token) aparece en errores, logs, resultados ni en Redis (CA-12).
- El cambio fue **aislado**: no se tocó un procesador, un persistidor ni una pantalla. Esa es la ganancia del patrón puertos y adaptadores.

## Errores comunes

- **«Puse `SIRE_CLIENT=http` y las demás conexiones también se hicieron reales.»** No: cada variable es independiente y las demás solo admiten `mock`.
- **«Quiero apuntar el cliente HTTP a mi servidor de pruebas con una variable.»** No existe esa variable a propósito. Se usa `urlsDePrueba` en el constructor, solo en pruebas.
- **«El encabezado cambió y ahora el periodo sale “sin datos”.»** No: un encabezado distinto es `ErrorPortal` `encabezado`, no `sin_datos`. Mira el `detalle` del error del trabajo.
- **«Quiero leer la columna por posición, es más rápido.»** Es más rápido hasta el día que SUNAT inserte una columna. Entonces desplaza montos sin error.
- **«El trabajo de compras falla con `columna_no_soportada`.»** La propuesta trae `IMB` o un rango final con valor. Es intencional (P-2): hace falta una spec que amplíe el modelo.
- **«La descarga de ventas falla con `rango_no_soportado`.»** Trae comprobantes agrupados por rango. No se reintenta: volver a descargar no cambia nada.

## Ejercicios

1. ¿Por qué `SIRE_AUTH` y `SIRE_API_CLIENT` comparten la variable `SIRE_CLIENT` en vez de tener una cada uno?
2. SUNAT responde 404 al descargar el archivo de un ticket listo. ¿Se reintenta? ¿Y si responde 404 al exportar?
3. ¿Qué pasa si la lista de tickets no incluye el `numTicket` que pediste, pero sí otro distinto?
4. Un ZIP declara 1 KiB comprimidos y 1 GiB descomprimidos. ¿Qué regla lo rechaza y antes de qué paso?
5. ¿Por qué el ticket se guarda **justo después** de exportar y no al quedar pendiente?
6. Una fila de compras trae `IMB` = `120.00`. ¿Qué ocurre y por qué no se suma a «otros»?

<details><summary>Solución</summary>

1. Porque un token real sirve solo para la API real. Con un SIRE de mentira detrás de un token de verdad, o al revés, se mezclaría una credencial sin que quede claro adónde viaja.
2. Al **descargar**, sí: es `ErrorTransitorioSire("servidor")` porque el archivo puede no estar listo. Al exportar es `ErrorPortalSire`, sin reintento: la ruta cambió (H-2 de la revisión final, `transporte.ts:76`).
3. `ErrorDatosSire("respuesta_ajena")`. No se toma «el primero de la lista» porque podría ser el ticket de otro contribuyente. Si algún registro no tiene `numTicket` legible, se lanza `respuesta_inesperada`.
4. La razón 200:1 (1 GiB / 1 KiB es mucho más) y el tope de 64 MiB. Se rechaza al leer el directorio central, **antes** de inflar nada: ninguna memoria se reserva (`zip-seguro.ts:149-186`).
5. Porque tras un 401, un 503 o un reset el ticket recién creado no quedaría pendiente y se perdería: el reintento exportaría otro (H-041-2-1).
6. La descarga falla con `ErrorDatosSire("columna_no_soportada")`. Sumarlo a «otros» cambiaría su sentido tributario y el modelo de compras no sabe representarlo. Hace falta una spec que lo amplíe (P-2). En ventas, en cambio, la exportación ya tiene su columna desde la 060.

</details>

## Para profundizar

- Specs: [041 spec](../specs/041-sire-real-lectura/spec.md), su `plan.md` (endpoints, decisiones de las tres rondas y P-3) y `resultados.md` (CA a evidencia). Para la sección 9: [044 spec](../specs/044-importar-archivo-sire/spec.md) y su `resultados.md` (rondas adversariales, H-044-1-1 y H-044-2-1).
- `docs/specs/HALLAZGOS.md`: filas de `041-sire-real-lectura`.
- `docs/03-arquitectura.md` §3 (puertos y adaptadores) y `tools/sire-postman/README.md` (cómo explorar el SIRE a mano, solo lectura).
- Código: `packages/sunat/src/http/` (adaptadores), `packages/sunat/src/puertos.ts` (puertos) y `apps/worker/src/adaptadores/adaptadores.module.ts` (selección por entorno).
- Zip bombs: <https://es.wikipedia.org/wiki/Bomba_zip>
- OAuth 2.0, flujo con contraseña: <https://www.rfc-editor.org/rfc/rfc6749#section-4.3>
