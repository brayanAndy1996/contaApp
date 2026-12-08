# Plan 032 · Enviar a SUNAT y seguir el ticket

Supone P-1 a P-10 con la recomendación de la spec, P-5 y P-11 según la decisión del usuario del 2026-12-08 (D-1 a D-7 y «Contratos fijados por la oleada 1», al final) y P-12 con la recomendación (decisión del usuario 2026-12-08). Migraciones desde la **siguiente libre al implementar** (hoy 0102: la 043 usó 0100 y 0101; confirmar con `ls packages/db/migrations` y el diario).

## Archivos
| Acción | Ruta | Para qué |
|---|---|---|
| modificar | `packages/sunat/src/puertos.ts` | Puerto `SireEscritura` (abajo) |
| crear | `packages/sunat/src/mock/sire-escritura.mock.ts` | Mock con guion de estados y errores, centinelas por RUC como 009 |
| crear | `packages/sunat/src/http/{tus,sire-escritura.http}.ts` | Cliente TUS 1.0 mínimo (P-3) y adaptador; reutiliza `transporte`, `ticket` y `zip-seguro` de 041 |
| crear | `packages/sunat/src/http/pruebas/servidor-tus-falso.ts` | Servidor TUS falso (creación, `PATCH`, `HEAD`, cortes programados) |
| crear | `packages/db/migrations/NNNN_envio_sire.sql` · `src/schema/envios.ts` · `src/envios/*` | `envio_sire`, `envio_sire_error`, `envio_confirmacion`, bandera por estudio, estado de periodo `enviado`, funciones acotadas |
| modificar | `packages/shared/src/{acceso/permisos,acceso/roles,auditoria/acciones}.ts` · crear `envios/{esquemas,vistas}.ts` | `sire.enviar`, acciones de auditoría, DTO |
| modificar | `packages/queue/src/catalogo.ts` | `sire.reemplazo.enviar` (sin reintento tras subir), `sire.ticket.consultar` (diferido), `sire.propuesta.aceptar`, `sire.preliminar.registrar` |
| crear | `apps/worker/src/trabajos/procesadores/{enviar-reemplazo,consultar-ticket,aceptar-propuesta,registrar-preliminar}.ts` | Procesadores |
| modificar | `apps/worker/src/adaptadores/adaptadores.module.ts` | `SIRE_ESCRITURA=off\|mock\|http` (por defecto `off`; `mock` prohibido en producción) |
| crear | `apps/backend/src/modules/envios/*` | Endpoints (abajo), guardas, auditoría |
| modificar | `apps/backend/src/modules/archivos/*`, `modules/{compras,ventas}` (reabrir) | 409 con envío no final (R-7); estado `enviado` |
| crear | `apps/frontend/components/envios/{boton-enviar,confirmar-envio,estado-envio,errores-envio}.tsx` · `lib/envios.ts` | Pantalla dentro de la del archivo de 012b |
| modificar | `apps/backend/src/modules/plataforma/*` | Bandera de escritura por estudio (super-admin) |
| crear | `tests/e2e/envio-sire.spec.ts` | CA-14 |

