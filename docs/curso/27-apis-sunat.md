# 27 · Las APIs de SUNAT: qué son y cómo se conectan a ContApp

> Módulo anterior: [26-eliminar-cliente.md](26-eliminar-cliente.md) · Índice: [00-indice.md](00-indice.md)
>
> Cubre la spec **041** (SIRE real de solo lectura) y la investigación `docs/investigacion/conexiones-sol.md`, que todavía no es una spec. Conviene haber leído [01](01-arquitectura-general.md) (puertos y adaptadores), [05](05-bullmq-y-la-cola.md) (cola y reintentos) y [07](07-seguridad-cifrado-y-sesiones.md) (cifrado de credenciales).
>
> **Relación con el [25 · SIRE real](25-sire-real.md):** el 25 explica a fondo el adaptador del SIRE (transporte, ZIP seguro, hallazgos). Este módulo da la vista de conjunto: todas las «ventanillas» de SUNAT, qué puerto usaría cada una y lo que encontró la investigación. Si ya leíste el 25, puedes saltar de §3 a §4.

## Lo que aprenderás

- Qué «ventanillas» tiene SUNAT para un sistema (API REST, servicio SOAP, archivo público y portal SOL) y cuál usa ContApp para cada cosa.
- Cómo funciona la **API del SIRE**: token OAuth, exportar → ticket → esperar → descargar ZIP → leer TXT.
- Cómo esa API entra en la app sin que el resto del código lo note: puertos, adaptadores, variables `*_CLIENT`, la caché del token y el almacén de tickets.
- Qué otros servicios oficiales se investigaron (Consulta Integrada de CPE, padrón reducido, nuevos servicios del SIRE) y para qué servirían.
- Por qué el buzón SOL no tiene API, qué riesgos tiene automatizar el portal y cómo se prueba todo sin tocar datos reales.

## 1. La idea: SUNAT tiene varias ventanillas

Piensa en SUNAT como una oficina con varias ventanillas. Una persona (el contador) entra por la puerta principal: el **portal SOL**, con su RUC, usuario y clave. Un sistema no debería hacer cola en esa puerta: SUNAT le abre **ventanillas para sistemas** con reglas escritas en un manual.

| Ventanilla | Qué es | Cómo se entra | Ejemplo | ¿La usa ContApp? |
|---|---|---|---|---|
| **API REST** | Direcciones HTTPS que responden JSON o archivos, con un manual oficial | Token OAuth con *credenciales de API* (client_id y client_secret) | API del **SIRE** (`api-sire.sunat.gob.pe`) | **Sí** (spec 041) |
| **API REST sin clave SOL** | Igual, pero solo con credenciales de API | Token `client_credentials` | **Consulta Integrada de CPE** (validez de un comprobante) | Investigada; hay una colección de Postman |
| **Servicio SOAP** | Servicio web XML más antiguo | Usuario SOL en la cabecera WS-Security | `billConsultService` (CDR y estado de envío del emisor) | No |
| **Archivo público** | Un ZIP que SUNAT publica para descargar | Ninguna | **Padrón reducido del RUC** (~396 MB, diario) | Investigado (propuesto para `ConsultaRuc`) |
| **Portal SOL** | Páginas web hechas para personas | Usuario y clave SOL en un formulario | Buzón electrónico, declaraciones, consulta de comprobantes | Hoy solo simulado (`mock`) |

La regla práctica es: **si hay ventanilla para sistemas, se usa esa**. Tiene contrato (manual), errores con código y no cambia de forma sin aviso. El portal es el último recurso: cambia de diseño cuando SUNAT quiere, puede pedir captcha y no tiene manual.

## 2. Cinco conceptos antes de empezar

