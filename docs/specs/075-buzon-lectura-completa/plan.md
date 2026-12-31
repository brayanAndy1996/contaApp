# Plan 075 · Buzón SOL: lectura completa autorizada por cliente y constancias legibles

## Dónde vive hoy «solo se abre lo ya leído»
- Backend: `apps/backend/src/modules/buzon/solicitud.service.ts:107` (409 `no_leido` sin encolar si `soloAbrirLeidosEnSunat()`, `apps/backend/src/config/buzon-real.ts:5`).
- Adaptador: `packages/sunat-sol/src/sol-portal.playwright.ts:469,476,481` (`ErrorPortalSol("no_leido")` por sesión, recorrido y confirmación) y `:499` (`updateLeido` ⇒ `ErrorMarcadoSol`); permiso de una sola vez en `src/guardas.ts:157,192`.
- Worker: `apps/worker/src/trabajos/procesadores/abrir-mensaje.ts:91-122` no mira el leído (confía en el adaptador); `revisar-buzon.ts` nunca abre (cabecera, CA-4 de 023).
- Puerta: `apps/worker/src/adaptadores/adaptadores.module.ts:383-409` (producción sin `SOL_PUERTA_BUZON` ⇒ `SolPortalNoDisponible`, `packages/sunat-sol/src/no-disponible.ts:15`).

## Archivos
| Acción | Ruta | Para qué |
|---|---|---|
| crear | `packages/db/migrations/0117_buzon_lectura_completa.sql` | columnas, guarda, auditoría, permiso, marca de apertura fallida |
| modificar | `packages/db/src/schema/{clientes,buzon}.ts`, `schema/acceso.ts:93`, `schema/auditoria.ts:10` | columnas, CHECK del catálogo de permisos y de acciones |
| crear | `packages/db/src/buzon/lectura-completa.ts` | `leerLecturaCompleta`, `fijarLecturaCompleta`, `candidatosAperturaBuzon`, `marcarAperturaFallidaBuzon` |
| modificar | `packages/domain` (buzón) | `TOPE_APERTURAS_REVISION = 10`, `MS_APERTURAS_REVISION` |
| modificar | `packages/shared/src/acceso/{permisos,combinacion,efectivos.casos}.ts`, `auditoria/acciones.ts:7` | permiso y acciones nuevas |
| crear | `packages/shared/src/buzon/presentar.ts`, `buzon/autorizacion.ts` | `presentarContenidoBuzon`, esquemas de la casilla |
| modificar | `packages/shared/src/clientes/esquemas.ts:49` | `ClienteDto.lecturaBuzon` |
| modificar | `packages/sunat/src/puertos.ts:120-129` | opción `lecturaCompleta` |
| modificar | `packages/sunat-sol/src/sol-portal.playwright.ts`, `no-disponible.ts` | apertura autorizada; `SolPortalSoloAutorizados` |
| modificar | `apps/worker/src/adaptadores/adaptadores.module.ts` (`SolPortalLimitado:335`, `:405`) | puerta P-2; reenviar la opción |
| crear | `apps/worker/src/trabajos/procesadores/apertura-buzon.ts` | `obtenerYGuardarMensaje`: pasos (2)-(4) de `abrir-mensaje.ts:118-230` extraídos, sin login propio |
| modificar | `apps/worker/src/trabajos/procesadores/{abrir-mensaje,revisar-buzon}.ts`, `iniciar.ts:451,457` | autorización al ejecutar; aperturas dentro de la revisión |
| crear | `apps/backend/src/modules/buzon/autorizacion.service.ts` | casilla |
| modificar | `apps/backend/src/modules/buzon/{buzon.controller,solicitud.service}.ts`, `modules/clientes/clientes.service.ts` | endpoint, 409 condicionado, DTO |
| crear | `apps/frontend/components/clientes/activar-buzon.tsx` | casilla + confirmación |
| modificar | `apps/frontend/app/(app)/clientes/[clienteId]/page.tsx:206`, `components/buzon/detalle-mensaje.tsx:210`, `lib/auditoria.ts` | ficha, constancia legible, etiquetas |
| modificar | `docs/guia/14-buzones-sol.md:184,353` | plazos y casilla |

