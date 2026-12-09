# Tareas 046 · Buzón SOL real

Leyenda: rol `arquitecto` · `backend` · `frontend` · `tester` · `adversario` · `devops` | modelo `opus` · `sonnet` · `haiku` | `TDD` pruebas primero | `ADV` ronda adversarial | `∥` puede ir en paralelo | estado `[ ]` pendiente · `[~]` en curso · `[x]` hecha

Nivel A. Flujo 04 §1.3. Rama `spec/046-buzon-sol-real` desde `spec/045-sol-base` (045 sin fusionar a `main`). Requiere la spec aprobada (P-1 a P-6). Si P-1 = (a), se omiten las partes «(P-1)».

| # | Tarea | Rol | Modelo | Depende de | TDD | ADV | Estado |
|---|---|---|---|---|---|---|---|
| T1 | SOL falso: menú con buzón, visor, JSON paginado, detalle automático, marca de leído, contadores | tester | sonnet | — | ✓ | — | [x] |
| T2 | Pruebas de `sunat-sol` (rojo): listado, guardas del visor, cursor, JSON hostil, sesión, errores, O-5/O-6, (P-1) | tester | sonnet | T1 | ✓ | — | [x] |
| T3 | Pruebas de `domain` y `db` (rojo): ventana, número de documento, migración 0100 | tester | sonnet | — ∥ T1 | ✓ | — | [x] |
| T4 | Pruebas de `worker` y `backend` (rojo): selección, puerta, `DISPLAY`, `conVentana`, `cerrarSesion`, filtro `numero` | tester | sonnet | — ∥ T1 | ✓ | — | [ [x] |
| T5 | `PlaywrightSolPortal` y guardas del visor | backend | opus | T2 | ✓ | — | [x] |
| T6 | Dominio, migración 0100 y `packages/db` (ventana, número) | backend | sonnet | T3 ∥ T5 | ✓ | — | [x] |
| T7 | Worker y backend: adaptadores, puerta, O-2, procesadores, bandeja | backend | sonnet | T4, T5, T6 | ✓ | — | [ ] |
| T8 | Frontend: columna y filtro de número, texto de `no_leido` | frontend | sonnet | contrato del plan ∥ T7 | — | — | [x] |
| T9 | Prueba de contrato ampliada + README + 03-arquitectura + `.env.example` | tester | sonnet | T5 ∥ T7 | — | — | [x] |
| T10 | Ronda adversarial (caja negra → blanca) | adversario | opus | T7 | — | ✓ | [ ] |
| T11 | Corregir hallazgos (2.ª ronda solo con media/alta) | backend | opus | T10 | — | — | [ ] |
| T12 | Verificar CA-1 a CA-13 y CA-15 con evidencia | tester | sonnet | T11, T8 | — | — | [ ] |
| T13 | Contrato del **usuario**: listado de día y de madrugada, lectura de un leído (P-1) y **puerta** con un no leído real | tester | sonnet | T9, T11 | — | — | [ ] |
| T14 | Revisión final contra la spec | arquitecto | opus | T12, T13 | — | — | [ ] |
| T15 | Cierre: `cierre.md`, `ESTADO.md`, commit | devops | haiku | T14 | — | — | [ ] |

Paralelismo: T1 ∥ T3 ∥ T4; T5 ∥ T6; T8 ∥ T7; T9 ∥ T7. T13 (a) puede correr antes de T11; la puerta (b) espera un no leído real y no bloquea T12, pero sí abrir producción. Escalamientos: T6, T7 y T8 a `opus` si fallan 2 veces; T15 a `sonnet` si `haiku` falla una vez.

## T1 · SOL falso del buzón
- **Contexto**: `packages/sunat-sol/test/sol-falso/` (todo), `FORMAS.md`, `docs/investigacion/spike-sol-resultados.md` § «Análisis de la corrida 1», `plan.md#decisiones`.
- **Hacer**: opción de buzón en el menú; visor en `iframe#iframeApplication` que pide `listNotiMenPag` (páginas configurables, orden descendente), `ajax/listarCarpetas` (contador de no leídos), `consultarAlertas` y, tras cada listado, el detalle del primero; `gendoc` y `bajarArchivo`. El DOM muestra datos distintos del JSON. Marca leído al recibir detalle, `gendoc` o `bajarArchivo`. Escenarios: vacío, 450 mensajes, llegada a mitad, JSON hostil, sin indicador de leído, sin opción de buzón, visor colgado, intermedia tardía. Contadores por ruta y por mensaje. Sin datos reales.
- **Hecho cuando**: autoprueba en `src/sol-falso.spec.ts` verde; arranca y para en < 1 s.
- **Nota (T1 hecha)**: contrato completo en `test/sol-falso/FORMAS.md` § «Buzón». Para T2: login → `#lnkBuzon` «Buzón Electrónico» → `iframe#iframeApplication`; `GET visor/listNotiMenPag?tipoMsj&page` devuelve `{ codError, page, totalPaginas, totalRegistros, listaMensajes: [{ codMensaje, desAsunto, desRemitente, fecMensaje (dd/MM/yyyy HH:mm:ss, Lima), indLeido "0"/"1", indAdjunto }] }` (20 por página, descendente); «Siguiente» = `button#btnsgte`. Escenarios `buzon_vacio`, `buzon_450`, `buzon_llegada_mitad`, `buzon_json_hostil` (`buzon.hostil.variante`), `buzon_sin_leido`, `sin_opcion_buzon`, `visor_colgado`, `visor_desconocido`, `intermedia_tardia`; objeto `{ base, buzon: OpcionesBuzon }` para tamaños, canarios (`asunto`, `contenido`) y llegadas. `sol.buzon(url?)` da `mensajes/noLeidos/fechaIso/llegan/fijarLeido/restaurar`. Contadores: `listNotiMenPag`, `listarCarpetas`, `consultarAlertas`, `postsVisor`, `rutasInesperadasVisor`, `listados`, `porMensaje`, `marcadosLeido`, `listadosPorRuc`, `sesionesAbiertas`, `clicBuzon/Siguiente`. Ojo: la página del menú ya pide detalle/`gendoc`/`bajarArchivo` (3 lecturas, no marcan nada): con la guarda en su sitio quedan en 0; sin ella, esperar `lecturas` = 3 y `reiniciar()`. 262 pruebas de `sunat-sol` verdes (225 + 37 de T1).

## T2 · Pruebas de `sunat-sol` (rojo)
- **Contexto**: `spec.md` CA-2 a CA-9, CA-12, CA-13 (O-5, O-6); `plan.md`; `test/ayudas.ts`; T1.
- **Hacer**: un archivo por área (`buzon-listado`, `buzon-guardas`, `buzon-cursor`, `buzon-json`, `buzon-sesion`, `buzon-obtener` (P-1)); canarios como en `secretos.spec.ts`.
- **Hecho cuando**: fallan por falta de implementación, no por error de la prueba.
- **Hecho (T2)**: 6 archivos `packages/sunat-sol/src/buzon-{listado,guardas,cursor,json,sesion,obtener}.spec.ts` + `test/portal-buzon.ts` (ayudas). El portal se obtiene de `src/index.ts` (`PlaywrightSolPortal`): sin él, cada prueba falla con «no está exportado (046 T5)». Rojo verificado; las 262 existentes siguen verdes. Contratos que fijan para T5 (todo por el puerto público, sin tocar internos):
  - **Forma**: `new PlaywrightSolPortal(pool, { msPorPaso, msTotal, urlInicio?, diagnostico?, msTotalCaptura, maxPaginasPortal })` exportado por `index.ts`; opciones no válidas (`maxPaginasPortal`/`msTotalCaptura`/`msPorPaso` ≤ 0, no enteros o no finitos) → `ErrorConfiguracionSol("opciones")`; `urlInicio` ajena → `url_inicio`; `DEBUG=pw:*` → lanza. `cerrarSesion(cred)` requerido (el puerto lo trae opcional).
  - **Sesión**: atada al OBJETO `CredencialSol`; un login por objeto hasta `cerrarSesion` (idempotente, no lanza, sin sesión no hace nada, tras ella la siguiente llamada abre otra); RUC distintos nunca comparten; si la lectura falla, `cerrarSesion` deja 1 «Salir» y 0 contextos.
  - **Listado**: del JSON, `{ idSunat: codMensaje, asunto, remitente, fecha: ISO -05:00, codigoTipo: null, leidoEnSunat: indLeido==="1", adjuntos: [] }`; más reciente primero; cubre las dos bandejas (`tipoMsj` 1 y 2, cada una en su orden); sin indicador de leído → `ErrorPortalSol("formato")`; `limite` > 200 se recorta a 200; `maxPaginasPortal` corta la lectura (≤ N listados por llamada, `siguiente != null`); sin duplicados dentro de una llamada (el visor repite filas cuando llegan mensajes); `siguiente = null` solo al final (450 → 200/200/50).
  - **Cursor**: cadena opaca ≤ 256 sin RUC/usuario/clave; vale entre sesiones (el worker lo guarda en BD y reanuda con otra credencial); el mismo cursor da lo mismo y descarta lo ya visto; basura (`"relleno"`, `__proto__`, 10 000 caracteres…) → `ErrorSunat` no transitorio, sin lecturas y sin repetirlo.
  - **JSON hostil**: `tipos`, `campos_faltantes`, `proto`, `codigo_fuera_patron`, `asunto_control`, `fechas_no_descendentes`, `sobre_tope`, `cuerpo_gigante`, `json_invalido`, `html`, `total_inconsistente` → `ErrorPortalSol("formato")` (clase `portal`, sin `cause`), también si ocurre en la página 2 (la llamada entera falla); `fecha_ilegible` NO es error: esa fila lleva una fecha no ISO (no se inventa) y el resto su fecha.
  - **Guardas** (`abrirSesionSol`, desde la página del menú): lista blanca exacta (`visor/master`, `visor/listNotiMenPag`, `visor/ajax/listarCarpetas`, `estaticos/visor.js|css`, solo GET); abortan POST/PUT, `consultarAlertas`, rutas nuevas, prefijos/sufijos, `%63…`, `%25…`, `;jsessionid`, `..`, mayúsculas; hoy 10 de esas 28 ya pasan (045).
  - **Errores**: `sin_opcion_buzon` → `perfil_insuficiente` (clase `portal`, sin ErrorCredencial, sin pulsar nada); `visor_desconocido` → `pantalla_desconocida` (sin clics, sin repetir lo tecleado); `visor_colgado` → `ErrorTransitorioSol("timeout")` dentro de `msTotalCaptura`; `intermedia_tardia` (500/1500/3000 ms) → se resuelve y `cerrarSesion` no falla (O-5). O-6 no es observable por el puerto (la prueba `boton_cambiado` de 045 ya lo cubre).
  - **P-1 (b)** `obtenerMensaje(cred, cod, topes)`: solo si el JSON lo da leído; **en sesión nueva sin listado previo el portal lo busca paginando** (el trabajo «Abrir» no lista antes) y también en la bandeja 2; resultado `{ idSunat, contenido (texto o html con el cuerpo de gendoc), adjuntos [{ idSunat: codArchivo, nombre: nomArchivo, bytes }], marcaLeido: false }`; topes → `{ …, omitido: "tamano" }` (`maxBytesAdjunto` y suma contra `maxBytesMensaje`); el falso ve exactamente `porMensaje[cod] = { detalle: 1, gendoc: 1, bajarArchivo: nAdjuntos }` y ningún otro código, `marcadosLeido` vacío, el detalle automático del primero sigue bloqueado aunque se vuelva a listar; no leído (también el primero, también en bandeja 2, también reintentado) → `ErrorPortalSol("no_leido")` clase `portal` con 0 pedidos de lectura; cod ausente, sin indicador, o hostil (`../`, `&`, `%26`, `\n`, `;`, vacío, 200 dígitos, NUL) → `ErrorSunat` no transitorio sin pedir nada ni repetirlo.
  - **Secretos (CA-12)**: canarios en asunto, contenido, RUC, usuario, clave y el `codMensaje` hostil no salen en errores, consola ni eventos de `diagnostico`.
  - Pendiente fuera de T2 (el falso no lo permite): presupuesto `msTotalCaptura` con buzón lento, inactividad de 60 s y que el permiso P-1 caduque al cerrar (se mide en T10/T12).

## T3 · Pruebas de `domain` y `db` (rojo)
- **Contexto**: `spec.md` CA-10, CA-11; `packages/domain/src/buzon/programacion.ts` y su spec; `packages/db/src/buzon/{programacion,bandeja}.ts`; `plan.md#archivos` (fila 0100).
- **Hacer**: ventana como parámetro (1 000 clientes, bordes 00:00/05:59, cambio en caliente, CHECK); tabla de asuntos de `extraerNumeroDocumento`; relleno y filtro del número con RLS.
- **Hecho cuando**: fallan por falta de implementación; las pruebas actuales de 023 con 02:00 se adaptan, no se borran.
- **Hecho (rojo)**: 83 pruebas de `domain`, 15 unitarias y 13 de BD de `db`, y las de `tests/aislamiento` (ventana y número) fallan por falta de implementación (verificadas en verde contra una implementación y una 0100 desechables, no incluidas). Archivos: `packages/domain/src/buzon/{programacion.ventana,numero-documento}.spec.ts` (+ tabla común `numero-documento.casos.ts`), `packages/db/src/buzon/numero-documento{,.int}.spec.ts`, `tests/aislamiento/buzon-{ventana,numero-documento}.spec.ts`. Adaptadas (no borradas): `programacion{,.ramas}.spec.ts` (ventana de 023 explícita: 120/180), `ronda2b.adv.spec.ts` (exports), `ciclo.spec.ts`, `trabajos/sistema.spec.ts`, `buzon-programacion.spec.ts`. Stubs que compilan: `numero-documento.ts`, `primeraFranja`, tipos opcionales (`ventana`, `numero`, `numeroDocumento`) que T6 hace obligatorios.
- **Contratos que fija T3 para T6**:
  - Dominio: `VentanaBuzon {inicioMin 0..1439, duracionMin 60..720}` obligatoria (RangeError `/ventana/`); `desfaseCliente(id, duracionMin)` = FNV mod `duracionMin`; `primeraFranja(ahora, id, ventana)` = 00:00 Lima del día de `ahora` + inicio + desfase; `ultimaFranja`, `capturaVencida`, `seleccionarVencidos` reciben `ventana` (`desfaseMin` 0..duracionMin−1).
  - `extraerNumeroDocumento`: marcador N°/Nº/N.°/Nro[.]/número (sin mayúsculas ni tildes) + corrida de dígitos y guiones, sin guiones finales, 6–30 caracteres, la primera coincidencia; tabla en `numero-documento.casos.ts`.
  - 0100: `buzon_programacion.ventana_inicio_min` (0, CHECK 0–1439) y `ventana_duracion_min` (360, CHECK 60–720); `sistema.buzon_ciclo_tomar` devuelve además esas dos columnas (partir de la definición de **0058**, no de 0055; DROP + CREATE, dueño, search_path y EXECUTE solo worker); `buzon_mensaje.numero_documento text NULL` CHECK ≤ 40, índice `(tenant_id, cliente_id, numero_documento …)`, sin UPDATE de columna para worker ni backend; `interno.buzon_numero_documento(text)` IMMUTABLE (misma regla en SQL); relleno = un solo `UPDATE buzon_mensaje … WHERE numero_documento IS NULL` autónomo y sin parámetros.
  - `db`: `CicloBuzon.ventana {inicioMin, duracionMin}` (columnas `ventana_*`), `EntradaMensajeBuzon.numeroDocumento` (parámetro, `null` si falta), `FiltrosBandejaBuzon.numero` (`m.numero_documento = $n` en las tres formas), `FilaBandejaBuzon.numeroDocumento: string | null`.
  - Sin Postgres en el entorno de CI local: las de BD se corrieron contra PostgreSQL 16 levantado a mano; `db:migrate` ×2 sigue siendo criterio de T6.

## T4 · Pruebas de `worker` y `backend` (rojo)
- **Contexto**: `spec.md` CA-1, CA-7, CA-13 (O-2, O-4); `apps/worker/src/adaptadores/adaptadores-045.spec.ts`; `apps/worker/src/trabajos/procesadores/{revisar-buzon,abrir-mensaje}.ts`; `apps/backend/src/modules/buzon/bandeja.int.spec.ts`.
- **Hacer**: selección y puerta en producción (sin puerta: buzón `no_disponible`, `SolAuth` real activo, arranque sigue); `DISPLAY` ausente → error de arranque; `chromium.launch` espiado con `headless: false`; `cerrarSesion` llamado en `finally` (éxito, error, cancelación); `numero` en la bandeja (400, filtro, alcance).
- **Hecho cuando**: fallan por falta de implementación.
- **Hecho (T4)**: 58 pruebas en rojo (37 worker, 21 backend), el resto de las suites verdes. Archivos: `apps/worker/src/adaptadores/adaptadores-046{,-ventana}.spec.ts`, `trabajos/iniciar-046.spec.ts`, `trabajos/procesadores/{revisar-buzon,abrir-mensaje}-046.spec.ts`, `apps/backend/src/modules/buzon/bandeja-numero.spec.ts` y `.int.spec.ts` (la integración no se pudo correr: sin PostgreSQL ni Docker aquí; solo typecheck y lint). Contratos para T7:
  - **Puerta**: `crearAdaptadores` con `NODE_ENV=production`, `SOL_PORTAL=playwright` y `SOL_PUERTA_BUZON` con fecha real `AAAA-MM-DD` (exacta, sin recortar) → `solPortal = new PlaywrightSolPortal(pool)` con el pool de `Adaptadores.pool`; sin ella o inválida → `SolPortalNoDisponible`, `PlaywrightSolAuth` real, sin lanzar, y un único `warn` que nombra `SOL_PUERTA_BUZON` sin valores. Fuera de producción no cuenta (portal real, sin aviso); con `mock`, `MockSolPortal`.
  - **O-2 (`DISPLAY`)**: el chequeo va en `iniciarTrabajos` (donde se conoce `WORKER_COLAS`), no en `crearAdaptadores`: `sol` consumida + `SOL_PORTAL=playwright` + `navegadorConVentana(process.env)` + `DISPLAY` ausente o en blanco → `ConfiguracionAdaptadoresError` con `variable === "DISPLAY"`, antes de crear workers ni repetibles. Un `SOL_NAVEGADOR` inválido sigue nombrando `SOL_NAVEGADOR`. Se ajustaron 2 pruebas de `iniciar-045.spec.ts` (`vi.stubEnv("DISPLAY", ":99")`).
  - **O-4**: `adaptadores-046-ventana.spec.ts` ya pasa (el cableado existía); queda como guarda.
  - **`cerrarSesion`**: en `finally`, una vez, con el mismo objeto `CredencialSol` de las lecturas del portal y después de la última; no se llama si no se llegó al portal; su fallo se traga (no cambia el resultado ni oculta el error original).
  - **Número**: `insertarMensajeBuzon(tx, { …, numeroDocumento })` = `extraerNumeroDocumento(asunto)` o `null` (el dominio de T3/T6 debe devolver `"0001-2026"` para «Resolución de Multa N° 0001-2026»). Bandeja: `numero` válido si `^[0-9-]{6,30}$` (400 `solicitud_invalida` si no, repetido o vacío), se pasa como `filtros.numero` a `listarBandeja`, forma parte de la huella del cursor (otro `numero` → `cursor_invalido`), y cada fila lleva `numeroDocumento: string | null` (`FilaBandejaBuzon` y `FilaBandeja`); también en la ruta del cliente. Hace falta que `filtrosBandejaSchema` y `filtrosBandejaClienteSchema` (shared) acepten `numero`.
  - Fuera de T4 (sin prueba aquí): ventana en `programar-buzon` (T3/T6) y `no_leido` sin reintento (T5/T12).

## T5 · `PlaywrightSolPortal`
- **Contexto**: `plan.md` (todo); `packages/sunat-sol/src/{sesion,guardas,pantallas,selectores,errores,navegador}.ts`; pruebas de T2.
- **Hacer**: lo de `plan.md` para `sunat-sol` y `puertos.ts`. Nada de DOM de la bandeja; ningún pedido propio a SUNAT.
- **Hecho cuando**: T2 verde y las 225 pruebas de 045 siguen verdes; typecheck y lint de `sunat-sol`.
- **Hecho (T5)**: `sunat-sol` 388/388 (dos corridas; T2 sin tocar), build, typecheck y lint; `@contapp/sunat` 1 023 verdes. Archivos: `src/sol-portal.playwright.ts`, `src/buzon/{json,cursor,visor}.ts`, `guardas.ts` (lista blanca del visor, motivo `visor`; `autorizarLectura` = permiso de una vez por URL/método/cuerpo exactos en las dos barreras, revocado al terminar y al cerrar el contexto), `selectores.ts` (`BUZON`, `RUTAS_VISOR`, `PARAMETROS_VISOR`, `JSON_VISOR`), `errores.ts` (`formato`, `no_leido`, `perfil_insuficiente`), `pantallas.ts` (`botonExacto` acepta un `Locator` como raíz), `packages/sunat/src/puertos.ts` (`cerrarSesion?`). Decisiones para T7/T10:
  - **Exportes nuevos** (`index.ts`): `PlaywrightSolPortal`, `type OpcionesPortalSol`, `MS_TOTAL_CAPTURA_SOL` (180 s), `MAX_PAGINAS_PORTAL_SOL` (20), `MAX_MENSAJES_POR_LLAMADA` (200), `MS_INACTIVIDAD_SESION_SOL` (60 s). T7: `new PlaywrightSolPortal(pool)` y `cerrarSesion(cred)` en `finally` con el mismo objeto; reconstruir `@contapp/sunat` (dist) por el `cerrarSesion?` del puerto.
  - **Dos bandejas mezcladas por fecha** (más reciente primero) dentro de cada llamada, no concatenadas: con concatenación, el «primer conocido» de 023 cortaría en la bandeja 1 y nunca vería mensajes nuevos de la 2. Solo se entrega lo seguro (nada más antiguo que la última fila leída de una bandeja a medio leer). Cursor: por bandeja `{página del último entregado, codMensaje, instante, fin}` con suma de comprobación; se reanuda en esa página (solapamiento) descartando hasta el último y todo lo más reciente que él.
  - **Paginar solo con el visor**: para reanudar en la página p se pulsa «Siguiente» desde la 1; esas páginas de navegación no cuentan en `maxPaginasPortal` (cuentan las que aportan mensajes). Con buzones muy grandes la navegación la acota `msTotalCaptura`.
  - **Errores**: cursor ajeno, `limite` no entero o < 1, `idSunat` fuera de patrón, código que no está en el buzón o ya abierto en la sesión → `ErrorDatos` (como el mock). `no_leido` y `ErrorDatos` dejan la sesión abierta; cualquier otro error la cierra con «Salir» (la siguiente llamada hace otro login). Lo no clasificado → `ErrorTransitorioSol("navegador")`.
  - **O-5**: `page.addLocatorHandler` para «datos de contacto» y el aviso (tope `MAX_INTERMEDIAS_POR_SESION`) resuelve intermedias tardías antes de cada acción (opción del buzón, controles del visor y «Salir»). O-6 sin cambio (no observable por el puerto).
  - **P-1**: detalle (`tipoMsj` antes de `codigoMensaje`, distinto del pedido automático del visor), `gendocS1Alias` y `bajarArchivo` (POST con cuerpo exacto) se piden desde el frame del visor tras esperar a que el visor quede quieto; topes de 023 por bytes leídos (si pasa, se corta y sale `omitido: "tamano"`). Contenido como `html` (el worker lo pasa a texto).
  - **[I] para T13**: lista blanca exacta (`estaticos/visor.js|css` son del falso: los estáticos reales pueden faltar), opción del menú visible por texto exacto, forma del JSON y host de `gendoc`. `json.ts` no exige coherencia entre `totalRegistros`/`totalPaginas` y las filas (el falso inyecta una fila en la bandeja vacía en `buzon_json_hostil`).

## T6 · Dominio, migración y `db`
- **Contexto**: pruebas de T3; `packages/domain/src/buzon/programacion.ts`; `packages/db/migrations/0055_buzon_programacion.sql`; `packages/db/src/schema/buzon.ts`.
- **Hacer**: ventana parametrizada, `extraerNumeroDocumento`, migración 0100 con relleno, lectura y filtro.
- **Hecho cuando**: T3 verde; `db:migrate` ×2 sin errores; suites de `domain` y `db` del buzón verdes.
- **Hecho (T6)**: `domain` (`programacion.ts` con `VentanaBuzon` obligatoria y validada, `desfaseCliente(id, duracionMin)`, `primeraFranja`; `numero-documento.ts` por recorrido lineal, sin regex), migración `0100_buzon_sol_real.sql` (columnas, CHECK, 2 índices parciales, `buzon_ciclo_tomar` desde la definición de 0058, `interno.buzon_numero_documento`, relleno) con su snapshot y journal, y `packages/db` (`CicloBuzon.ventana` obligatoria, `insertarMensajeBuzon` escribe el número, `listarBandeja` filtra por `numero` y devuelve `numeroDocumento` obligatorio). T3 en verde contra PostgreSQL 16 local: `db:migrate` ×2 sin errores; `domain` 321, `db` 2 703 y `tests/aislamiento` (buzón, 12 archivos, 274) verdes; build y lint de `domain` y `db`. Desvíos: `EntradaMensajeBuzon.numeroDocumento` queda **opcional** (las pruebas de T3 lo omiten o pasan `undefined` a propósito: «sin valor escribe NULL»); el typecheck de `domain` falla solo en los envoltorios de `programacion{,.ramas}.spec.ts` (tipan `ventana` con `Parameters<…>` y ahora es obligatoria): arreglo solo de tipos pendiente de quien pueda tocar esas pruebas. T7 debe pasar `ventana` (`ciclo.ventana`) a `seleccionarVencidos` en `programar-buzon.ts`.

## T7 · Worker y backend
- **Contexto**: pruebas de T4; `apps/worker/src/adaptadores/adaptadores.module.ts`; procesadores `revisar-buzon`, `abrir-mensaje`, `programar-buzon`; `apps/backend/src/modules/buzon/{bandeja.controller,bandeja.service,mapeo}.ts`.
- **Hacer**: selección, puerta `SOL_PUERTA_BUZON`, chequeo de `DISPLAY`, `cerrarSesion` en `finally`, número de documento en la escritura y en la bandeja.
- **Hecho cuando**: T4 verde; suites de `worker` y `backend` verdes.

## T8 · Frontend
- **Contexto**: `apps/frontend/components/buzon/*`; `plan.md#contratos`.
- **Hacer**: columna «N.° de documento» y filtro en la bandeja (estilo A de 038); mensaje de `no_leido` al abrir: «Este mensaje no está leído en SUNAT. Ábrelo primero en SOL».
- **Hecho cuando**: pruebas de los componentes tocados, typecheck y lint verdes.
- **Hecho (T8)**: `shared`: `numero` (`PATRON_NUMERO_DOCUMENTO` = `^[0-9-]{6,30}$`) en `filtrosBandejaSchema`/`filtrosBandejaClienteSchema` y `numeroDocumento` (`string | null`, opcional al leer hasta que T7 lo emita; T7 puede volverlo obligatorio) en `filaBandejaSchema`. Frontend: columna «N.° de documento» (guion si es `null`), filtro de texto que solo se aplica con el patrón (aviso en español si no) y vive en la URL como `numero`; texto `MENSAJES_BUZON.noLeidoEnSol` asociado al código `no_leido` en `textoConflictoBuzon`. **Pendiente de T7/T12**: hoy el aviso solo sale si `POST …/abrir` responde 409 con `codigo: "no_leido"`; pero la apertura es un trabajo asíncrono y `MOTIVOS_TRABAJO` (shared) no tiene `no_leido`, así que T7 debe fijar cómo llega (409 previo o motivo del trabajo) y, si es motivo, ampliar el enum y el panel de trabajos.

## T9 · Prueba de contrato ampliada
- **Contexto**: `packages/sunat-sol/src/sol.contrato.spec.ts`; `packages/sunat-sol/README.md`; `spec.md` CA-14; 045 `resultados.md` (formato).
- **Hacer**: `SOL_CONTRATO_BUZON=listar|puerta|leer`. `listar`: captura completa, imprime páginas, filas, tiempos y pedidos abortados por tipo. `puerta`: exige que el primero sea no leído, dos capturas completas y compara no leídos (JSON) y contador de carpeta; imprime solo conteos. `leer` (P-1): abre un leído; falla si no hay ninguno, sin abrir otro. Cabecera corregida (O-7).
- **Hecho cuando**: excluida de `test`, `test:int` y CI; corre contra el SOL falso en los tres modos sin imprimir valores.
- **Hecho (T9)**: `packages/sunat-sol/src/sol.contrato.spec.ts` (cabecera corregida, O-7: `.env.contrato`, `SOL_CONTRATO_VISIBLE`, `SOL_CONTRATO_URL_INICIO`), `README.md` del paquete (pasos Windows con `.env.contrato`, los tres modos, advertencias), `.env.example` (`SOL_PUERTA_BUZON` comentado y ventana en BD) y `docs/03-arquitectura.md` §3. Sin tocar producción de `sunat-sol`, `apps/*` ni otros paquetes. Notas para T13:
  - **Cómo**: `SOL_CONTRATO_BUZON=listar|puerta|leer` corre una prueba aparte (sin la variable, la de login de 045); usa `PlaywrightSolPortal` por su puerto público (una sesión y un «Salir» por captura, `cerrarSesion` con el mismo objeto). Observa el contexto (`ctx.on("response")` sobre el `newContext` del pool; solo lee lo que ya viaja) para el contador de `listarCarpetas`, la forma del JSON y si el visor leyó algo; no pide nada propio.
  - **Salida**: solo conteos, «si/no», «iguales/distintos» y tiempos; `hora_lima`/`franja` (madrugada 00–06 o día) en la línea inicial para (a). Líneas `forma listNotiMenPag|listarCarpetas campo=… tipo=… presente=… distintos=…` (nombres enmascarados con `enmascararSegmento`, nunca valores) y `buzon abortado n=… motivo=… host=… ruta=… metodo=… recurso=…` (pedidos abortados agrupados; con `motivo=visor`, lo que la lista blanca frenó: confirma o descarta lo pendiente de T5 sobre estáticos del visor real). También salen si la prueba falla. Todo pasa por el filtro anti-canarios, que además descarta líneas con asuntos, códigos, remitentes y nombres de adjuntos leídos.
  - **`puerta`**: exige que el más reciente sea no leído (si no, falla tras la 1.ª captura, sin la 2.ª); `conjunto_no_leidos`, `contador_carpeta`, `perdidos`, `nuevos`, `primero_sigue_no_leido` y `PUERTA FAVORABLE | NO FAVORABLE | INCONCLUSA` (inconclusa si no se reconoce el contador: claves numéricas con «no leído» en `listarCarpetas`; si el real usa otro nombre, ajustar `contadoresCarpeta`). Cualquier diferencia falla la prueba (llegó correo nuevo = repetir). **`leer`**: lista hasta el primer leído y abre solo ese; sin leídos falla sin abrir otro; verifica `detalle ≤ 1`, `contenido ≤ 1`, `archivo ≤ adjuntos` y `marcaLeido=false`. `listar` y `puerta` fallan con `ALERTA` si una lectura de mensaje llega a la red (la guarda no la abortó).
  - **Verificado** contra el SOL falso (`SOL_CONTRATO_URL_INICIO` a 127.0.0.1, canarios en RUC, usuario, clave, asunto y contenido; Chromium sin ventana): `listar` (25 y 480 mensajes), `puerta` favorable, no favorable (se marcó leído entre capturas) y sin el primero no leído, `leer` con y sin adjunto, sin leídos, y JSON hostil (`formato`): 0 apariciones de los canarios en la salida; contadores del falso: `marcadosLeido` 0 y solo las lecturas de `leer`.

## T10 · Ronda adversarial
- **Contexto**: `spec.md`, interfaz pública de `sunat-sol`; luego el código de T5 y T7. 045 `adversarial.md` (ataques previos).
- **Hacer**: visor que pide el detalle por otra ruta o método, redirecciones, `codigoMensaje` repetido o en mayúsculas, speculation rules y `prefetch` (R2-1), JSON hostil, cursor manipulado desde BD, llegada a mitad, sesión que sobrevive al trabajo o se cruza entre clientes, permiso de lectura reutilizado (P-1), canarios. `*.adv.spec.ts`, unas 15 pruebas.
- **Hecho cuando**: hallazgos con severidad en `adversarial.md`.

## T11 · Corregir hallazgos
- **Contexto**: `adversarial.md`; archivos señalados.
- **Hacer**: hacer pasar los `*.adv.spec.ts`; 2.ª ronda (T10) solo con media/alta.
- **Hecho cuando**: adversariales verdes y sin regresiones.

## T12 · Verificación
- **Contexto**: `spec.md` CA; suites de los paquetes tocados.
- **Hacer**: evidencia por CA (prueba o comando) en `verificacion.md`.
- **Hecho cuando**: CA-1 a CA-13 y CA-15 con evidencia o con lo que falta listado.

## T13 · Contrato del usuario
- **Contexto**: README de `sunat-sol` (modo `contrato`); `spec.md` CA-14.
- **Hacer**: (a) `listar` de día y entre 00:00 y 06:00; (c) `leer` (P-1); (b) `puerta` cuando llegue un no leído real a un cliente que lo autorice por escrito; luego el usuario confirma en SOL, sin abrirlo, que sigue no leído. Formas y tiempos en `resultados.md`; ajustar selectores si hace falta.
- **Hecho cuando**: (a) y (c) favorables; (b) favorable o pendiente explícito (sin (b) no se fija `SOL_PUERTA_BUZON`).

## T14 · Revisión final
- **Contexto**: `spec.md`, `verificacion.md`, `resultados.md`, `adversarial.md`.
- **Hacer**: verificar cada CA con su evidencia y la deuda O-2 a O-7.
- **Hecho cuando**: veredicto y observaciones en `spec.md` § «Revisión».

## T15 · Cierre
- **Contexto**: `tasks.md`, `ESTADO.md`.
- **Hacer**: `cierre.md`, estados y commit.
- **Hecho cuando**: tablero actualizado y árbol limpio.
