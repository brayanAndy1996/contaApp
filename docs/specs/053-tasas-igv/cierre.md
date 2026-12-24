# Cierre 053 · Tasas de IGV con vigencia

## Qué quedó (2026-12-23)
- Tabla de tasas en `packages/domain/src/dinero/tasas-igv.ts` (R-1, P-1 y P-2): 18 % siempre; 10 % del 2022-09-01 al 2025-12-31; 10.5 % en 2026; 15 % en 2027. Desde 2028 no hay tasa especial (P-4).
- Una sola decisión de IGV, `igvAceptable` (R-4), para R-MIX, prevalidación de compras y de ventas, y edición de celdas.
- Manda la fecha de emisión (R-2). Las notas (07, 08, 87, 88) miran también la fecha del documento modificado (R-3, P-3).
- Backend y worker pasan las fechas (T5). «Volver a evaluar» (`compras.reevaluar`) quita los R-MIX falsos sin tocar montos ni versiones (CA-8).
- Sin migraciones.

## Criterios cumplidos
- CA-1 a CA-11 y casos reales: cumplidos en la verificación de T9 (`resultados.md`).
- CA-10: 5.000 comprobantes en 0.29–0.30 s (límite 3 s).
- CI completo en verde (PostgreSQL 17, Mailpit y E2E) en b806311. Los E2E `correo.e2e.ts:226` y `cuenta-segura.e2e.ts:138` solo fallaron en local.

## Hallazgos
- H-053-1 (baja, preexistente): corregido en T7. R-MIX no marcaba un IGV de ±0.01 sin base o de signo contrario.
- H-053-2 (baja): corregido en T7. Completar la fecha del documento modificado de una nota (re-descarga o importación) no la re-evaluaba.
- H-053-3 (baja): riesgo aceptado por el usuario el 2026-12-23. Una nota que modifica otra nota de 2027, cuyo origen es una factura de 2026 a 10.5 %, da R-MIX y error `IGV`. R-3 queda como está.

## Observaciones de T10
- O-1 (media, al desplegar): un R-MIX falso de 2026 aceptado antes de la 053 dejó la base partida a 18 %. Sus montos cuadran en las cuatro rutas y «Volver a evaluar» no los detecta.
- O-2 (baja, al desplegar): los R-MIX falsos guardados siguen a la vista, con texto contradictorio, hasta «Volver a evaluar» en cada periodo abierto.
- O-3 (baja): `calcular` usa el documento modificado guardado, no el que se está editando; al guardar se corrige. Sin cambios en 053.
- O-4 (baja): fragmentos viejos en `docs/curso/08-dinero-y-dominio.md` y `docs/curso/12-compras.md`. Corregidos en T11 con el código actual; `docs/curso/web/contenido.js` regenerado.

## Al desplegar
1. Desplegar backend y worker juntos (O-2).
2. Pulsar «Volver a evaluar» en cada periodo abierto (O-2). Un previo abierto puede pedir otra revisión.
3. Revisar las compras de 2026 en las que se aceptó un R-MIX antes de la 053 (O-1). «Volver a evaluar» no las detecta: avisar al contador.

## Pendiente
- Contador: inicio del 10 % (P-2, D-8). No bloquea.
- Noviembre de 2027: revisar la tasa especial (P-4; nota en `docs/specs/ESTADO.md`).
- Publicar la versión en el VPS antes del 2027-01-01 («Al desplegar»).