## Contratos
```ts
// @contapp/sunat — separado de SireApiClient para que la lectura nunca escriba
// nombreArchivo: el `nombreZip` de archivo_generado, oficial de la 043: LE{RUC}{AAAAMM}00{080400|140400}02{O}{I}{M}2.zip (TXT interno `…2.TXT`)
export interface SolicitudReemplazo { ruc: string; periodo: string; libro: LibroSire; nombreArchivo: string; zip: Uint8Array }
export interface TicketSire { numTicket: string }
export type EstadoTicketSire =
  | { estado: "en_proceso"; codigo: "01" | "02" | "05" }
  | { estado: "con_errores"; reportes: ArchivoReporteSire[] }
  | { estado: "sin_errores" }
  | { estado: "desconocido" };
export interface SireEscritura {
  reemplazarPropuesta(token: TokenSire, s: SolicitudReemplazo): Promise<TicketSire>;   // ErrorEnvioIncierto si se cortó tras crear la subida
  aceptarPropuesta(token: TokenSire, s: { ruc: string; periodo: string; libro: LibroSire }): Promise<TicketSire>;
  registrarPreliminar(token: TokenSire, s: { ruc: string; periodo: string; libro: LibroSire }): Promise<TicketSire | { requiereNoDomiciliados: true }>;
  consultarTicket(token: TokenSire, s: { periodo: string; numTicket: string }): Promise<EstadoTicketSire>;
  buscarTicketPorArchivo(token: TokenSire, s: { periodo: string; nomArchivoImportacion: string }): Promise<TicketSire | null>;
  descargarReporte(token: TokenSire, s: { periodo: string; numTicket: string; reporte: ArchivoReporteSire }): Promise<Uint8Array>;
}
export class ErrorEnvioIncierto extends ErrorTransitorio {}   // el ejecutor NO lo reintenta (decidirTrasError lo trata como final)
```
HTTP (bajo `/clientes/:clienteId/periodos/:periodo/{compras|ventas}`; `ClienteScopeGuard`, `no-store`):
| Método y ruta | Permiso | Respuesta |
|---|---|---|
| `POST …/envios/preparar` `{versionId, operacion: reemplazar\|aceptar\|preliminar}` | `sire.enviar` | 200 `{confirmacionId, expiraEn, resumen}` · 409 `escritura_apagada`/`version_no_vigente`/`formato_no_oficial`/`envio_en_curso` |
| `POST …/envios/confirmar` `{confirmacionId, sha256Zip, periodoEscrito}` | `sire.enviar` | 202 `{envioId, jobId}` · 409/422 |
| `GET …/envios` · `GET …/envios/:envioId` | `clientes.ver` | historial y estado (ticket, errores paginados ≤ 200) |
| `POST …/envios/:envioId/verificar` | `sire.enviar` | 202 `{envioId, jobId}` (encola `sire.ticket.consultar`; solo `incierto`, `sin_respuesta` o `estado_desconocido`; otro → 409 `estado_no_verificable`) |
| `GET …/envios/:envioId/reporte` | `clientes.ver` | adjunto del reporte de errores |

Tabla `envio_sire`: `id`, `tenant_id`, `cliente_id`, `periodo`, `libro`, `operacion`, `archivo_id` (FK a `archivo_generado`), `sha256_zip`, `nom_archivo`, `estado` (no finales `pendiente|subiendo|en_proceso|incierto|sin_respuesta|estado_desconocido`; finales `con_errores|sin_errores|rechazado|cancelado|requiere_no_domiciliados`; P-11), `num_ticket`, `cod_estado_sunat`, `proxima_consulta`, `sin_coincidencia_en` (D-4), `creado_por`, fechas; índice único parcial «un no final por (tenant, cliente, periodo, libro)» sobre los 6 no finales. `envio_sire_error`: `cod`, `mensaje` (≤ 500), `linea`. `envio_confirmacion`: un solo uso, 5 min. RLS `ENABLE + FORCE`; backend no escribe estados del worker; transiciones solo por funciones acotadas.

## Decisiones
- Puerto aparte y variable aparte (`SIRE_ESCRITURA`): la lectura de 041 nunca tiene camino de escritura, y apagar la escritura no apaga las descargas.
- TUS propio (P-3): `POST` creación (`Tus-Resumable: 1.0.0`, `Upload-Length`, `Upload-Metadata` = pares `clave base64` separados por coma, en el orden del manual) → `Location` validada contra el host de SUNAT → un `PATCH` (`Content-Type: application/offset+octet-stream`, `Upload-Offset: 0`); `HEAD` solo para «Verificar». El ticket sale del cuerpo o de la cabecera según el piloto (P-4).
- Como máximo una vez (R-3): el procesador marca `subiendo` en BD **antes** de la primera petición; cualquier fallo posterior es `ErrorEnvioIncierto` → `incierto`, sin reintento.
- Seguimiento diferido: `sire.ticket.consultar` con `disponible_desde = proxima_consulta` (R-6) en vez de sondear dentro del trabajo; la cola `sire` no queda ocupada.
- El worker relee el ZIP del almacenamiento (`packages/storage`) y compara SHA-256 con `archivo_generado` y con la confirmación.
- Reporte de errores: con los límites de `zip-seguro` (041); el archivo va al almacenamiento del estudio; se muestran hasta 200 errores.
- Interruptor doble (P-6): el backend lo mira en `preparar` y `confirmar`; el worker, al empezar y justo antes del `POST` TUS.
- Nombre y libro (P-1, resuelta por la 043): el nombre se toma de `archivo_generado` tal como lo generó el formato oficial (`LE{RUC}{AAAAMM}00{080400|140400}02{O}{I}{M}2.zip`, libro `080400` RCE y `140400` RVIE); 032 no lo vuelve a armar. Un periodo sin operaciones es un TXT de 0 bytes con `I=0` (043 R-3); el ZIP no pesa 0 KB. El `codLibro` de los metadatos sigue P-2 hasta el piloto.

