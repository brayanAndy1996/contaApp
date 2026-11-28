# Tareas 034 · Lupa de ventas

Leyenda: rol `arquitecto` · `backend` · `frontend` · `tester` · `adversario` · `devops` | modelo `opus` · `sonnet` · `haiku` | `TDD` pruebas primero | `ADV` ronda adversarial | `∥` puede ir en paralelo con las indicadas (no comparten archivos) | estado `[ ]` pendiente · `[~]` en curso · `[x]` hecha

Nivel C (spec aprobada en bloque; P-1 a P-3 = (a)), sin `plan.md`. Flujo 04 §1.3 para C: implementar con pruebas mínimas (1 caso feliz + 1 de error por comportamiento público, las escribe quien implementa) → verificar → cerrar. Sin TDD ni ADV. Rama `spec/034-lupa-ventas`. CA, D y P = `spec.md`.

| #  | Tarea | Rol | Modelo | Depende de | TDD | ADV | Estado |
| -- | ----- | --- | ------ | ---------- | --- | --- | ------ |
| T1 | Contratos: `DetalleVentaDto` en `shared` e identidad de venta en `domain` | backend | sonnet | — | — | — | [x] |
| T2 | Armazón del modal a `components/lupa/` (compras sin cambio de comportamiento) | frontend | sonnet | — ∥ T1 | — | — | [x] |
| T3 | Backend de lectura: `GET detalle` y `GET xml` de ventas | backend | sonnet | T1 ∥ T2, T5, T6 | — | — | [ ] |
| T4 | Backend de escritura: `POST xml` de ventas | backend | sonnet | T3 ∥ T5, T6 | — | — | [ ] |
| T5 | Lupa de ventas en la grilla | frontend | sonnet | T1, T2 ∥ T3, T4, T6 | — | — | [ ] |
| T6 | «Subir XML» en «Pendiente» de la lupa de compras | frontend | sonnet | T2 ∥ T3, T4, T5 | — | — | [x] |
| T7 | Casos HU-40 de las 3 rutas nuevas (**requiere aprobación del usuario**: prueba ajena) | tester | sonnet | T4 ∥ T5, T6 | — | — | [ ] |
| T8 | Verificar CA-1 a CA-10 y casos reales con evidencia; CI, lint y tipos | tester | sonnet | T4–T7 | — | — | [ ] |
| T9 | Cierre: `cierre.md`, `ESTADO.md`, commit y push | devops | haiku | T8 | — | — | [ ] |

Paralelismo: T1 (`packages/*`) ∥ T2 (`apps/frontend/components/lupa`, `components/compras/lupa-compra.tsx`). Luego dos carriles: backend T3 → T4 (comparten `ventas.module.ts` y el controlador) y frontend T5 ∥ T6 (T5 toca `components/ventas/` y la página de ventas; T6 solo `components/compras/estado-xml.tsx`). El frontend prueba contra el contrato de T1 simulando la API. T7 ∥ T5, T6.

Escalamientos: T3 o T4 pasan a `opus` si fallan 2 veces (aislamiento o identidad). T9 pasa a `sonnet` si `haiku` falla una vez. T8 usa `tester · sonnet` y no `devops · haiku` (§1.3 en C) porque verifica 10 CA, revisa logs y puede escribir la prueba de CA-9 en el worker.

Reglas comunes:

- Un commit por tarea (`feat(034): …`, `refactor(034): …`, `test(034): …`, `chore(034): …`) con el trailer `Co-Authored-By` del modelo que la ejecutó; solo T9 hace push. `git add <rutas>` explícitas, nunca `-A` ni `.`.
- Una tarea de `apps/frontend` no toca backend ni `packages/*`, y viceversa. Sin migraciones ni worker (P-1): la 0089 sigue libre.
- **Pruebas ajenas** (de otras specs) no se editan sin aprobación del usuario. Si una falla por esta spec, parar e informar `requiere usuario` con `archivo:línea`. Solo T7 la tiene prevista.
- Montos como cadenas / `Money`, nunca `number`. Toda consulta dentro de `withTenant()`. `apps/backend` no importa `@contapp/sunat`. Ningún log con XML, montos, glosas, razones sociales ni rutas de storage (D-8 = 016 D-11). Glosas como texto, nunca HTML.
- Checks: responder solo fallos (`archivo:línea · mensaje`) o «OK» + conteo. Correr solo las pruebas del paquete afectado; las suites completas en T8.