## Contratos
- **BD (0117)**, tabla `cliente`: `buzon_lectura_completa boolean not null default false`, `buzon_lectura_por uuid null` (FK usuario, `on delete set null`), `buzon_lectura_en timestamptz null`; CHECK `buzon_lectura_completa = (buzon_lectura_en is not null)`.
- **Guarda** `BEFORE UPDATE` en `cliente`: cambiar esas columnas con `current_user <> 'contapp_backend'` ⇒ 42501 (el worker tiene UPDATE en `cliente` desde 0002:38).
- **Auditoría**: `auditoria_capturar_cliente()` (0045:129) suma `buzon.lectura_activada` / `buzon.lectura_desactivada` con `{antes, despues}`; actor `app.user_id`. Ambas acciones en el CHECK (`NOT VALID`, como 0115:51) y en `ACCIONES_AUDITORIA`/`ACCIONES_AUDITORIA_BD`.
- **Permiso** `buzon.autorizar_lectura` (tras `buzon.atender`), requiere `buzon.ver` y `clientes.ver`. Mismo recorrido que `sire.enviar` (0106:786-812): CHECK `rol_permiso_catalogo`, `acceso.permisos_asignables()`, `acceso.combinacion_valida()`. Dueño y Administrador lo reciben solos (`roles.ts`: `ADMIN` = catálogo − `plan.gestionar`); Contador, Asistente y Lectura no.
- **`buzon_mensaje.apertura_auto_fallida_en timestamptz null`** + `GRANT UPDATE (apertura_auto_fallida_en) TO contapp_worker` (como 0054:125; el trigger `buzon_mensaje_inmutable` no la nombra). Solo la fija la revisión ante un fallo determinista de una apertura automática.
- **Candidatos** (`candidatosAperturaBuzon(tx, clienteId, tope)`, SELECT del worker dentro de `withTenant`): mensajes del cliente con `contenido_ruta is null` y `apertura_auto_fallida_en is null`, `fecha desc, id desc`, `limit` = `TOPE_APERTURAS_REVISION` (10, constante del dominio; el repositorio rechaza un tope mayor). Sin función de encolado: 0117 no crea ninguna.
- **Puerto**: `listarMensajes(cred, {cursor, limite, lecturaCompleta?: true})`, `obtenerMensaje(cred, id, {maxBytesAdjunto, maxBytesMensaje, lecturaCompleta?: true})`. Sin la opción, todo como 046.
- **HTTP**: `PUT /clientes/:clienteId/buzon/lectura-completa` · `@Permiso("buzon.autorizar_lectura")` · cuerpo `{activa: boolean, confirmo?: true}` estricto (`activa: true` sin `confirmo` ⇒ 400 `confirmacion_requerida`) · 200 `LecturaBuzonDto {activa, activadaPor: string|null (nombre), activadaEn: string|null}`. `GET /clientes/:id` suma `lecturaBuzon: LecturaBuzonDto`.
- **Shared**: `presentarContenidoBuzon(contenido: string): {tipo:"texto", texto} | {tipo:"constancia", titulo, parrafos: string[]} | {tipo:"aviso", texto}`.