## Riesgos
- Primer envío real sin entorno de pruebas → piloto supervisado (P-4); toda la suite corre contra mock y servidores falsos.
- Formato de importación: oficial desde la 043 (PVSIRE válido el 2026-12-06), P-1 resuelta. La guarda `formato_no_oficial` se mantiene para versiones viejas provisionales. El PVSIRE no valida lo que SUNAT cruza al recibir (propuesta, CAR, estado de los comprobantes): se ve recién en el piloto (P-4).
- Manual contradictorio (P-2) → 422 detiene y se ajusta a mano; no hay prueba automática de valores alternativos.
- Envío duplicado por doble clic o reintento → índice único parcial, `confirmacionId` de un solo uso y R-3.

## Decisiones del 2026-12-08 (tras la oleada 1)
- **D-1 · Auditoría dentro de las funciones acotadas** (patrón de 026, 0056, 0093, 0095 y 0098): cada función audita con `public.auditoria_registrar` en la misma transacción que el cambio; la migración amplía `auditoria_accion_valida` con las 9 acciones. `preparar` → `envio.preparado`; `confirmar` → `envio.confirmado` (y `envio.finalizado` `{estado: cancelado, motivo: reenvio}` del `incierto` que cancela, D-4); `transicionar` → `envio.ticket_recibido` (primer ticket de un reemplazo), `envio.propuesta_aceptada` / `envio.preliminar_registrado` (ticket de esas operaciones), `envio.incierto`, `envio.verificado` (toda salida de `incierto`, `sin_respuesta` o `estado_desconocido` tras «Verificar»/«Consultar de nuevo», y `incierto → incierto` sin coincidencia), `envio.finalizado` (todo estado final); `auth.estudio_escritura_sire_fijar` → `plataforma.escritura_cambiada` `{habilitada}` (como 0093). `datos` sin RUC, SHA-256 completo, token ni texto de SUNAT. El backend no escribe auditoría de 032 por su cuenta; la notificación al creador al llegar a un final la crea el worker (017), fuera de la función.
- **D-2 · R-7 también en BD: confirmado.** Triggers en `compra_periodo`/`venta_periodo` (salir de `generado|enviado` hacia `abierto|revisado`) y en `archivo_generado` (INSERT) → `CA409 envio_en_curso` si existe un no final del (cliente, periodo, libro). Es lo único que cierra la carrera `confirmar` ∥ reabrir (T2 la prueba); el 409 del backend queda para el mensaje. `confirmar` y los triggers toman el lock de la fila del periodo en el mismo orden (periodo, luego envío) para no producir `40P01`.
- **D-3 · Máquina de estados** (`envio_sire_transicionar`, worker): `pendiente → subiendo | cancelado`; `subiendo → en_proceso` (con ticket) `| incierto | rechazado` (con errores) `| requiere_no_domiciliados` (solo operación `preliminar`); `en_proceso` y `estado_desconocido → en_proceso | con_errores | sin_errores | estado_desconocido | sin_respuesta`; `sin_respuesta → en_proceso | con_errores | sin_errores | estado_desconocido`; `incierto → en_proceso` (con ticket: hubo coincidencia) `| incierto` (sin coincidencia, D-4). Desde un final, o `incierto → cancelado` por esta vía: `CA409 transicion_invalida`.
- **D-4 · Reenviar desde `incierto`** (P-11): `transicionar(incierto → incierto)` sin ticket fija `sin_coincidencia_en = now()`. Con eso, `preparar` no cuenta ese `incierto` como `envio_en_curso`, y `envio_sire_confirmar` del nuevo envío bloquea la fila (`FOR UPDATE`), la pasa a `cancelado` y crea el nuevo `pendiente` en la misma transacción; si el `incierto` ya salió (coincidencia tardía) → `CA409 envio_en_curso` y la confirmación no se consume. Un `incierto` sin verificar sigue bloqueando (`envio_en_curso`). La vista expone `sinCoincidenciaEn` para mostrar «Reenviar».
- **D-5 · Purga del cliente (037)**: las tres tablas entran en `CLASIFICACION` como `purga` (filtro del cliente; `envio_sire_error` por su padre `envio_sire`); `contapp_purgador` con `SELECT, DELETE` exactos en ellas; `envio_sire_error` entra en `SOLO_INSERCION` (trigger D-2 de 037, sin UPDATE); `ORDEN_PURGA`: `envio_sire_error`, `envio_confirmacion`, `envio_sire` antes de `archivo_generado`; `cliente_purgar` las borra. El reporte de errores (P-8) va a una clave determinista sin columna nueva; la clave la fija D-10.
- **D-6 · Permiso (P-5)**: `sire.enviar` en Dueño y Administrador; asignable a roles propios: el catálogo de permisos de roles propios en BD (030) lo suma y los conteos pasan de 23 a 24 asignables.
- **D-7 · `verificar`** reutiliza `sire.ticket.consultar` (`idempotente: true`): el procesador mira el estado del envío (`incierto` → `buscarTicketPorArchivo`; `sin_respuesta`/`estado_desconocido` → `consultarTicket`). No hay tipo de cola nuevo.