| Concepto | En una frase | Analogía contable |
|---|---|---|
| **Credenciales de API** | `client_id` + `client_secret` que el contribuyente genera en Menú SOL › *Credenciales de API SUNAT*, **una por aplicación** (SIRE, CPE…) | El carné de acceso a una ventanilla concreta, no a todo el edificio |
| **Token OAuth** | Texto temporal (≈1 h) que se obtiene con las credenciales y se envía en cada petición como `Authorization: Bearer …` | El ticket de atención: sirve un rato y para una ventanilla |
| **`grant_type` y `scope`** | `password` = credenciales de API **más** usuario y clave SOL (SIRE); `client_credentials` = solo credenciales de API (Consulta Integrada). El `scope` dice a qué API sirve el token | «Atención con DNI» frente a «atención con carné de empresa» |
| **Ticket asincrónico** | Para archivos grandes, SUNAT no responde con los datos: entrega un número de ticket, lo prepara en segundo plano y luego se descarga | Dejas el pedido de copias certificadas y vuelves a recogerlas |
| **Puerto y adaptador** | El puerto dice *qué* necesita ContApp (`descargarPropuesta`); el adaptador dice *cómo* (mock o HTTP real) | El procedimiento interno («traer la propuesta») frente a quién lo ejecuta (practicante o sistema) |

## 3. La API del SIRE: la única conexión real hoy

El SIRE (Sistema Integrado de Registros Electrónicos) reemplaza a los libros electrónicos de compras y ventas. Tiene dos manuales: **Compras RCE** (libro `080000`) y **Ventas RVIE** (libro `140000`). ContApp solo **lee**; los servicios que escriben (aceptar, reemplazar, eliminar) los cubrirá la spec 032.

### 3.1 Los servicios que usa ContApp

| Paso | Servicio (numeración del manual) | Método y ruta | Para qué |
|---|---|---|---|
| 0 | 5.1 Api Seguridad | `POST api-seguridad…/v1/clientessol/{client_id}/oauth2/token/` | Token |
| 1 | Compras 5.34 / Ventas 5.18 · descargar propuesta | `GET …/rce/propuesta/web/propuesta/{per}/exportacioncomprobantepropuesta` · `…/rvie/propuesta/web/propuesta/{per}/exportapropuesta` | Pide la propuesta: devuelve **`numTicket`**, no datos |
| 2 | 5.31 / 5.16 · consultar estado del ticket | `GET …/rvierce/gestionprocesosmasivos/web/masivo/consultaestadotickets` | Se repite hasta que esté listo |
| 3 | 5.32 / 5.17 · descargar archivo | `GET …/masivo/archivoreporte?nomArchivoReporte=…` | Baja el **ZIP** (una o varias partes) con el TXT |
| 1′ | Compras 5.51 · descargar RCE por periodo | `GET …/rce/ajustesposteriores/web/ajustesposteriores/{per}/solicitardescarga` | Registro de compras **ya presentado** (spec 025), también por ticket |

Todas las URL viven en un solo archivo y **no se leen del entorno**. Una variable mal puesta podría mandar el token a otro servidor:

```ts
// packages/sunat/src/http/endpoints.ts:10 (fragmento)
export const HOSTS_PERMITIDOS: readonly string[] = ["api-seguridad.sunat.gob.pe", "api-sire.sunat.gob.pe"];
export const SCOPE_SIRE = "https://api-sire.sunat.gob.pe";

export function rutaToken(clientId: string): string {
  return `/v1/clientessol/${clientId}/oauth2/token/`;
}
```

### 3.2 El token: seis campos y una hora de vida

```ts
// packages/sunat/src/http/sire-auth.http.ts:71 (fragmento)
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
  // … POST con timeout de 10 s; luego valida la respuesta con zod
  const expiraEn = new Date(this.ahora().getTime() + t.data.expires_in * 1000);
  return { token: t.data.access_token, expiraEn };
}
```

Fíjate en tres cosas:
- El `client_id` se valida **antes** de armar la URL: va dentro de la ruta y no puede traer `/` ni `..`.
- `username` es el RUC pegado al usuario SOL (`20…MIUSUARIO`), tal como pide el manual.
- `expires_in` se valida entre 1 s y 24 h. Un valor absurdo no es un token del SIRE.

