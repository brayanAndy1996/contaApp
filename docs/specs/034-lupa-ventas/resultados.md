# Resultados 034 · Verificación (T8)

Veredicto: **CA-1 a CA-10 cumplidos** (cada uno contra `spec.md`). Todas las suites en verde tras el único cambio aprobado por el usuario (2026-11-29) en la prueba ajena `ronda2b.adv.spec.ts` (ver «Fallo»).

## CA → prueba → resultado

| CA | Prueba que lo cubre | Resultado |
| -- | ------------------- | --------- |
| CA-1 | `lupa-lectura.int.spec.ts` «CA-1 · B001-290 sin XML» (cabecera «Consumidor final», origen, marcas, `sin_xml`; descarga 404) y «una venta que no cuadra lleva «No cuadra»»; `detalle-venta.spec.ts` (B001-290); UI: `lupa-venta.spec.tsx` «CA-1» (+ error 404 con «Reintentar») | verde |
| CA-2 | `lupa-escritura.int.spec.ts` «CA-2» (200 con ítems y 7 columnas, descarga mismos bytes, sin evaluar compras; XML que difiere marca solo sus columnas); `lupa-lectura.int.spec.ts` «CA-2» (descarga con `nosniff`); UI: `lupa-venta.spec.tsx` «CA-2» (recarga el detalle sin recargar la página, diferencia con texto) | verde |
| CA-3 | `lupa-escritura.int.spec.ts` «CA-3»: otro emisor/tipo/serie/número/receptor → 422 `xml_ajeno` con el campo; consumidor final sin receptor; B001-292 contra XML de B001-290 → `numero`; no-XML y `<!DOCTYPE` → 422 `xml_invalido` sin fila ni archivo; `xml_incompleto` y 413/1 MiB. Unidad: `identidad-venta.spec.ts`, `detalle-venta.spec.ts` (shared). UI: 422 dice el campo | verde |
| CA-4 | `lupa-escritura.int.spec.ts` «CA-4»: con `subido` y con `real`, otra subida → 409 `xml_existente`, nada cambia, 0 `compra_evaluacion` | verde |
| CA-5 | `lupa-lectura.int.spec.ts` «CA-5» (USD/USD sin aviso con redondeo USD; PEN/USD con aviso; NC en negativo, y en positivo difiere); `detalle-venta.spec.ts` (backend) «comparación SIRE contra XML» | verde |
| CA-6 | `armazon-lupa.spec.tsx` (← →, Esc, foco; sin origen de foco no falla); `lupa-venta.spec.tsx` «CA-6» (orden de la grilla, Enter no hace nada, Esc devuelve el foco; primera venta con «anterior» deshabilitado); `grilla-ventas.lupa.spec.tsx` | verde |
| CA-7 | Backend: `lupa-lectura.int.spec.ts` y `lupa-escritura.int.spec.ts` «CA-7» (404 ajena/otro estudio/sin alcance/inexistente en las 3 rutas, 403 sin `sire.clasificar`, 409 `cliente_archivado`, canarios de glosa, razón social y XML ausentes de logs y errores); `hu40-api.int.spec.ts` (3 casos nuevos + «toda ruta registrada tiene un caso»). UI: `lupa-venta.spec.tsx` «CA-7» (sin permiso no hay «Subir XML»; `<script>` en glosa como texto, `querySelector("script") === null`). Revisión de código: el único `Logger` de `lupa.service.ts:151` es un aviso fijo sin datos | verde |
| CA-8 | `lupa-lectura.int.spec.ts` «CA-8» (`no_aplica`, sin descarga); `detalle-venta.spec.ts`; UI `lupa-venta.spec.tsx` «un tipo fuera de 01/03/07/08 no ofrece «Subir XML» y dice por qué» | verde |
| CA-9 | UI: `estado-xml.pendiente.spec.tsx` (feliz: «Pendiente» ofrece «Subir XML», recarga y deja de seguir el trabajo; error: sin `sire.clasificar` no se ofrece). Servidor: **nueva** `apps/worker/src/trabajos/procesadores/obtener-xml-034.int.spec.ts` (2 pruebas): subido antes de que el trabajo lea → omitido, proveedor sin llamadas; subido mientras el proveedor responde (pausado) → `existente_no_simulado`, omitido, archivo del worker borrado, el `subido` n=1 sigue vigente y sin nueva evaluación. Antes solo había prueba unitaria con mock (`obtener-xml-ramas.spec.ts:382`) | verde (2/2) |
| CA-10 | Las 10 specs de compras/gastos de D-6 (`lupa-compra*`, `lupa-correcciones`, `subir-xml`, `agregar-desde-xml`, `lupa-gastos`, `lupa.avisos-t1`, `page.integracion`, `compras.estatico`) sin diff desde `9c3bc1d` (`git diff --stat` vacío) y en verde en la suite completa del frontend | verde |
| Casos reales | Boleta 291: B001-290 (CA-1) y B001-292 contra XML de 290 → `numero` (CA-3, `identidad-venta.spec.ts` y `lupa-escritura.int.spec.ts`). Redondeo USD (CA-5): `lupa-lectura.int.spec.ts`. San Juan, mixta, zapatilla: no aplican | verde |