## Contratos fijados por la oleada 1 (aceptados salvo lo marcado)
- **T1 (`sunat`)**: `ErrorEnvioIncierto` (transitorio, final para el ejecutor) y `ErrorEnvioRechazado` (`errores: {cod, mensaje}[]`, ≤ 200, ≤ 500, sanitizados); `codificarMetadatosTus`, `subirTus`, `consultarSubidaTus`; `Location` del mismo origen o `ErrorEnvioIncierto` sin PATCH; `HttpSireEscritura` y `MockSireEscritura` (`fallar`, `guionarTicket`, `marcarNoDomiciliados`, centinelas 7/8/9). Aceptados.
- **T2 (BD)**: tablas y columnas de `envios-soporte.ts`, funciones `public.envio_sire_{preparar,confirmar,transicionar}` y `auth.estudio_escritura_sire_fijar` con sus firmas, SQLSTATE `42501/P0002/55000/22023/CA409/CA422` y motivos `envio_sire: <motivo>`, bandera `tenant.escritura_sire`, `enviado` escrito por `transicionar` (`sin_errores` de un reemplazo), R-7 en BD. Aceptados **con cambios**: (1) `EN_CURSO` = los 6 no finales y `FINALES` = los 5 finales (P-11); (2) transiciones de D-3; (3) columna `sin_coincidencia_en timestamptz NULL` y reenvío de D-4; (4) auditoría de D-1; (5) `contapp_purgador` según D-5 (deja de «ignorarse»).
- **T3 (`shared`, `queue`)**: `sire.enviar` (25 permisos; Dueño 25, Admin 24), 8 acciones `envio.*` + `plataforma.escritura_cambiada` (80), `OPERACIONES_ENVIO`, `ESTADOS_ENVIO`, `prepararEnvioSchema`, `confirmarEnvioSchema`, `CODIGOS_ERROR_ENVIO`, `errorEnvioSchema`, `MAX_ERRORES_ENVIO`, `MAX_MENSAJE_ERROR_ENVIO`, vistas (`resumenEnvio`, `prepararEnvioRespuesta`, `confirmarEnvioRespuesta`, `errorSunatEnvio`, `envioVista`, `envioDetalle`), 4 tipos de cola `{envioId}` con `idempotente` (`false` las tres escrituras, `true` la consulta). Aceptados **con un cambio**: `envioVistaSchema` suma `sinCoincidenciaEn: ISO-8601 | null` (D-4), y `shared` exporta `ESTADOS_ENVIO_NO_FINALES` (6) y `ESTADOS_ENVIO_FINALES` (5) para que backend y frontend usen la misma lista.