## Decisiones
- D-1 · **Adaptador**: con `lecturaCompleta: true` se saltan los tres `no_leido` y `updateLeido` no es alerta; devuelve `marcaLeido: !leidoAntes || updateLeido` (así `escritura.ts:86` lo deja «Leído en SUNAT»). Sin la opción, idéntico a hoy (CA-6). Guardas y permiso de una sola vez no cambian.
- D-2 · **Puerta (P-2)**: en producción sin `SOL_PUERTA_BUZON`, `solPortalDesdeEntorno` devuelve `SolPortalSoloAutorizados(real)`: `listarMensajes`/`obtenerMensaje` delegan solo con `lecturaCompleta: true`; si no, `no_disponible` sin tocar la credencial. `obtenerDeclaraciones621` sigue `no_disponible`. Con la puerta, el real directo. `SolPortalLimitado` reenvía la opción.
- D-3 · **Botón «Abrir en SUNAT» (su propio trabajo, CA-5)**: `abrir-mensaje` lee `lecturaCompleta` del cliente en el mismo `withTenant` de (1). Con `SOL_PORTAL=playwright`, mensaje no leído en BD y sin autorización ⇒ `ErrorPortalSol("no_leido")` **antes de descifrar** (nada a SUNAT). Pasa `lecturaCompleta` al puerto solo si es `true` en ese momento. El 409 del backend es solo de interfaz.
- D-4 · **Aperturas dentro de `sol.buzon.revisar` (decisión del orquestador: un login y un «Salir» por revisión)**. La revisión lee la autorización en (1) y la pasa a `listarMensajes`. Tras guardar el estado (5) y antes del `finally` que cierra la sesión (`revisar-buzon.ts:299-306`), si la captura terminó bien: lee candidatos y, por cada uno, en un `withTenant` corto **vuelve a leer la autorización** (si se apagó, el lote termina) y llama a `obtenerYGuardarMensaje` con la **misma credencial** (misma sesión del adaptador) y `lecturaCompleta: true`. Cada apertura guarda contenido y adjuntos como hoy y deja `buzon.contenido_obtenido` con actor el trabajo de revisión. El aviso de crítico (024) no cambia (P-4).
- D-5 · **Fallos de una apertura**: nunca tumban la revisión (que termina `completado`); se registran (código y conteo, nunca contenido) y en `resultado` `{aperturas, aperturasFallidas}`. Error limpio del adaptador (`ErrorDatos`, `no_leido`: la sesión sigue viva, `sol-portal.playwright.ts:257`) o de storage/BD propio ⇒ sigue con el siguiente. Cualquier otro error del adaptador cierra su sesión, y una llamada más abriría otra (otro login) ⇒ el lote **se detiene**; lo restante, en la revisión siguiente. Fallo determinista (`ErrorDatos`, `formato`, `marcado_por_sunat`, `buzon_demasiado_grande`) ⇒ `apertura_auto_fallida_en = now()` (no se reintenta solo; queda el botón). Transitorio o credencial ⇒ sin marca. El lote también se corta por `MS_APERTURAS_REVISION`.
  - *Enmienda T14 r2*: la marca es un **enfriamiento** de `HORAS_ENFRIAMIENTO_APERTURA` (24 h, domain): se marca todo fallo del adaptador salvo los de cuenta (credencial, `captcha`, `mfa_obligatorio`, `perfil_insuficiente`, `no_disponible`) y, de storage/BD, el determinista; `candidatosAperturaBuzon` excluye solo los marcados hace menos de 24 h y pone los que vuelven detrás de los nunca marcados; marcar de nuevo reinicia el enfriamiento. Los cortes por inactividad y por `MS_APERTURAS_REVISION` usan reloj monótono.
- D-6 · `presentarContenidoBuzon`: JSON solo si, recortado, empieza con `{`/`[` y mide ≤ 64 KB; objeto plano; campos con `Object.hasOwn` y `typeof "string"`, tope 500 caracteres por campo (si no, aviso); sin `nombre`/`numruc` se omite la línea «Destinatario». La vista pinta texto (React), nunca `innerHTML`.
- D-7 · El PATCH de clientes no acepta las columnas nuevas (esquema estricto); solo el endpoint nuevo las cambia.

## Riesgos
- La revisión dura más (cada apertura recorre las dos bandejas, R2-H2): la acotan el tope 10 y `MS_APERTURAS_REVISION`; se ve en la duración del trabajo.
- Una llamada al adaptador tras un error no limpio haría un segundo login: la prueba con el SOL falso exige `sesionesCreadas` 1 y una salida por revisión, falle lo que falle.
- Desvío de la spec (A-4, CA-4): las aperturas automáticas ya no son trabajos «Apertura de mensaje SOL» encolados; van dentro de la revisión (decisión del orquestador). Falta ajustar ese texto de la spec.
- Pasar `lecturaCompleta: true` sin autorización abriría y marcaría: lo ataca la ronda ADV (worker, puerta y adaptador).