## Comandos y salidas

| Comando | Resultado |
| ------- | --------- |
| `pnpm --filter @contapp/{shared,domain,backend,frontend} typecheck` | 4/4 salida 0 |
| `pnpm --filter @contapp/{shared,domain,backend,frontend} lint` (`--max-warnings=0`) | 4/4 salida 0 |
| `pnpm --filter @contapp/worker typecheck` y `lint` (incluye la prueba nueva) | salida 0 |
| `vitest run` shared | 77/77 archivos, 4429/4429 pruebas |
| `vitest run` domain (tras el arreglo aprobado) | 176/176 archivos, 3989/3989 pruebas (3 `todo`) |
| `pnpm --filter @contapp/domain test:rendimiento` (serie) | 1/1 archivo, 2/2 pruebas |
| `vitest run` backend (unitarias) | 130/130 archivos, 1660/1660 |
| `vitest run` frontend | 192/192 archivos, 1911/1911 |
| `vitest run --mode int` backend, BD `contapp_034t8` (tramo A: ventas, compras, aislamiento, clientes, archivos) | 63/63 archivos, 2314/2314 pruebas, `CI_EXIT=0` |
| ídem, tramo B (resto de módulos) | 127/127 archivos, 2603 verdes (más 1 `expected fail` y 1 omitida declaradas en sus propias pruebas), `CI_EXIT=0` |
| `obtener-xml-034.int.spec.ts` (worker, BD `contapp_034t8`) | 1/1 archivo, 2/2 pruebas, `CI_EXIT=0` |

Para correr el worker hubo que enlazar sus dependencias con `pnpm install --offline --frozen-lockfile --ignore-scripts --filter "@contapp/worker..."` y construir `storage`, `correo`, `db`, `crypto`, `queue` y `sunat` (solo `node_modules` y `dist`, sin cambios rastreados).

## Fallo (resuelto con aprobación del usuario)

- `packages/domain/src/ronda2b.adv.spec.ts:124` · R2b-1: la lista cerrada `esperados` no incluía `compararIdentidadVenta`, la función pública nueva de T1 (D-3); la primera corrida dio 175/176 archivos. El usuario aprobó (2026-11-29) agregar solo el literal `"compararIdentidadVenta"` a `esperados`; con eso `domain` da 176/176 archivos y 3989/3989 pruebas.

## E2E y CI

- E2E (`E2E_CONSERVAR_BD=1 flock /tmp/contapp-e2e.lock pnpm e2e lupa --trace off`): **no viable aquí** (`tests/e2e` sin `node_modules` y sin navegadores de Playwright; no se corre `playwright install`). Lo correrá el CI de GitHub en el PR. `tests/e2e/flujos/lupa.e2e.ts` es de 016 y 034 no lo toca.
- Corrida de CI de GitHub: pendiente hasta el push del PR.
- Canarios en logs (CA-7): sin hallazgos (pruebas con canarios en glosa, razón social y XML en lectura, descarga y subida buena y mala).

## Corrección del CI del PR #10: cobertura de `lupa.service.ts`
- El umbral del backend (90 % por archivo) fallaba en `lupa.service.ts` (statements 86,36 %, branches 77,27 %): `limpiar()` de `subir` y el `catch` de `storage.leer` en `descargar` no tenían prueba. No se tocó producción ni el umbral.
- Prueba nueva `apps/backend/src/modules/ventas/lupa-cobertura.int.spec.ts` (4 casos): fallo tras `guardar` borra la ruta escrita y relanza el error original (409); `eliminar` rechazando no oculta el error y su aviso no lleva ruta ni causa (D-8); `ArchivoNoEncontradoError` da 404 `no_encontrado`; otro error de `leer` da 500 sin detalle.
- Cobertura local con las 3 int.spec de lupa (30/30 pruebas): `lupa.service.ts` statements 96,96 %, branches 90,9 %, funciones 100 %, líneas 100 %.
