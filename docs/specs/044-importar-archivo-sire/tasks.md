# Tareas 044 · Importar el archivo real del SIRE

Leyenda: rol `arquitecto` · `backend` · `frontend` · `tester` · `adversario` · `devops` | modelo `opus` · `sonnet` · `haiku` | `TDD` pruebas primero | `ADV` ronda adversarial | `∥` puede ir en paralelo con la anterior | estado `[ ]` pendiente · `[~]` en curso · `[x]` hecha

| # | Tarea | Rol | Modelo | Depende de | TDD | ADV | Estado |
|---|---|---|---|---|---|---|---|
| T1 | Mover el lector de la 041 a `packages/sire-archivo` y reexportarlo desde `sunat` | backend | sonnet | spec aprobada | — | — | [x] |
| T2 | Pruebas en rojo: `detectarFormato`, ventas en formato real, compras (HTTP, trabajo y pantalla) | tester | sonnet | T1 | ✓ | — | [ ] |
| T3 | Ventas: formato real, RUC y periodo esperados, gate solo para el provisional | backend | sonnet | T2 | ✓ | — | [x] |
| T4 | Compras: rutas, almacenamiento temporal, trabajo `sire.propuesta.importar` y purga de la 037 | backend | opus | T2 ∥ T3 | ✓ | — | [x] |
| T5 | Pantalla de compras, `.zip` en ventas, mensajes y enlace «Importar propuesta» | frontend | sonnet | T2 ∥ T4 | ✓ | — | [x] |
| T6 | Ronda adversarial (1 ronda; la 2.ª solo con hallazgos de severidad media o alta) | adversario | opus | T3, T4, T5 | — | ✓ | [ ] |
| T7 | Corregir hallazgos | backend (+frontend) | opus (sonnet) | T6 | — | — | [x] |
| T8 | Verificar CA-1 a CA-9, E2E y PR en borrador con el CI completo | tester | sonnet | T7 | — | — | [ ] |
| T9 | Prueba manual con un archivo real del usuario y guía 07, 08 y curso 25 | tester | sonnet | T8 | — | — | [ ] |
| T10 | Cierre: `tasks.md`, `cierre.md` y `ESTADO.md` | devops | haiku | T9 | — | — | [ ] |

Escalamientos:
- T4 (2026-12-03): la auditoría `compras.propuesta_importada` que pide la prueba A7 necesita una migración (acción en el CHECK de `auditoria` y una función SECURITY DEFINER acotada, como `venta_cruce_auditar_solicitud`) y actualizar los inventarios exactos `packages/shared/src/auditoria/acciones.spec.ts` (70 acciones) y `tests/aislamiento/escalada.adv.spec.ts` (funciones de `public`), este último adversarial. Resuelto (usuario 2026-12-03): migración 0098 con `compras_importacion_auditar` y los dos inventarios actualizados. P-8 sin caducidad de 24 h: el archivo se borra también al cancelar el trabajo (desde «Trabajos» o por el despachador). La vista previa aplica la validación del persistidor (`validarFilaCompraSire`, movida a `sire-archivo`).
- T7 (2026-12-04): la corrección de H-044-1-4 (no borrar ante un error transitorio que se reintenta) contradice la aserción de T3 «un fallo de la BD al guardar: … el objeto se borra igual» en `apps/worker/src/trabajos/procesadores/importar-propuesta.int.spec.ts`. No se editó; pendiente de decisión.
- Ronda 2 (2026-12-04, 7c28e682): H-044-2-1 y H-044-2-2 corregidos. El lint de backend y worker falla solo por un `eslint-disable` sin uso en la línea 1 de los `importar-propuesta.adv2.int.spec.ts` (compras y worker), que no se editaron.

## T1 · Mover el lector
- **Contexto**: `plan.md#archivos`, `packages/sunat/src/http/txt/`, `packages/sunat/src/http/zip-seguro.ts`, `eslint.config.mjs` (reglas de arquitectura).
- **Hacer**: `git mv` del código y de sus pruebas a `packages/sire-archivo/src/`. Ajustar los imports, exportar desde `sire-archivo` y reexportar desde `sunat`, sin cambiar la lógica.
- **Hecho cuando**: las pruebas de `sire-archivo` y `sunat` y el lint del monorepo están en verde (CA-9).

## T2 · Pruebas en rojo
- **Contexto**: `spec.md` (CA-1 a CA-8), `plan.md#contratos`, `fixtures/sire/http/`, `apps/backend/src/modules/ventas/importacion.int.spec.ts` como modelo.
- **Hacer**: pruebas de `detectarFormato`, de la vista previa y la confirmación de ventas con el TXT y el ZIP reales, de las rutas y el trabajo de compras, del archivo ajeno, de producción y de la pantalla de compras.
- **Hecho cuando**: fallan solo porque falta la implementación.

## T3 · Ventas
- **Contexto**: `importar-propuesta.service.ts`, `plan.md#contratos`, pruebas de T2.
- **Hacer**: rama del formato real con `sire-archivo` y `{ ruc, periodo }` del cliente, traducción de errores, gate solo para el provisional.
- **Hecho cuando**: las pruebas de ventas de T2 y las de la 013 están en verde.

## T4 · Compras
- **Contexto**: `plan.md` (completo), `apps/worker/src/trabajos/persistidores/compras.ts`, `procesadores/descargar-propuesta.ts`, `packages/storage/src/purga.ts`.
- **Hacer**: rutas, objeto temporal, trabajo que llama al persistidor de compras, borrado del objeto y área en la purga.
- **Hecho cuando**: las pruebas de compras de T2, las de la 014 y las de la purga de la 037 están en verde.

## T5 · Pantallas
- **Contexto**: `apps/frontend/app/(app)/clientes/[clienteId]/ventas/importar/page.tsx`, `lib/ventas.ts`, `lib/compras.ts`, pruebas de T2.
- **Hacer**: pantalla de compras con el mismo flujo, `.zip` en `accept` y enlace desde compras.
- **Hecho cuando**: las pruebas del frontend de T2 están en verde.

## T6 · Ronda adversarial
- **Contexto**: `spec.md`, rutas de importación, `packages/sire-archivo/src/`.
- **Hacer**: unas 15 pruebas `*.adv.spec.ts`:
  - ZIP bomb y ZIP con muchas entradas;
  - TXT en latin1;
  - RUC ajeno en una sola fila;
  - archivo de compras subido en ventas;
  - CSV injection;
  - carrera entre dos confirmaciones;
  - objeto ajeno en el trabajo.
- **Hecho cuando**: los hallazgos están registrados con su severidad.

## T8 · Verificación
- **Contexto**: `spec.md#criterios-de-aceptación`.
- **Hacer**: evidencia por criterio en `resultados.md`, E2E de importar compras y ventas, y PR en borrador con el CI completo.
- **Hecho cuando**: CA-1 a CA-9 tienen evidencia y el CI completo está en verde.