## T1 · [x] Contratos (backend · sonnet)
- **Contexto**: `spec.md` (D-2, D-3, D-5), `packages/shared/src/xml/detalle.ts`, `packages/shared/src/xml/index.ts`, `packages/domain/src/ubl/identidad.ts`, `packages/domain/src/ubl/index.ts`, `packages/domain/src/ubl/tipos.ts` (solo `identidad`).
- **Hacer**: `packages/shared/src/xml/detalle-venta.ts`: esquema zod y tipo `DetalleVentaDto` (cabecera, ítems con `itemXmlSchema`, `COLUMNAS_COMPARACION_VENTA` de 7 columnas, `comparacion[]`, `xml` = `disponible{origen, subidoPor?, subidoEn?, avisoMoneda?}` | `sin_xml` | `no_aplica`) y el error `xml_ajeno {campos}`. En `ubl/identidad.ts`, función pura nueva `compararIdentidadVenta` (D-3) sin tocar `compararIdentidad`. Exportar ambos.
- **Hecho cuando**: `detalle-venta.spec.ts` y `identidad-venta.spec.ts` nuevos (feliz + error; consumidor final `-` y tipo `0` no comparan receptor; B001-292 contra B001-290 da `numero`) en verde; `identidad.spec.ts` sin cambios y verde; typecheck y lint de `shared` y `domain` OK.

## T2 · [x] Armazón del modal (frontend · sonnet)
- **Contexto**: `spec.md` (D-6), `apps/frontend/components/compras/{lupa-compra,comparacion-xml,items-xml,subir-xml}.tsx`, `apps/frontend/compras.estatico.spec.ts` (solo sus reglas).
- **Hacer**: mover a `components/lupa/` el armazón (foco atrapado, ← → Esc, devolución de foco), `ItemsXml`, `ComparacionXml` (parametrizada por columnas) y `SelectorXml`; compras los importa desde ahí. `LupaCompra` sigue exportada desde `./lupa-compra` (las pruebas la importan así). Nuevo `apps/frontend/lupa.estatico.spec.ts` con las reglas de `compras.estatico` para `components/lupa/` (sin editar el original).
- **Hecho cuando**: CA-10: `lupa-compra*.spec.tsx`, `lupa-correcciones`, `subir-xml`, `agregar-desde-xml`, `lupa-gastos`, `compras/lupa.avisos-t1`, `compras/page.integracion` y `compras.estatico` en verde **sin modificarlos**; `armazon-lupa.spec.tsx` nuevo (feliz: ← → y Esc; error: sin origen de foco no falla); typecheck y lint OK.

## T3 · [ ] Backend de lectura (backend · sonnet)
- **Contexto**: `spec.md` (D-1, D-2, D-5, D-8), `apps/backend/src/modules/compras/{detalle.controller,detalle.service,detalle,xml.controller,xml.service}.ts`, `apps/backend/src/modules/ventas/{ventas.controller,ventas.module,errores}.ts`, `packages/db/src/ventas/lectura.ts`, `packages/db/src/xml/documentos.ts` (`leerXmlVigente`), `apps/backend/test/{soporte-ventas,soporte-xml}.ts`.
- **Hacer**: `lupa.controller.ts`, `lupa.service.ts` y `detalle-venta.ts` (puro) en `modules/ventas`: `GET :ventaId/detalle` y `GET :ventaId/xml` con `ClienteScopeGuard` y `clientes.ver`; XML por identidad (emisor = RUC del cliente); comparación sin convertir moneda, nota de crédito en negativo, aviso de moneda; adjunto con `nosniff` solo bajo `xml/{tenant}/{cliente}/`. Lectura nueva en `packages/db/src/ventas/` solo si hace falta.
- **Hecho cuando**: `lupa-lectura.int.spec.ts` y `detalle-venta.spec.ts` nuevos en verde: CA-1 (B001-290 sin XML: «Consumidor final», origen, marcas, `sin_xml`), CA-2 (descarga), CA-5 (USD/USD, PEN/USD con aviso, NC negativa, redondeo USD), CA-7 (404 ajena en las 2 rutas, logs sin canarios), CA-8 (`no_aplica`); suite de `ventas` y `compras` verdes; typecheck y lint OK.

## T4 · [ ] Backend de escritura (backend · sonnet)
- **Contexto**: `spec.md` (D-1, D-3, D-4), los archivos de T3 en `modules/ventas`, `apps/backend/src/modules/compras/{xml.controller,xml.service,xml-entrada,errores-xml}.ts`, `apps/backend/src/app.ts` (lista de cuerpo crudo, ~línea 108), `packages/db/src/xml/documentos.ts` (`guardarDocumentoXml`), `packages/storage/src/ruta.ts`.
- **Hacer**: `POST :ventaId/xml` (`sire.clasificar`, cuerpo crudo ≤ 1 MiB en `app.ts`): `leerXml`, `compararIdentidadVenta` → 422 `xml_ajeno {campos}`; `guardarDocumentoXml` con `rutaXml`; 409 `xml_existente` si hay `real`/`subido`; 409 con cliente archivado; `xml_invalido`, `xml_incompleto`, 413 como 016. No re-evalúa compras.
- **Hecho cuando**: `lupa-escritura.int.spec.ts` nuevo en verde: CA-2 (subir y el detalle ya trae ítems y 7 columnas), CA-3 (cada campo ajeno; consumidor final sin receptor; no-XML y `<!DOCTYPE` → `xml_invalido` sin fila ni archivo), CA-4 (409 y 0 `compra_evaluacion`), CA-7 (404 ajena, 403 sin permiso, 409 archivado, logs sin canarios); suites de `ventas`, `compras` y `storage` verdes salvo `hu40-api` (T7); typecheck y lint OK.

