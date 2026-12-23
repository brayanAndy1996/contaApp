# Spec 053 · Tasas de IGV con vigencia

Estado: aprobada (usuario, 2026-12-23)
Nivel de riesgo: **A** — (1) sí: hoy sugiere partir la base de una factura correcta y bloquea su archivo; (3) sí: aceptar esa sugerencia deja montos mal sin que se note; (4) sí: fecha de emisión, notas, dos libros y cuatro puntos de cálculo.
Cubre: RF-170 (nuevo, `docs/02-requerimientos.md` M17); corrige RF-082 y RF-088 · Origen: contador, §2.4 y §2.5 de `docs/requerimientos/2026-12-contador.md`

## Problema (código actual)
La app solo acepta 18 % y 10 %, sin mirar la fecha. La tasa especial de las MYPE de restaurantes, hoteles y alojamientos es 10.5 % en 2026 y **15 % en 2027** ([SUNAT](https://orientacion.sunat.gob.pe/node/1981), leído el 2026-12-22). Con base 100.00 e IGV 10.50:
- `reglas/motor.ts` dispara R-MIX y sugiere gravado ≈ 58.33 y no gravado ≈ 41.67: **falso**.
- `prevalidacion/aritmetica.ts` (`igvAceptable`) da error `IGV` en compras y ventas y **no deja generar el archivo** (012 D11).
- `compras/edicion.ts` marca la celda como descuadrada.

**Urgencia:** toda factura especial de 2026 falla hoy, y desde el 2027-01-01 fallarán las de 15 %.

## Objetivo
Que cada comprobante se compare con las tasas vigentes en **su fecha de emisión**: sin falsas alarmas en una tasa especial legítima y sin dejar pasar un IGV que no corresponde a ninguna.

## Reglas
- **R-1 · Tabla** en `packages/domain` (P-1), con extremos inclusivos:

| Tasa | Desde | Hasta | Fuente |
|---|---|---|---|
| 18 % | siempre | — | general (IGV + IPM) |
| 10 % | 2022-09-01 (P-2) | 2025-12-31 | especial MYPE |
| 10.5 % | 2026-01-01 | 2026-12-31 | especial MYPE (8 % + 2.5 %), SUNAT |
| 15 % | 2027-01-01 | 2027-12-31 | especial MYPE (12 % + 3 %), SUNAT |

- **R-2 · Fecha:** manda la fecha de emisión, nunca el periodo. Una factura de 2026-12 registrada en 202702 se mira con las tasas de 2026.
- **R-3 · Notas (07, 08, 87, 88):** valen las tasas de la fecha del documento modificado y las de la nota. Si no se conoce esa fecha, valen todas las tasas de la tabla con inicio ≤ fecha de la nota (P-3).
- **R-4 · Una sola función** decide si un IGV cuadra; la usan R-MIX, la prevalidación de compras y ventas y la edición de celdas. Tolerancia sin cambios (±0.01); IGV 0.00 sin cambios.
- **R-5 · R-MIX:** el estimado sin XML sigue a 18 % (011 D-7). Con XML, el gravado es exacto si cae en el rango de **cualquier** tasa vigente.
- **R-6 · Textos:** la explicación nombra las tasas vigentes: «1.61 no es 18 % ni 10.5 % de 21.48».
- **R-7 · Sin condiciones:** no se verifica si el emisor es MYPE del rubro. Que tenga derecho a la tasa lo decide el contador.

## Fuera de alcance
- IVAP (4 %, tributo 1016) y exportaciones en ventas: 060. En compras el IVAP llega en «no gravadas» y «otros tributos», con IGV 0.00: no dispara R-MIX.
- Cambiar qué errores bloquean la generación: decisión D-1 de la hoja de ruta.
- El desglose IGV/IPM.

## Criterios de aceptación
- [ ] CA-1: compra emitida el 2026-10-15 con BI 100.00 e IGV 10.50 → sin R-MIX, sin error `IGV`, celda «cuadra» y `apto = true`.
- [ ] CA-2: la misma prueba en ventas.
- [ ] CA-3 (matriz fecha × tasa): 10.00 cuadra en 2025 y no en 2026; 10.50 cuadra en 2026 y no en 2025 ni 2027; 15.00 cuadra en 2027 y no en 2026; 18.00 siempre. Bordes: 2025-12-31, 2026-01-01, 2026-12-31 y 2027-01-01.
- [ ] CA-4 (R-2): factura del 2026-12-20 a 10.5 % en el periodo 202702 → cuadra.
- [ ] CA-5 (R-3): nota de crédito del 2027-01-10 a 10.5 % que modifica una factura de 2026-12 → cuadra; igual sin documento modificado conocido.
- [ ] CA-6: mixta 21.48 / 1.61 en 2026-10 → R-MIX con rango 8.92–8.97, estimado 8.94 y el texto de R-6; con XML, exacto 8.97.
- [ ] CA-7: mixta con parte gravada a 10.5 % y su XML → el gravado del XML se acepta como exacto.
- [ ] CA-8: en un periodo abierto ya cargado, «Volver a evaluar» (`compras.reevaluar`) quita los R-MIX falsos sin tocar montos ni versiones.
- [ ] CA-9: el mismo comprobante da igual resultado en las cuatro rutas de R-4 (prueba por propiedades contra un oráculo).
- [ ] CA-10: 5.000 comprobantes en < 3 s (RNF-033).
- [ ] CA-11: `docs/01` §7, RF-082, la guía (08, 09, 10, 12) y el curso (10, 12) ya no dicen «18 % ni 10 %» como regla fija.
- [ ] Casos reales aplicables: mixta 21.48/1.61 · redondeo USD · San Juan ISC (IGV 0.00 sigue siendo R-ISC).

## Dependencias
- Specs: 010, 011, 012, 013, 014 y 027 (`compras.reevaluar`). Sin migraciones.
- Externas: ninguna.

## Preguntas abiertas (recomendación entre corchetes)
- **P-1 · Dónde vive la tabla:** (a) constante del dominio, con pruebas; (b) tabla editable por el super-admin. **Decisión (usuario, 2026-12-23): (a) constante del dominio.** [(a): cambia una vez al año por ley y una edición equivocada en pantalla afectaría a todos los estudios en silencio. La función recibe la tabla como dato, así que (b) sigue siendo posible.]
- **P-2 · Inicio del 10 %:** hoy se acepta en cualquier fecha. **Decisión (usuario, 2026-12-23): 2022-09-01 a 2025-12-31; pendiente de que el contador lo confirme (D-8), no bloquea.** [2022-09-01, inicio de la Ley 31556; **lo confirma el contador**. Fuera de ese rango solo 18 %.]
- **P-3 · Nota sin documento modificado:** **Decisión (usuario, 2026-12-23): como se recomienda.** [aceptar las tasas anteriores a su fecha: prioridad del contador, «sin falsas alarmas».]
- **P-4 · Desde 2028:** SUNAT solo publica hasta 2027. **Decisión (usuario, 2026-12-23): como se recomienda.** [La tabla queda sin tasa especial desde 2028-01-01; nota en `ESTADO.md` para revisarla en noviembre de 2027.]
