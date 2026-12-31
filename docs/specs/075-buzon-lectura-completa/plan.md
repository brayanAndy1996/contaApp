# Plan 075 · Buzón SOL: lectura completa autorizada por cliente y constancias legibles

## Dónde vive hoy «solo se abre lo ya leído»
- Backend: `apps/backend/src/modules/buzon/solicitud.service.ts:107` (409 `no_leido` sin encolar si `soloAbrirLeidosEnSunat()`, `apps/backend/src/config/buzon-real.ts:5`).
- Adaptador: `packages/sunat-sol/src/sol-portal.playwright.ts:469,476,481` (`ErrorPortalSol("no_leido")` por sesión, recorrido y confirmación) y `:499` (`updateLeido` ⇒ `ErrorMarcadoSol`); permiso de una sola vez en `src/guardas.ts:157,192`.
- Worker: `apps/worker/src/trabajos/procesadores/abrir-mensaje.ts:91-122` no mira el leído (confía en el adaptador); `revisar-buzon.ts` nunca abre (cabecera, CA-4 de 023).
- Puerta: `apps/worker/src/adaptadores/adaptadores.module.ts:383-409` (producción sin `SOL_PUERTA_BUZON` ⇒ `SolPortalNoDisponible`, `packages/sunat-sol/src/no-disponible.ts:15`).

## Archivos
| Acción | Ruta | Para qué |
|---|---|---|
| crear | `packages/db/migrations/0117_buzon_lectura_completa.sql` | columnas, guarda, auditoría, permiso, `encolar_buzon_aperturas` |
| modificar | `packages/db/src/schema/clientes.ts`, `schema/acceso.ts:93`, `schema/auditoria.ts:10` | columnas, CHECK del catálogo de permisos y de acciones |
| crear | `packages/db/src/buzon/lectura-completa.ts` | `leerLecturaCompleta`, `fijarLecturaCompleta`, `encolarAperturasBuzon` |
| modificar | `packages/shared/src/acceso/{permisos,combinacion,efectivos.casos}.ts`, `auditoria/acciones.ts:7` | permiso y acciones nuevas |
| crear | `packages/shared/src/buzon/presentar.ts`, `buzon/autorizacion.ts` | `presentarContenidoBuzon`, esquemas de la casilla |
| modificar | `packages/shared/src/clientes/esquemas.ts:49` | `ClienteDto.lecturaBuzon` |
| modificar | `packages/sunat/src/puertos.ts:120-129` | opción `lecturaCompleta` |
| modificar | `packages/sunat-sol/src/sol-portal.playwright.ts`, `no-disponible.ts` | apertura autorizada; `SolPortalSoloAutorizados` |
| modificar | `apps/worker/src/adaptadores/adaptadores.module.ts` (`SolPortalLimitado:335`, `:405`) | puerta P-2; reenviar la opción |
| modificar | `apps/worker/src/trabajos/procesadores/{abrir-mensaje,revisar-buzon}.ts`, `iniciar.ts:451,457` | autorización al ejecutar; encolado tras revisión |
| crear | `apps/worker/src/trabajos/encolar-aperturas.ts` | encolar + publicar (modelo `encolar-xml.ts`) |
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
- **`public.encolar_buzon_aperturas(p_cliente uuid) RETURNS TABLE(id uuid)`**: SECURITY DEFINER, dueño `contapp_migrator`, EXECUTE solo `contapp_worker`. Estudio de `app.tenant_id`; revalida cliente del estudio, no archivado, `buzon_lectura_completa` y credencial SOL. Hasta **10** (constante de la función: el worker no la sube) `buzon_mensaje` con `contenido_ruta is null`, `fecha desc, id desc`, sin `sol.buzon.abrir` vivo con su clave y sin apertura automática (`creado_por is null`) terminada en `error`. Inserta `sol.buzon.abrir`, cola `sol`, prioridad `programado`, `creado_por` null, `clave_dedupe = sha256('["sol.buzon.abrir",' || to_json(cliente) || ',{"mensajeId":' || to_json(id) || '}]')` (igual a `claveDedupe`, `packages/queue/src/claves.ts:31`; patrón 0037:70), `ON CONFLICT DO NOTHING`; respeta `max_pendientes_tenant` (para sin error); audita `buzon.apertura_solicitada` con actor trabajo.
- **Puerto**: `listarMensajes(cred, {cursor, limite, lecturaCompleta?: true})`, `obtenerMensaje(cred, id, {maxBytesAdjunto, maxBytesMensaje, lecturaCompleta?: true})`. Sin la opción, todo como 046.
- **HTTP**: `PUT /clientes/:clienteId/buzon/lectura-completa` · `@Permiso("buzon.autorizar_lectura")` · cuerpo `{activa: boolean, confirmo?: true}` estricto (`activa: true` sin `confirmo` ⇒ 400 `confirmacion_requerida`) · 200 `LecturaBuzonDto {activa, activadaPor: string|null (nombre), activadaEn: string|null}`. `GET /clientes/:id` suma `lecturaBuzon: LecturaBuzonDto`.
- **Shared**: `presentarContenidoBuzon(contenido: string): {tipo:"texto", texto} | {tipo:"constancia", titulo, parrafos: string[]} | {tipo:"aviso", texto}`.

