# Spec 035 · Cruce de ventas con los emitidos en SOL

Estado: aprobada (2026-11-29; P-1 a P-5 = (a))
Nivel de riesgo: B: §2.1: (1) no: no escribe montos, lo agregado pasa por 013 D9; (2) no nuevo: cola `sol`, descifrado y bloqueo por RUC de 023/026, RLS como 026; (3) sí: un faltante omitido no se nota; (4) sí: notas de crédito, anulados, series E/F, ceros, USD. **TDD**, sin ronda adversarial.
Cubre: RF-054 · HU-13. Usa RF-055 (formulario de 013 D9) para agregar.

## Objetivo
Que el contador cruce la propuesta de ventas de un periodo con los emitidos en SOL, vea lo que el SIRE no trajo (también notas de crédito) y lo agregue con un botón.

## Alcance
- Puerto y mock (`SOL_PORTAL=mock`), trabajo `sol.ventas.cruzar` (03 §5) a pedido del contador, tablas desde la **0089**, función pura, rutas y tarjeta «Cruce con SOL» con faltantes y anulados aparte.

## Fuera de alcance
- Adaptador real de SOL (spec aparte, 023 D3); «Agregar venta desde XML» (tras 034); cruce de compras.
- Lo de la propuesta ausente en SOL y diferencias de monto (P-1); agregar sin formulario u origen `sol` (P-2); cruce automático o programado (P-4).

## Decisiones técnicas
- **D-1 · Puerto.** `listarComprobantesEmitidos(credencial, {periodo})` devuelve los emitidos por fecha de emisión: identidad, fecha, receptor, moneda, tipo de cambio, `total` y los componentes que SOL dé (cadenas decimales), `estado` (`vigente`/`anulado`) y `fuente` (`portal`/`sistema_propio`: oculta las dos consultas por serie, 01 §7 regla 8). Errores de 023 D-1; no guarda la credencial.
- **D-2 · Mock.** `inyectar` → `fixtures/sol/emitidos/{ruc}/{periodo}.json` → generado determinista: ventas de `MockSireApiClient` más B001-291, una nota 07, una factura USD (tipo de cambio de 3 decimales), un anulado, un número con ceros a la izquierda y uno de cada `fuente`.
- **D-3 · Trabajo.** Cola y canal `sol`, `credencial: "sol"`, `{periodo}` estricto, dedupe por cliente y periodo. Lee SOL fuera de transacción, valida cada fila (`Money`, 013 D25(5)) y escribe con una función `SECURITY DEFINER` acotada. Todo o nada: fila ilegible → `ErrorDatos`; más de 20.000 → `cruce_demasiado_grande`. Credencial inválida: 023 D-9. `resultado`: solo conteos.
- **D-4 · Persistencia.** `venta_cruce` (encabezado, conteos) y `venta_cruce_emitido` (foto de SOL, `NUMERIC(14,2)`, nulo si falta): `tenant_id`, RLS forzada, solo inserción.
- **D-5 · Cruce al leer.** `cruzarEmitidos(emitidos, ventas)` (`packages/domain/src/cruce-ventas/`) compara por `claveNormalizada`. Las ventas `sire`, `manual` y excluidas cuentan como presentes (013 D7). Usa el último cruce contra las ventas actuales: lo agregado después desaparece sin recruzar. Anulados aparte (P-3).
- **D-6 · API.** Rutas `…/periodos/:periodo/ventas/cruce-sol`, con `ClienteScopeGuard` (cliente ajeno: 404). Corren en cualquier estado del periodo.
  - `POST` (`sire.descargar`, P-5): 202 con `{trabajoId}` o el pendiente. Cliente archivado o credencial ausente o inválida: 409 de 026 D-5.
  - `GET` (`clientes.ver`): `CruceVentasDto` con fecha, conteos, `faltantes[]` y `anulados[]`, o `sin_cruce`.
- **D-7 · Agregar.** «Agregar» abre `agregar-venta.tsx` prellenado con SOL y envía a `POST …/ventas` de 013, con su permiso, cuadre, 409 por duplicado y bloqueos de 012b D5. Origen `manual` (P-2).
- **D-8 · Frontend.** «Cruzar con SOL» sigue el trabajo con `seguirTrabajos`. La tarjeta muestra, como texto, fecha, faltantes con «Agregar» (o «Todo lo emitido en SOL está en la propuesta») y anulados; sin permiso, sin acciones.
- **D-9 · Auditoría y trazas.** `ventas.cruce_solicitado` y `ventas.cruce_ejecutado` (solo conteos) en el catálogo de 017. Logs y errores sin clave, montos ni documentos.

## Criterios de aceptación
- [ ] CA-1 (HU-13, boleta 291): con B001-290 y B001-292 en la propuesta y B001-291 en el mock, el cruce lista B001-291 con «Agregar»; agregada desde el formulario prellenado, sale de la lista y la serie queda «Numeración completa» sin volver a cruzar.
- [ ] CA-2 (RF-054): una nota de crédito 07 ausente de la propuesta sale como faltante y, al agregarla, se guarda en negativo.
- [ ] CA-3 (D-5): `03|b001|00291` es la misma clave que `03|B001|291`. Una venta excluida o manual cuenta como presente. Un anulado sale en `anulados[]` y no en los faltantes.
- [ ] CA-4 (D-3): una fila ilegible o más de 20.000 emitidos no guardan nada. Un `ErrorTransitorio` se reintenta. Repetir el cruce crea un encabezado nuevo.
- [ ] CA-5 (USD): una factura USD con tipo de cambio 3.752 se prellena y se guarda sin perder decimales. Descuadrada: 400 `venta_descuadrada`.
- [ ] CA-6 (D-6): cliente ajeno: 404. Sin `sire.descargar`: 403 y sin botón. Los 409 no encolan. Con el periodo `generado`, el cruce corre y «Agregar» da 409 `periodo_generado`.
- [ ] CA-7 (D-4): sin `withTenant()` no se ve nada; `UPDATE`/`DELETE` fallan incluso con el rol del backend; la función no escribe en otro cliente ni toca `venta`; catálogo de 002 y HU-40.
- [ ] CA-8 (D-9): ningún log, error ni `resultado` lleva clave, montos ni documentos. Un `<script>` del mock sale como texto.
- [ ] CA-9: suites tocadas, `test:aislamiento`, typecheck, lint, `db:migrate` ×2 y un E2E (cruzar → B001-291 → agregar) en verde.
- [ ] Casos reales: boleta 291 (CA-1) y redondeo USD (CA-5). San Juan, mixta y zapatilla no aplican.

## Dependencias
- Specs: 013, 012b, 023, 026, 034. Externas: adaptador real de SOL.
- Riesgo [real]: no está confirmado que SOL liste boletas una por una ni qué montos da; el adaptador real revisa el contrato del mock.

## Decisiones del usuario (2026-11-29)
- **P-1:** solo lo que está en SOL y falta en la propuesta.
- **P-2:** formulario de 013 prellenado, origen `manual`; sin migrar `venta`.
- **P-3:** anulados en lista informativa aparte, sin «Agregar».
- **P-4:** corre solo cuando el contador lo pide.
- **P-5:** permiso `sire.descargar`.
