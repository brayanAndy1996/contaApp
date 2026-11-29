# Cierre 034 · Lupa de ventas

Nivel C · estado verificada · rama `claude/keen-hawking-90vup4`, sin mergear. Evidencia completa (CA → prueba → resultado y comandos): `resultados.md`.

## Qué se entregó
- Cubre RF-090 a RF-093, RF-096, RF-098, RF-099 y HU-20, HU-22 (ventas).
- Lupa de ventas en la grilla: detalle, «Subir XML» y descarga del XML vigente (`apps/frontend/components/ventas/lupa-venta.tsx`).
- Armazón común del modal en `apps/frontend/components/lupa/`, usado por compras y ventas; compras sin cambio de comportamiento.
- «Subir XML» en «Pendiente» de la lupa de compras (`apps/frontend/components/compras/estado-xml.tsx`).
- Backend en `apps/backend/src/modules/ventas/`: `GET …/detalle`, `GET …/xml` y `POST …/xml`; `DetalleVentaDto` en `packages/shared`; `compararIdentidadVenta` en `packages/domain`.
- Sin migraciones: la 0089 sigue libre. Sin cambios de worker de producto (solo la prueba nueva `obtener-xml-034.int.spec.ts`).

## Decisiones del usuario (spec.md, opción (a) en P-1 a P-3)
- P-1: solo «Subir XML»; sin obtención automática del XML de ventas.
- P-2: «Agregar venta desde XML» (RF-055) va en una spec aparte de nivel B, justo después de 034.
- P-3: la lupa de ventas no ofrece acciones de fila (excluir, restaurar, quitar).

## Pruebas ajenas modificadas (aprobación del usuario, 2026-11-29)
- `apps/backend/src/aislamiento/hu40-api.int.spec.ts`: +3 casos de las rutas nuevas (ff3d958).
- `packages/domain/src/ronda2b.adv.spec.ts`: +1 literal «compararIdentidadVenta» en `esperados` (bd080ea; detalle en `resultados.md`, «Fallo»).

## Pendiente
- E2E no corrido aquí (sin Playwright); lo cubre el CI del PR.
- CI de GitHub aún sin correr (pendiente del PR).