### 3.3 El ticket: «vuelva más tarde»

Descargar la propuesta no es una sola petición: son tres, y la del medio se repite.

```text
worker ──GET exportar──────────► SUNAT   «numTicket: 2025…0001»
worker ──GET consultar ticket──► SUNAT   «estado 02: en proceso»     (espera 0,5 s)
worker ──GET consultar ticket──► SUNAT   «estado 06: terminado, archivo LE…zip»
worker ──GET archivoreporte────► SUNAT   ZIP ─► TXT ─► filas
```

Quien interpreta la respuesta del ticket es una función **pura** (sin red), fácil de probar:

```ts
// packages/sunat/src/http/ticket.ts (fragmento de las líneas 21 a 23 y 69 a 71)
const PENDIENTES = new Set(["01", "02", "05"]);
const LISTOS = new Set(["04", "06"]);
const CON_ERRORES = "03";
// …
if (PENDIENTES.has(reg.codEstadoProceso)) return { listo: false };
if (reg.codEstadoProceso === CON_ERRORES) throw new ErrorDatosSire("ticket_con_errores");
if (!LISTOS.has(reg.codEstadoProceso)) throw new ErrorPortalSire("estado_desconocido");
```

Dos detalles que salieron de pruebas adversariales:
- El registro se busca por **`numTicket` exacto**, nunca «el primero de la lista». SUNAT devuelve varios tickets y el primero podría ser de otra consulta.
- La espera tiene un plan fijo (`planEsperaTicket`, `ticket.ts:82`): 0,5 → 1 → 2 → 4 s, hasta 20 s. Si el ticket no termina, el ticket se guarda en Redis y el trabajo pide un **reintento**. El siguiente intento lo retoma en vez de pedir otro (P-4 de 041):

```ts
// packages/sunat/src/http/sire-api-client.http.ts:182 (fragmento de obtenerTicketListo)
const guardado = clave === null ? null : await this.almacen!.leer(clave);
if (guardado !== null && GRAMATICA_TICKET.test(guardado)) {
  return await this.esperarTicketListo(token, periodo, guardado, inicio); // retoma
}
const numTicket = await solicitar();                                     // pide uno nuevo
if (clave !== null) await this.almacen!.guardar(clave, numTicket, TTL_TICKET_MS);
```

La clave del almacén es `{estudio}:{cliente}:{libro}:{periodo}:{operación}`. Incluye estudio y cliente, así que un ticket nunca se cruza entre estudios.

### 3.4 El ZIP y el TXT: desconfiar de lo que llega

El archivo viene de afuera, así que se trata como el XML del módulo 13: **hostil hasta que se demuestre lo contrario**.
- `zip-seguro.ts` (`extraerTxtDeZip`, línea 92) acepta un solo TXT con datos. Rechaza entradas cifradas, nombres con `/` o `..`, más de 32 MiB comprimidos, más de 64 MiB descomprimidos por parte y una razón de compresión mayor que 200:1 (bombas ZIP).
- `txt/leer-txt.ts` exige UTF-8 válido y lee las columnas **por nombre de encabezado**, no por posición. Si SUNAT agrega o reordena una columna, nada se desplaza. Si falta una columna requerida, el error es `ErrorPortal` con detalle `encabezado` («SUNAT cambió de forma»).
- `txt/mapeo-compras.ts` y `mapeo-ventas.ts` convierten cada fila: fechas `dd/mm/aaaa` → `AAAA-MM-DD` y montos a cadenas con 2 decimales vía `Money`. Nunca redondean en silencio: un monto con 3 decimales es `fila_invalida`.

La spec 041 (tabla «Hallazgos del layout real») documenta lo que se descubrió con Postman. Compras trae 80 columnas en UTF-8 sin BOM; ventas, 40 columnas **con BOM**. El nombre del archivo trae el mes de *generación*, no el periodo: nunca se deduce el periodo del nombre.

### 3.5 Los errores: cuatro clases que el worker entiende

