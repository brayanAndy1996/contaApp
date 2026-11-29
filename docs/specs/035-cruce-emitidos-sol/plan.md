# Plan 035 · Cruce de ventas con los emitidos en SOL

Nivel B, TDD, sin ronda adversarial. D, CA y P = `spec.md`. Migración **0089** (única).

## Archivos
| Acción | Ruta | Para qué |
|---|---|---|
| modificar | `packages/sunat/src/puertos.ts`, `index.ts` | puerto nuevo `SolEmitidos` (D-1) |
| crear | `packages/sunat/src/mock/sol-emitidos.mock.ts`, `fixtures/sol/emitidos/20700000002/202610.json`, fila en `fixtures/LEEME.md` | mock y fixture (D-2) |
| modificar | `packages/queue/src/catalogo.ts` | `sol.ventas.cruzar` (D-3) |
| crear | `packages/shared/src/ventas/cruce.ts` (+ export en `ventas/index.ts`) | `CruceVentasDto`, respuesta del POST |
| modificar | `packages/shared/src/auditoria/acciones.ts` | `ventas.cruce_solicitado`, `ventas.cruce_ejecutado` (D-9) |
| crear | `packages/domain/src/cruce-ventas/{index,cruce}.ts` (+ export en `src/index.ts`) | `cruzarEmitidos` (D-5) |
| crear | `packages/db/migrations/0089_venta_cruce.sql`, diario y snapshot; `packages/db/src/schema/ventas.ts` (tablas nuevas); `packages/db/src/schema/auditoria.ts` (CHECK) | tablas, función y CHECK (D-4) |
| crear | `packages/db/src/ventas/cruce.ts` (+ export) | `registrarCruce` (tx del worker), `leerUltimoCruce` (tx del backend) |
| crear | `apps/worker/src/trabajos/procesadores/cruzar-emitidos.ts`; modificar `iniciar.ts` | procesador (D-3) |
| crear | `apps/backend/src/modules/ventas/cruce.controller.ts`, `cruce.service.ts`; modificar `ventas.module.ts` | rutas (D-6) |
| crear | `apps/frontend/components/ventas/cruce-sol.tsx`, `apps/frontend/lib/cruce-ventas.ts`; modificar `agregar-venta.tsx`, `app/(app)/clientes/[clienteId]/ventas/page.tsx`, `lib/auditoria.ts` (etiquetas) | tarjeta, prellenado (D-7, D-8) |

## Contratos
**Puerto** (separado de `SolPortal` para no romper sus dobles de prueba ajenos; lo selecciona `SOL_PORTAL`, solo `mock`):
```ts
interface ComprobanteEmitidoSol {
  tipo: string; serie: string; numero: string; fechaEmision: string;      // AAAA-MM-DD
  tipoDocReceptor: string | null; docReceptor: string; nombreReceptor: string | null;
  moneda: "PEN" | "USD"; tipoCambio: string | null;                       // 3 decimales
  baseGravada: string | null; igv: string | null; exonerada: string | null; inafecta: string | null;
  isc: string | null; icbper: string | null; otros: string | null; total: string;
  estado: "vigente" | "anulado"; fuente: "portal" | "sistema_propio";
}
interface SolEmitidos { listarComprobantesEmitidos(c: CredencialSol, o: { periodo: string }): Promise<ComprobanteEmitidoSol[]> }
```
Montos con el signo del SIRE (010 D6: la 07 en negativo); `null` = SOL no lo da. Errores de 023 D-1. `MockSolEmitidos` con `inyectar({ruc, periodo, filas | error})`.

**Cola**: `SOL_VENTAS_CRUZAR` = `{tipo: "sol.ventas.cruzar", cola: "sol", canal: "sol", credencial: "sol", permiso: "sire.descargar", idempotente: true, parametros: z.object({periodo: periodoSchema}).strict()}`. `resultado`: `{emitidos, vigentes, anulados}` (enteros).