## Decisiones tras la oleada 2 (2026-12-08)
Resuelven las dudas de T4–T7 antes de T10–T12. Criterio: como máximo una vez, nunca reenviar por inferencia, mínimo cambio en contratos ya probados, sin secretos.
- **D-8 · Ticket repetido por nombre** (el nombre oficial se repite entre envíos del mismo periodo y libro): `buscarTicketPorArchivo` suma el campo opcional `excluirTickets?: readonly string[]` (sin él, igual que hoy). Adaptador y mock revisan **todas** las páginas, descartan los excluidos y devuelven: 0 → `null`; 1 → `{numTicket}`; ≥ 2 → `ErrorPortalSire("respuesta_inesperada")` (ambiguo: no se afirma nada, como cuando no se pueden revisar todas las páginas). El worker pasa todos los `num_ticket` de `envio_sire` del (cliente, periodo, libro). Ambiguo = el envío sigue `incierto` **sin** `sin_coincidencia_en` (no habilita «Reenviar»; ver U-4). El cambio en `sunat` lo hace T10.
- **D-9 · P-12 sin listar tickets**: el puerto no cambia. La lista de tickets del periodo trae también los de descarga (041) y no se sabe aún el `codProceso` de aceptar/preliminar, así que ningún ticket se identifica sin ambigüedad: «Verificar» de aceptar/preliminar deja `incierto` con `sin_coincidencia_en` y audita `envio.verificado` `{coincidencia: false}` (como ya fija T4). T22 anota el `codProceso` de esos tickets; si lo identifica, otra spec añade el emparejamiento.
- **D-10 · Clave del reporte** (reemplaza la de D-5): `envios/{tenant}/{cliente}/{envioId}.zip`, armada solo por `rutaReporteEnvio(tenantId, clienteId, envioId)` de `packages/storage` (tres uuid, como `rutaArchivo`). `validarRuta` la acepta y `envios` entra en `AREAS_CLIENTE`, así `prefijosCliente` la incluye y la purga 037 la borra. Sin columna nueva. El cambio en `storage` lo hace T10.
- **D-11 · Lectura de la bandera para la UI**: `GET /acceso/escritura-sire` → 200 `{habilitada: boolean}` (`escrituraSireVistaSchema` estricto en `shared`), `no-store`, cualquier miembro del estudio activo (como `/acceso/yo`; sin estudio activo, 404). No toca el esquema de `/acceso/yo`. Ocultar el botón es comodidad: el backend vuelve a mirar en `preparar` y `confirmar`. Lo hace T11 (backend + `shared`).
- **D-12 · Ruta de escritura de la bandera**: se acepta la de T5, `PUT /plataforma/estudios/:tenantId/escritura-sire` `{habilitada}` (solo super-admin).
- **D-13 · «Reenviar» y envío activo en el frontend**: `BotonEnviar` suma `reenvio?: boolean` → etiqueta «Reenviar a SUNAT», mismo flujo `preparar` → `confirmar` (el backend decide). `lib/envios.ts` exporta `envioActivo(lista)` (puro): el no final si existe; si no, el más reciente. La página muestra el historial (`GET …/envios`) y ofrece «Reenviar» solo si el activo es `con_errores`, `rechazado` o `incierto` con `sinCoincidenciaEn`. Sin componente nuevo de historial.
- **D-14 · SSE sin `envioId`**: se acepta lo de T6: ante un evento de los 4 tipos de trabajo de envío del mismo cliente, la pantalla vuelve a pedir el detalle. No cambia el evento de 017.
- **D-15 · `formato_no_oficial` vs `version_provisional`**: `formato_no_oficial` cubre `provisional = true` y formato `oficial: false` (desde la 043 son la misma condición). `version_provisional` queda reservado en `CODIGOS_ERROR_ENVIO` sin emisor (no se quita para no tocar T3/T9).
- **D-16 · Precedencia de `envio_en_curso`**: se acepta lo de T5: en `generar` (y en `reabrir`) va antes de `estado_invalido`, porque el periodo de un envío en curso siempre está `generado` y taparía el motivo real.
- **D-17 · Precondiciones** (en `preparar`; `confirmar` las repite): reemplazar → periodo `generado` (R-1). Aceptar → periodo `generado` y 0 cambios en el resumen de la vigente (`hay_cambios_pendientes`). Preliminar → periodo `generado` o `enviado` (si no, `periodo_no_generado`) y el último envío final de operación `reemplazar` o `aceptar` del (cliente, periodo, libro) es `sin_errores` y posterior a la creación de la versión vigente (si no, `sin_ticket_sin_errores`). Así cuenta el ticket sin errores de aceptar (CA-9 dice «un ticket sin errores», no solo de reemplazo) y no se registra el preliminar de una versión vieja.
- **D-18 · `subiendo` ante `ErrorCredencial` o `ErrorDatos` del puerto** (los tres procesadores de escritura): → `incierto` (D-3 ya lo permite), audita `envio.incierto` y propaga el error original (008 marca la credencial). La petición pudo salir; «Verificar» y, sin coincidencia, «Reenviar» con nueva confirmación. El worker valida RUC, periodo y nombre **antes** de marcar `subiendo`, así un `ErrorDatos` después es solo defensa.
- **D-19 · Origen de las 24 h (R-6)**: `creado_en`; la espera sale de la antigüedad (5 s, 15 s, 30 s, 60 s, luego 5 min), sin contador. El tope se mira solo si el envío ya estaba `en_proceso` antes de la consulta. Una salida manual («Verificar», «Consultar de nuevo») que deja `en_proceso` con más de 24 h encola una consulta más a 5 min; si sigue en proceso, vuelve a `sin_respuesta`.
- **D-20 · Resultado del trabajo**: `rechazado`, `cancelado` y los finales de SUNAT terminan el trabajo **completado** con `{envioId, estado, motivo?}`. Solo `incierto` lanza `ErrorEnvioIncierto` (final para el ejecutor: `decidirTrasError` no lo reintenta); `ErrorCredencial` y los transitorios previos a `subiendo` se propagan (008).
- **D-21 · Consultar con la escritura apagada**: el seguimiento solo depende de `SIRE_ESCRITURA` (la bandera del estudio no lo detiene: no escribe; el backend no la mira en `verificar`). Con `off`, el procesador no llama a SUNAT: un `en_proceso` con menos de 24 h se vuelve a encolar con la espera normal y con 24 h o más pasa a `sin_respuesta` sin consultar; los demás estados no cambian (`motivo: escritura_apagada`). Así ningún envío queda `en_proceso` sin trabajo pendiente.
- **Alcance de T10 recordado** (sin decisión nueva): notificación al creador al llegar a un final (CA-10), `decidirTrasError` (D-20), registro de los 4 procesadores en `iniciar.ts`, `.env.example` con `SIRE_ESCRITURA=off`; `ErrorEnvioIncierto` por 401 en el `PATCH`, estado inesperado o aceptar/preliminar sin ticket → `incierto` (nota de T7).