Todo lo que falla en un adaptador se convierte en una de cuatro clases (`packages/sunat/src/errores.ts:27`):

| Clase | Cuándo | Qué hace el worker |
|---|---|---|
| `ErrorTransitorio` | Timeout, 5xx, 429, red caída, ticket aún pendiente | **Reintenta** con espera creciente (módulo 05) |
| `ErrorCredencial` | 400/401/403 del token o de la API | **No reintenta**. Marca la credencial como inválida para no bloquear la clave SOL del cliente con intentos fallidos |
| `ErrorDatos` | 422 de negocio, periodo sin datos, respuesta de otro RUC | No reintenta. Lo informa |
| `ErrorPortal` | Respuesta con forma inesperada, encabezado cambiado, ZIP inválido | No reintenta y alerta (RNF-044): **SUNAT cambió algo** |

El mensaje de cada clase es **fijo**: el constructor descarta la causa a propósito, así que ni el token, ni la clave, ni un pedazo de la respuesta pueden terminar en un log.

## 4. Cómo se enchufa a la aplicación

### 4.1 Quién puede hablar con SUNAT

```text
Navegador ──► frontend ──► backend ──(encola trabajo)──► PostgreSQL + Redis
                                                              │
                                                              ▼
                                         worker: descifra credencial ─► puerto ─► adaptador ─► SUNAT
```

- El **backend nunca** llama a SUNAT ni descifra credenciales (CLAUDE.md). Solo encola un trabajo, por ejemplo `sire.propuesta.descargar`.
- El **worker** toma el trabajo, descifra la credencial en memoria (módulo 07), llama al puerto y guarda el resultado con `withTenant` (módulo 03).

### 4.2 Elegir el adaptador con una variable

```ts
// apps/worker/src/adaptadores/adaptadores.module.ts:97 (fragmento)
function modoSire(env: Entorno): "mock" | "http" {
  const valor = env.SIRE_CLIENT ?? "mock";
  if (valor !== "mock" && valor !== "http")
    throw new ConfiguracionAdaptadoresError("SIRE_CLIENT no soportado", "SIRE_CLIENT");
  return valor;
}
```

| Variable | Puertos | Valores hoy | Real propuesto |
|---|---|---|---|
| `SIRE_CLIENT` | `SireAuth`, `SireApiClient` | `mock` (por defecto), **`http`** | ya existe |
| `SOL_PORTAL` | `SolAuth`, `SolPortal` (y `SolEmitidos`, que se conecta en `trabajos/iniciar.ts`) | solo `mock` | `playwright` |
| `RUC_CLIENT` | `ConsultaRuc` | solo `mock` | `padron` |
| `XML_PROVIDER` | `XmlProvider` | solo `mock` | por decidir |

Hay una **guarda de producción** (`verificarGuardaProduccion`, línea 248): con `NODE_ENV=production` y algún adaptador en `mock`, el worker **no arranca**, salvo que se declare `PERMITIR_ADAPTADORES_MOCK=1`. Así nadie sube a producción datos inventados por descuido.

### 4.3 El token se pide una vez y se reutiliza

Pedir un token por cada descarga sería lento y llamaría la atención de SUNAT. El worker lo guarda **cifrado en Redis** por cliente hasta poco antes de que venza, con una llave que solo vive en la memoria del proceso (`apps/worker/src/trabajos/token-sire/cache-token.ts`). El procesador solo dice «hazlo con un token»:

```ts
// apps/worker/src/trabajos/procesadores/descargar-propuesta.ts:72 (fragmento)
const propuesta = await conToken((token) =>
  d.sireApi.descargarPropuesta(
    { token, expiraEn: new Date(0) },
    { ruc: t.ruc, periodo, libro, claveReanudacion: `${t.tenantId}:${t.clienteId}` },
  ),
);
```

Si SUNAT responde 401 a mitad de camino, `conToken` (`cache-token.ts:82`) invalida el token, pide uno nuevo **una sola vez** y repite. Si vuelve a fallar, es `ErrorCredencial`.

