# 046 · Ronda adversarial (T10)

Rol adversario (opus). Caja negra (spec, plan, SOL falso de T1, SOL hostil de 045) y luego caja blanca (`sol-portal.playwright.ts`, `guardas.ts`, `buzon/{visor,json,cursor}.ts`; lectura de `solicitud.service.ts` del backend y de `numero-documento.ts` / 0100). Objetivo: un mensaje **marcado leído** en SUNAT o un pedido fuera de la lista blanca del visor durante `listarMensajes` u `obtenerMensaje`.

Archivos nuevos (solo pruebas y ayudas):
- `packages/sunat-sol/src/buzon-p1.adv.spec.ts` — visor hostil propio (A1–A7).
- `packages/sunat-sol/src/buzon-p1-falso.adv.spec.ts` — SOL falso de T1 (B1–B4).
- `packages/sunat-sol/test/adv/visor-hostil.ts` — visor hostil sobre el SOL hostil de 045: listado, detalle, `gendoc` y `bajarArchivo` a medida, y registro de cada lectura por `codigoMensaje` (consulta y cuerpo).

Corrida: `pnpm --filter @contapp/sunat-sol exec vitest run src/buzon-p1.adv.spec.ts src/buzon-p1-falso.adv.spec.ts` → **7 fallan, 6 pasan** (estable en 2 corridas). Typecheck y lint del paquete verdes.

## Hallazgos

| ID | Hallazgo | Severidad | CA | Prueba | Estado |
|---|---|---|---|---|---|
| H1 | **El permiso de `bajarArchivo` deja pasar cualquier cuerpo, y de cualquier contexto, por la vía que `route` no ve.** La barrera del navegador (CDP) acepta un pedido si coincide con un permiso vivo por URL y método, **sin comparar el cuerpo** y con los permisos de **todos** los contextos del navegador (`barrera.permisos`); la del contexto sí compara el cuerpo, pero `route` no ve los pedidos de un `SharedWorker`. Resultado: mientras se baja un adjunto de X (leído), un `SharedWorker` del visor manda `POST bajarArchivo` con `codigoMensaje=Y` (no leído) y **llega a SUNAT** (~390 pedidos en la prueba). Peor: el `SharedWorker` de **otro cliente** (otro contexto del mismo navegador, otro RUC, misma URL de SUNAT) aprovecha la ventana de A y marca un no leído **de B**. Rompe RF-126 y el aislamiento entre clientes del pool. | **alta** | CA-3, CA-8 | A1, A3 | abierto |
| H2 | **Leído en SUNAT por «último visto gana» ante un JSON contradictorio.** `registrar` guarda en `t.vistos` cada fila de cada página sin mirar si el código ya estaba: si el mismo `codMensaje` aparece no leído y luego leído (misma página, otra página o la otra bandeja), la sesión lo cree leído y `obtenerMensaje` pide su detalle y `gendoc` → **marcado**. El listado, en cambio, entrega la primera aparición (no leído): la BD dice «no leído» y el portal lo abre igual. Debe fallar cerrado (contradicción → no leído, o `formato`). Con `tipoMsj` 2 además pide el detalle en la otra bandeja. | **media** | CA-6, CA-8 | A4, A5, A6 | abierto |
| H3 | **`no_leido` decidido con datos viejos de la sesión.** `obtenerMensaje` usa el leído recordado del listado de la sesión (`t.vistos`) sin volver a mirar el JSON vigente antes de abrir el permiso: si en SOL el mensaje figura no leído al abrir (cambio entre listado y apertura), se lee y **se marca**. En SOL real un leído no suele volver a no leído, por eso baja; pero el costo de revalidar (la página ya está en el visor) es mínimo y cierra la carrera. | baja | CA-8 | B1 | abierto |
| H4 | **Cursor forjable.** La «suma de comprobación» es `sha256(sal fija pública | cuerpo)`: no autentica. Un cursor fabricado (p. ej. instante de 1990) se acepta como propio; con él la captura termina «completa» (`siguiente = null`) sin entregar ningún mensaje: hueco silencioso. Requiere poder escribir el cursor guardado (BD), por eso baja; contradice «un cursor que el adaptador no emitió se rechaza» (`cursor.ts`). | baja | CA-4 | B4 | abierto |

## Lo que resistió (se queda como regresión)

| Prueba | Ataque |
|---|---|
| A2 | El mismo `POST bajarArchivo` de un no leído desde el frame del visor durante la ventana del permiso: `route` compara el cuerpo y lo aborta. |
| A7 ×3 | La lectura autorizada de X (detalle, `gendoc`, `bajarArchivo`) responde 302/307 hacia la lectura del no leído: `fetch` con `redirect: "error"` no la sigue. |
| B2 | Segunda apertura del mismo código en la sesión: `ErrorDatos`, ninguna lectura más. |
| B3 | `cerrarSesion` con otro objeto de iguales valores: no cierra ni lanza; con el original, un «Salir». |

## Revisado sin prueba nueva

- `detalle` con `codMensaje` distinto o `codArchivo` con `&codigoMensaje=…`: `leerDetalle` exige el mismo código y patrón de archivo; el cuerpo va por `URLSearchParams` (sin inyección).
- Backend: el 409 `no_leido` solo actúa con `SOL_PORTAL === "playwright"` exacto en el proceso del backend (decisión de T7). Si backend y worker difieren, la única defensa es la del portal, que H2/H3 muestran evadible. A tener en cuenta en T11/T14 (sin prueba: depende del despliegue).
- `extraerNumeroDocumento` (TS) vs `interno.buzon_numero_documento` (SQL): mismas clases de marcador, espacios y dígitos ASCII; sin diferencias encontradas por lectura. Migración 0100 y RLS de `numero`: **no atacadas con BD** (no se levantó PostgreSQL en esta ronda).

## Para T11

H1 (alta) y H2 (media) piden 2.ª ronda tras corregir. Pistas sin código: en la barrera del navegador comparar también el cuerpo (o no permitir POST autorizados por esa vía), atar el permiso al contexto/destino que lo pidió y no a todo el navegador, o bloquear `SharedWorker` en las páginas de SUNAT; en el registro de leídos, una contradicción debe dejar el mensaje como no leído.