## Decisiones
- D-1 · **Adaptador**: con `lecturaCompleta: true` se saltan los tres `no_leido` y `updateLeido` no es alerta; devuelve `marcaLeido: !leidoAntes || updateLeido` (así `escritura.ts:86` lo deja «Leído en SUNAT»). Sin la opción, idéntico a hoy (CA-6). Guardas y permiso de una sola vez no cambian.
- D-2 · **Puerta (P-2)**: en producción sin `SOL_PUERTA_BUZON`, `solPortalDesdeEntorno` devuelve `SolPortalSoloAutorizados(real)`: `listarMensajes`/`obtenerMensaje` delegan solo con `lecturaCompleta: true`; si no, `no_disponible` sin tocar la credencial. `obtenerDeclaraciones621` sigue `no_disponible`. Con la puerta, el real directo. `SolPortalLimitado` reenvía la opción.
- D-3 · **Autorización al ejecutar (CA-5)**: `abrir-mensaje` lee `lecturaCompleta` del cliente en el mismo `withTenant` de (1). Con `SOL_PORTAL=playwright`, mensaje no leído en BD y sin autorización ⇒ `ErrorPortalSol("no_leido")` **antes de descifrar** (nada a SUNAT). Pasa `lecturaCompleta` al puerto solo si es `true` en ese momento. El 409 del backend es solo de interfaz.
- D-4 · **Revisión**: `revisar-buzon` lee la autorización en (1) y la pasa a `listarMensajes`; tras (5), solo si la captura terminó bien y estaba autorizada, `encolarAperturas` (la función revalida). Cola llena o fallo del encolado: la revisión no falla. `resultado` suma `aperturas` (conteo).
- D-5 · Un leído encolado solo se abre aunque luego se desactive la casilla: abrir un leído no cambia nada en SUNAT (regla 046). Una apertura automática fallida no se reencola sola (evita logins repetidos); queda «Abrir en SUNAT».
- D-6 · `presentarContenidoBuzon`: JSON solo si, recortado, empieza con `{`/`[` y mide ≤ 64 KB; objeto plano; campos con `Object.hasOwn` y `typeof "string"`, tope 500 caracteres por campo (si no, aviso); sin `nombre`/`numruc` se omite la línea «Destinatario». La vista pinta texto (React), nunca `innerHTML`.
- D-7 · El PATCH de clientes no acepta las columnas nuevas (esquema estricto); solo el endpoint nuevo las cambia.

## Riesgos
- Hasta 10 logins por revisión y cliente (cada apertura es su trabajo): SUNAT podría pedir captcha. Se ve en los fallos `captcha` del panel; el tope lo acota.
- Clave de dedupe SQL ≠ TS ⇒ aperturas dobles: prueba que compara ambas.
- Pasar `lecturaCompleta: true` sin autorización abriría y marcaría: lo ataca la ronda ADV (worker, puerta y adaptador).