### 4.4 Del trabajo a la pantalla

Lo que devuelve el puerto (`PropuestaSire`) es exactamente lo mismo con `mock` o con `http`. Por eso los persistidores de compras y ventas (módulos 11 y 12), la prevalidación (10) y la grilla no cambiaron con la spec 041. Ese es el valor de los puertos: **cambiar la fuente sin tocar el negocio**.

## 5. Otros servicios oficiales que se investigaron

La investigación (`docs/investigacion/conexiones-sol.md`) buscó cómo dejar de simular los otros puertos. Lo encontrado, por servicio:

### 5.1 Más servicios de lectura del SIRE (mismo token)

Los manuales SIRE Compras v28 y Ventas v30 traen servicios que pueden ahorrar el uso del portal:

| Servicio | Qué devuelve | Podría alimentar |
|---|---|---|
| Ventas **5.19** «no incluidos» (+ **5.20** resumen) · Compras **5.37** «excluidos» | Comprobantes que SUNAT dejó fuera de la propuesta (ticket) | `SolEmitidos`: el cruce de la spec 035 (la boleta 291) |
| Ventas **5.23** / Compras **5.41** «reporte de casillas» | Casillas del 621 que arma el SIRE: 100/101 gravadas, 105 no gravadas, 106 exportaciones… | Prorrata (spec 026) sin abrir el PDT 621 |
| Compras **5.14** «consultar FV0621» | `factprorrata` (coeficiente de prorrata) | `prorrataUsada` (026) |
| Compras **5.57** «estadística de compras por CIIU» | `CIIU\|Monto\|Porcentaje`, filtrable por RUC del proveedor | CIIU del proveedor (spec 027) |

> **Cuidado con 5.14.** El manual dice que es `PUT`, y su vecino **5.13** («actualizar coeficiente de prorrata») es un `PUT` que **escribe** en el formulario del contribuyente. En ContApp solo se prueba con `GET`. Es un buen ejemplo de por qué se lee el manual completo antes de llamar a un servicio.

Todos están listos para probar en Postman, en la carpeta «Investigación» de `tools/sire-postman/sire.postman_collection.json`.

### 5.2 Consulta Integrada de CPE

Responde una sola pregunta: **¿este comprobante existe y está aceptado?**
- Credenciales de API **propias** (otra aplicación en Menú SOL) y token `client_credentials`, **sin clave SOL**.
- `POST https://api.sunat.gob.pe/v1/contribuyente/contribuyentes/{ruc}/validarcomprobante` con RUC emisor, tipo, serie, número, fecha de emisión y monto.
- Devuelve `estadoCp` (0 no existe, 1 aceptado, 2 anulado…), `estadoRuc` y `condDomiRuc` del emisor.
- Valida de **uno en uno** y exige fecha y monto: no sirve para *descubrir* comprobantes ni trae el XML. Está en `tools/sire-postman/cpe-validez.postman_collection.json`.

### 5.3 Padrón reducido del RUC

- Un ZIP público de ~396 MB, actualizado a diario, con un TXT separado por `|`: RUC, razón social, estado, condición de domicilio, ubigeo y dirección.
- **No trae CIIU.** Para `ConsultaRuc` se propone importarlo cada noche a una tabla de plataforma y consultar en local, en milisegundos, sin captcha ni cupos.
- La consulta RUC web, en cambio, está protegida por un desafío anti-bots (Cloudflare): no conviene automatizarla.

### 5.4 Servicios que conviene NO usar

- **`billConsultService` (SOAP):** solo el emisor consulta sus propios comprobantes, y devuelve el CDR (la constancia de SUNAT), no el XML de la factura.
- **Plataforma de Confirmación (`api-cpe…/comprobantesext`):** lista facturas por estado de conformidad, pero la misma API tiene operaciones de **escritura** (conformidad y disconformidad masiva) y no trae montos. Un error ahí cambiaría algo real del contribuyente.