## T5 · [ ] Lupa de ventas (frontend · sonnet)
- **Contexto**: `spec.md` (D-1, D-2, D-6), `apps/frontend/components/lupa/*` (de T2), `apps/frontend/components/compras/lupa-compra.tsx` (modelo), `apps/frontend/components/ventas/grilla-ventas.tsx`, `apps/frontend/app/(app)/clientes/[clienteId]/ventas/page.tsx`, `apps/frontend/lib/{ventas,lupa-compras}.ts`, `apps/frontend/pruebas/ventas.ts`, `packages/shared/src/xml/detalle-venta.ts`, `apps/frontend/ventas.estatico.spec.ts` (solo reglas).
- **Hacer**: botón lupa por fila en `grilla-ventas.tsx`; `components/ventas/lupa-venta.tsx` con el armazón, cabecera, `ItemsXml`, `ComparacionXml` (columnas de venta) y `SelectorXml`; `lib/lupa-ventas.ts` (rutas, mensajes); ← → en el orden de la grilla, Enter no hace nada; tras subir, recarga el detalle sin recargar la página; sin acciones de fila (P-3).
- **Hecho cuando**: `lupa-venta.spec.tsx` nuevo en verde: CA-1, CA-2 (UI), CA-6, CA-7 (sin permiso no hay «Subir XML»; `<script>` en glosa como texto), CA-8 (dice por qué); `ventas.estatico` y las pruebas de `ventas/` existentes en verde sin modificarlas (si una falla por la columna nueva: `requiere usuario`); typecheck y lint OK.

## T6 · [x] «Subir XML» en «Pendiente» de compras (frontend · sonnet)
- **Contexto**: `spec.md` (D-7), `apps/frontend/components/compras/estado-xml.tsx`, `apps/frontend/components/compras/subir-xml.spec.tsx` (solo como modelo de montaje), `apps/frontend/pruebas/lupa-compras.ts`.
- **Hacer**: en la rama `pendiente` de `estado-xml.tsx`, ofrecer `subir` si `puedeEscribir`; al subir, recargar el detalle y dejar de seguir el trabajo.
- **Hecho cuando**: `estado-xml.pendiente.spec.tsx` nuevo en verde: CA-9 UI (feliz: «Pendiente» ofrece «Subir XML» y tras subir muestra el XML; error: sin `sire.clasificar` no se ofrece); CA-10 (las pruebas de T2) sigue en verde; typecheck y lint OK.

## T7 · [ ] Casos HU-40 de las rutas nuevas (tester · sonnet) — requiere aprobación del usuario
- **Contexto**: `apps/backend/src/aislamiento/hu40-api.int.spec.ts` (líneas ~770–860 y la prueba «toda ruta registrada tiene un caso», ~3581), `apps/backend/src/modules/ventas/lupa.controller.ts`.
- **Hacer**: con la aprobación del usuario registrada, agregar 3 casos (`GET detalle`, `GET xml`, `POST xml` de ventas) con ids de B desde A, como los de compras de 016; sin tocar otros casos.
- **Hecho cuando**: `hu40-api.int.spec.ts` en verde, incluida «toda ruta tiene caso»; commit `test(034): …(aprobado por el usuario)`.

## T8 · [ ] Verificar (tester · sonnet)
- **Contexto**: `spec.md` (criterios y casos reales), `tasks.md`, las pruebas nuevas de T1–T7, `apps/worker/src/trabajos/procesadores/obtener-xml-ramas.spec.ts` (~línea 382).
- **Hacer**: evidencia (prueba o comando) por CA-1..CA-10 y por los casos reales (B001-290/B001-292, redondeo USD). CA-9 servidor: si `existente_no_simulado` no tiene prueba de integración, escribir `obtener-xml-034.int.spec.ts` nueva (sube en «Pendiente», termina el trabajo, el XML subido sigue vigente). Buscar canarios en logs (CA-7).
- **Hecho cuando**: `pnpm typecheck`, `pnpm lint`, `pnpm test` y una corrida de CI en verde; tabla CA → evidencia entregada al orquestador; CA faltantes listados.

## T9 · [ ] Cierre (devops · haiku)
- **Contexto**: `docs/specs/_plantilla/cierre.md`, `docs/specs/ESTADO.md` (fila 034 y nota [lupa de ventas]), `tasks.md`, informe de T8.
- **Hacer**: `cierre.md` con decisiones P-1..P-3, CA con evidencia y la aprobación de T7; ESTADO: 034 «hecha», nota [lupa de ventas] cerrada, 035 desbloqueada; marcar tareas `[x]`.
- **Hecho cuando**: commit `chore(034): cierre` y push de `spec/034-lupa-ventas`; `git status` limpio en las rutas de 034.