**Pruebas rojas que cambian** (las escribe un tester en T9b, antes de T10–T12; ninguna más cambia):
- `packages/sunat/src/http/sire-escritura.http.spec.ts` y `packages/sunat/src/mock/sire-escritura.mock.spec.ts`: casos nuevos de D-8 (excluidos descartados, ≥ 2 coincidencias → `ErrorPortalSire`, revisa todas las páginas aunque ya encontró una). Los casos actuales no cambian.
- `apps/worker/src/trabajos/procesadores/consultar-ticket.int.spec.ts`: la ruta del reporte (líneas 37, 177 y 186) pasa a `envios/{T}/{C}/{envioId}.zip` (D-10); casos nuevos de D-8 (ticket anterior conocido con el mismo nombre → sin coincidencia; dos desconocidos → sigue `incierto` sin `sin_coincidencia_en`), D-19 (salida manual con más de 24 h) y D-21 (`off`: reencola antes de 24 h, `sin_respuesta` después, sin puerto).
- `apps/worker/src/trabajos/procesadores/enviar-reemplazo.int.spec.ts`: el `it.todo` de la línea 330 pasa a casos de D-18; en `aceptar-propuesta.int.spec.ts` y `registrar-preliminar.int.spec.ts` el caso «credencial rechazada por SUNAT» suma que el envío queda `incierto`.
- `packages/storage`: `envios-032.spec.ts` nuevo (`rutaReporteEnvio`, `validarRuta`, prefijo); `purga.spec.ts:87` e `importaciones.spec.ts:92` suman `envios/{t}/{c}/` a la lista cerrada de prefijos.
- `apps/backend/test/soporte-envios.ts:47-48`: `rutaReporteEnvio` con la clave de D-10 (pide `clienteId`; ajustar la llamada de la línea 329).
- `apps/backend/src/modules/envios/preparar.int.spec.ts`: casos nuevos de D-17 (preliminar tras aceptar `sin_errores` con periodo `generado` → 200; con el `sin_errores` anterior a la versión vigente → 409 `sin_ticket_sin_errores`) y un rol propio con `sire.enviar` → 200 (duda de T5).
- `apps/backend/src/modules/acceso/escritura-sire-032.int.spec.ts` nuevo (D-11) y `packages/shared/src/envios/vistas-032.spec.ts` (`escrituraSireVistaSchema`).
- `apps/frontend/pruebas/envios.ts` (`MENSAJES_ENVIO.reenviar = "Reenviar a SUNAT"`), `components/envios/boton-enviar.spec.tsx` (modo `reenvio`) y `lib/envios.spec.ts` nuevo (`envioActivo`, lectura de la bandera) (D-11, D-13).