## 6. Lo que no tiene API: el portal SOL

Para el **buzón electrónico**, las **declaraciones presentadas** (PDT 621) y la **descarga del XML** de un comprobante no se encontró API oficial. La alternativa es un navegador automatizado (Playwright, el mismo de las pruebas E2E del módulo 15) que entre a SOL como lo haría el contador. Sus riesgos:

| Riesgo | Por qué importa | Mitigación propuesta |
|---|---|---|
| El portal cambia | No hay manual: un botón movido rompe el adaptador | Selectores en un solo archivo; `ErrorPortal` + alerta |
| Captcha o anti-bots | Bloquea la automatización | Medirlo en un *spike* antes de comprometer specs; no usar servicios que «resuelven» captchas |
| Bloqueo de la clave | Intentos fallidos repetidos | `ErrorCredencial` nunca se reintenta (01 §3) |
| Responsabilidad | Según la RS 109-2000, art. 6, lo hecho con la clave SOL se considera hecho por el contribuyente | **Usuario secundario** con perfil mínimo por cliente y mandato escrito |
| Marcar como leído | Abrir un mensaje lo marca en SOL | Listar nunca abre; abrir solo a pedido y declarado en `marcaLeido` (RF-126). Desde el DL 1523, el plazo corre desde el **depósito** en el buzón, no desde la lectura |

## Práctica

### Pruébalo 1: el ticket sin red

Las pruebas del ticket usan respuestas fabricadas: no salen a internet.

```bash
pnpm --filter @contapp/sunat test ticket
```

Abre `packages/sunat/src/http/ticket.spec.ts` y busca el caso «elige el registro por numTicket exacto aunque no sea el primero» (línea 66).

### Pruébalo 2: el adaptador real contra un SUNAT falso

```bash
pnpm --filter @contapp/sunat test sire-api-client.http
```

Estas pruebas levantan un servidor local que imita a SUNAT (`packages/sunat/src/http/pruebas/servidor-sire-falso.ts`) y recorren token → exportar → ticket → ZIP → filas, con errores incluidos.

### Pruébalo 3: elegir el adaptador

```bash
pnpm --filter @contapp/worker test adaptadores
```

En `apps/worker/src/adaptadores/adaptadores-023.spec.ts`, mira cómo `SOL_PORTAL=playwright` hoy **falla al arrancar** y nombra la variable sin mostrar su valor; en `adaptadores-041.spec.ts`, cómo `SIRE_CLIENT=http` crea los adaptadores reales.

### Pruébalo 4 (lo corres tú, con tus credenciales): SUNAT de verdad

- **Postman:** `tools/sire-postman/README.md`. Llena solo *Current value*, ejecuta «0. Obtener token» y luego cualquier paso. La consola imprime formas (campos, columnas, estados), nunca datos.
- **Prueba de contrato:** solo lectura, apagada por defecto y fuera de CI:

```bash
SIRE_CONTRATO=1 pnpm --filter @contapp/sunat test:contrato
```

Necesita las variables `SIRE_CONTRATO_*` en tu máquina (están en el README). Nunca pegues tokens, RUC ni montos en un chat ni en el repo.

## Impacto en ContApp

- La propuesta y el registro de compras ya pueden venir de SUNAT de verdad, sin que la grilla, la prevalidación ni las reglas lo noten.
- Si SUNAT cambia el TXT o la respuesta, el sistema **se detiene y avisa** (`ErrorPortal`) en vez de guardar montos en la columna equivocada.
- Ningún secreto (clave SOL, client_secret, token) puede aparecer en logs, errores ni resultados: lo prueban canarios en la spec 041 (CA-12).
- La investigación deja un orden para dejar de simular los demás puertos: primero las fuentes oficiales (SIRE y padrón) y el portal solo donde no hay otra salida.

## Errores comunes