**BD (0089)**:
- `venta_cruce(tenant_id, id, cliente_id, periodo char(6), trabajo_id, ejecutado_en, emitidos int, vigentes int, anulados int)`; FK `(tenant_id, cliente_id)` a `cliente`.
- `venta_cruce_emitido(tenant_id, cruce_id, tipo, serie, numero, clave text, fecha_emision date, tipo_doc_receptor, doc_receptor, nombre_receptor, moneda, tipo_cambio NUMERIC(7,3), base_gravada … otros NUMERIC(14,2) NULL, total NUMERIC(14,2) NOT NULL, estado, fuente)`; FK `(tenant_id, cruce_id)`; índice `(tenant_id, cruce_id)`.
- Ambas: RLS `ENABLE` + `FORCE`, `tenant_isolation FOR ALL`; backend solo `SELECT`; nadie `INSERT`/`UPDATE`/`DELETE` directo.
- `venta_cruce_registrar(p_cliente uuid, p_periodo character, p_trabajo uuid, p_emitidos jsonb) RETURNS uuid`: `SECURITY DEFINER` de `contapp_migrator`, `search_path = pg_catalog, pg_temp`, `EXECUTE` solo `contapp_worker`; tenant de `app.tenant_id`; cliente del tenant o `P0002`; > 20 000 o fila inválida → `22023` sin escribir; inserta encabezado, filas y auditoría `ventas.cruce_ejecutado` (solo conteos); no toca `venta`. CHECK `auditoria_accion_valida` recreado con las 2 acciones.

**Dominio**: `cruzarEmitidos(emitidos: EmitidoCruce[], ventas: VentaPresente[]): {faltantes: EmitidoCruce[]; anulados: EmitidoCruce[]}` por `claveNormalizada` (de `clave-comprobante`); toda venta del periodo (`sire`, `manual`, excluida) cuenta como presente; orden por tipo, serie y número numérico.

**API** (`ClienteScopeGuard`; prefijo `clientes/:clienteId/periodos/:periodo/ventas/cruce-sol`):
- `POST` · `sire.descargar` → 202 `{trabajoId}` (o el pendiente, dedupe). 409 `cliente_archivado`, `credencial_no_configurada`, `credencial_invalida` sin encolar. Audita `ventas.cruce_solicitado`.
- `GET` · `clientes.ver` → `CruceVentasDto = {estado: "sin_cruce"} | {estado: "listo", ejecutadoEn, conteos: {emitidos, vigentes, anulados, faltantes}, faltantes: EmitidoDto[], anulados: EmitidoDto[]}`; `EmitidoDto` = campos del puerto en cadenas (sin `fuente` hacia la UI salvo como dato) y `clave`.

**Frontend**: `AgregarVenta` gana `prellenado?: VentaAgregarInput` (si viene, manda sobre `salto`); la tarjeta lo arma desde `EmitidoDto` (componentes `null` → `"0.00"`, el contador completa). El 409/400 de 013 se muestran como ya lo hace el formulario.

## Decisiones
- Puerto `SolEmitidos` aparte y mock en archivo propio — agregar un método a `SolPortal` rompe los dobles ajenos `apps/worker/test/buzon.ts` y `prorrata.ts`.
- Sin token Nest nuevo: `iniciar.ts` usa `deps.solEmitidos ?? new MockSolEmitidos()`, como `solPortal`.
- Validación de filas en el worker (zod + `Money`) **y** en la función (tipos de columna, CHECK) — defensa doble; todo en una llamada, así una fila mala no deja nada.
- El cruce se calcula al leer (D-5) en el backend con `cruzarEmitidos` sobre el último encabezado y las ventas actuales — lo agregado desaparece sin recruzar.
- Nombres de auditoría `ventas.*` tal como dice la spec (D-9).
- Solo 0089: tablas, función y CHECK en un archivo repetible (`IF NOT EXISTS`, `DROP … IF EXISTS`), como 0082.

## Riesgos
- Listas cerradas ajenas (auditoría, exports de `domain`, funciones `SECURITY DEFINER`, HU-40) se rompen a propósito: cada tarea que las toca lo marca «requiere aprobación del usuario».
- 20 000 filas en un `jsonb`: medir en T9 (≤ 5 s en la BD de prueba); si no, avisar.
- El contrato del mock puede no coincidir con SOL real (riesgo [real] de la spec): queda documentado en `fixtures/LEEME.md`.
- La 0089 se migra como superusuario (lo exige 0059): sin eso `db:migrate` falla en BD nueva.