**Decididas por el usuario 2026-12-08: U-1 a U-5 con la recomendación entre corchetes.** U-3 y U-5 cambian BD y pruebas (T8b, T9b).
- **U-1 · ¿Reenviar tras `sin_errores`?** [No: el periodo queda `enviado` y `preparar` de reemplazo responde `periodo_no_generado`; para enviar otra vez se reabre (P-10) y se regenera.]
- **U-2 · ¿Repetir tras `requiere_no_domiciliados`?** [Sí, solo «Registrar preliminar», con nueva doble confirmación, tras completar los no domiciliados en el portal; D-17 ya lo permite.]
- **U-3 · Reabrir desde `enviado`** (P-10 lo admite; falta la forma): [`reabrirPeriodoSchema` suma `confirmarEnviado: true`, sin él 409 `requiere_confirmacion_enviado` con el aviso «SUNAT ya tiene esa versión»; auditado. Hasta decidirlo, T11 deja reabrir desde `enviado` en 409 como hoy.]
- **U-4 · Verificación ambigua** (D-8, dos o más tickets desconocidos con el mismo nombre, p. ej. subidas a mano en el portal): [Sigue `incierto` sin «Reenviar» y la pantalla dice «Hay varios envíos con este nombre en SUNAT: revísalo en el portal»; la salida (cancelarlo a mano) queda para soporte en otra spec.]
- **U-5 · ¿`sin_errores` de aceptar deja el periodo `enviado`?** P-10 dice «con ticket sin errores»; T2/T8 lo limitan a reemplazo. [Sí, también `enviado`: cambiaría la función de T8 y el caso de `consultar-ticket.int.spec.ts:170`; D-17 funciona igual en ambos casos.]

## Supuestos a confirmar en el piloto (T22)
- Ticket de la subida: cuerpo JSON `{numTicket}` de la respuesta del `PATCH` o, si no, cabecera `numTicket` (T1).
- Rutas de aceptar y registrar preliminar: `POST` bajo `/rce/` (compras) o `/rvie/` (ventas) con `acepta…` / `…preliminar…` en la ruta; la ruta exacta sale del manual en T7 y se confirma en T22.
- «Debe completar no domiciliados»: código `1136` con ese mensaje (supuesto de T1) → `requiere_no_domiciliados`.
- `codLibro` de los metadatos `080000`/`140000` y demás valores de P-2; formato del reporte (P-8); emparejamiento de aceptar/preliminar (P-12).
- `codProceso` de los tickets de aceptar y de preliminar en la consulta de tickets (D-9) y si el portal repite tickets con el mismo `nomArchivoImportacion` (D-8, U-4).