- **«Uso el client_id del SIRE en la Consulta Integrada y me da 401.»** Son aplicaciones distintas en Menú SOL, cada una con sus credenciales y su `scope`.
- **«El token funciona en Postman pero el worker dice `credencial_invalida`.»** Revisa que la credencial `sire_api` del cliente tenga el mismo usuario SOL. Si cambió la clave SOL, hay que guardar y verificar de nuevo la credencial SIRE (007b).
- **«Tomo el primer registro de la consulta de tickets.»** Puede ser otro ticket. Se busca por `numTicket` exacto.
- **«Saco el periodo del nombre del ZIP.»** El nombre trae el mes de generación. El periodo es el que se pidió.
- **«Agrego la URL de SUNAT como variable de entorno para probar.»** No: los hosts son constantes. Las pruebas cambian el origen con `urlsDePrueba` en el constructor.
- **«Pruebo 5.14 con PUT porque lo dice el manual.»** No sin confirmar con SUNAT: el `PUT` vecino escribe el coeficiente de prorrata.

## Ejercicios

1. ¿Por qué la descarga de la propuesta usa un ticket y no responde directamente con el archivo?
2. Un trabajo de descarga se corta cuando el ticket sigue en estado `02`. ¿Qué pasa en el siguiente intento y por qué no se pide otro ticket?
3. SUNAT agrega una columna nueva al TXT de compras, en medio de las demás. ¿Qué le pasa a ContApp?
4. ¿Qué diferencia hay entre el token de la API del SIRE y el de la Consulta Integrada? ¿Cuál necesita la clave SOL?
5. Quieres el CIIU de un proveedor para la spec 027. Nombra una fuente oficial y una limitación.

<details><summary>Soluciones</summary>

1. Porque armar la propuesta de un contribuyente grande puede tardar y pesar decenas de MB. SUNAT lo prepara en segundo plano y entrega un número para recogerlo; así ninguna conexión HTTP queda abierta minutos (§3.3).
2. El ticket quedó guardado en Redis con TTL de 1 h, bajo una clave con estudio, cliente, libro, periodo y operación. El reintento lo lee y sigue esperando ese mismo ticket. Pedir otro duplicaría el trabajo en SUNAT y podría devolver una foto distinta (`obtenerTicketListo`, §3.3).
3. Nada malo: las columnas se leen por nombre de encabezado y las extra se ignoran. Si en cambio **falta** una columna requerida, la descarga falla con `ErrorPortal` (`encabezado`) y alerta, sin guardar nada (§3.4).
4. El del SIRE usa `grant_type=password`: client_id y client_secret **más** RUC, usuario y clave SOL. El de la Consulta Integrada usa `client_credentials`: solo client_id y client_secret de **otra** aplicación, sin clave SOL. Cada uno tiene su `scope` (§2, §5.2).
5. El servicio 5.57 del SIRE de compras, filtrado por `numRucProveedor`. Limitaciones posibles: solo cubre proveedores con compras del cliente en ese periodo, no da el CIIU del propio cliente, necesita la credencial SIRE y no se sabe si es Rev. 3 o Rev. 4. Cualquiera vale (§5.1).

</details>

## Para profundizar

- Spec del proyecto: [041 spec](../specs/041-sire-real-lectura/spec.md) (tabla de hallazgos del layout real), con su [plan](../specs/041-sire-real-lectura/plan.md) y [tareas](../specs/041-sire-real-lectura/tasks.md).
- Investigación de los demás puertos: [conexiones-sol.md](../investigacion/conexiones-sol.md).
- Banco de pruebas: `tools/sire-postman/README.md`.
- Manuales oficiales del SIRE (Compras y Ventas) y de la Consulta Integrada: <https://cpe.sunat.gob.pe/> (sección SIRE y servicios web).
- Notificaciones electrónicas (efecto desde el depósito): <https://orientacion.sunat.gob.pe/6620-09-notificaciones-electronicas-empresas>
- Padrón reducido del RUC: <https://www.sunat.gob.pe/descargaPRR/mrc137_padron_reducido.html>
- OAuth 2.0 en una página (en inglés): <https://oauth.net/2/>
