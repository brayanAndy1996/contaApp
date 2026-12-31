# Cierre 072 · Montos en soles para comprobantes en dólares

## Qué quedó (2026-12-24)
- Corte 1 (compras) verificado. El SIRE y su archivo van en soles. Una alta a mano o desde XML en dólares se convierte una sola vez, al entrar (R-1, R-2). El XML en dólares no mueve montos de una fila en soles (R-4).
- Columna `moneda_montos` (migración 0113, admite vacío, sin valor por defecto): vacía en una fila del SIRE = soles; en una agregada en USD = por confirmar.
- Agregadas en USD «por confirmar»: impiden generar hasta «Convertir a soles» o «Ya están en soles» (P-2). Filas del SIRE «por revisar» (sugerencia con XML en USD o total cambiado): salen al editar sus montos o con «Ya están en soles», con versión nueva y sin cambiar montos.
- Tolerancia del IGV en USD: 0.015 × TC + 0.01, hacia arriba (R-5). El cuadre del total sigue en 0.00.
- Rótulos «en soles» en grilla, edición y Excel. La lupa muestra el XML en dólares sin convertir, con aviso y sin «difiere».
- Archivos ya generados: intactos. Si llevan agregadas en dólares o un impacto de IGV inexacto, se avisa en la versión y en su envío.
- Resumen de ventas y prorrata avisan «ventas en USD sin comprobar». Los montos de ventas no cambian.

## Criterios
- CA-1 a CA-9: cumplidos, con evidencia en `resultados.md` (T14 y T16c). Casos reales: cumplidos.
- CA-10 a CA-18: cumplidos en el corte 2 (abajo).

## Hallazgos
- H-072-1 a 5 corregidos en T13; H-072-6 y 7 en T16. Ninguno abierto (`HALLAZGOS.md`).

## Decisiones del usuario
- P-1 (ventas: una venta USD real antes del corte 2; si no hay ninguna, soles), P-2 (agregadas «por confirmar» bloquean generar, también en lote), P-3 (alta en dólares: se ven los soles antes de guardar) y P-6 (dos cortes).
- P-4: tolerancia 0.015 × TC + 0.01, ampliada tras T12 (usuario, 2026-12-24).
- «Ya están en soles» en las «Por revisar» (usuario, 2026-12-23).
- P-5: no se envió a SUNAT ningún archivo con compras USD agregadas (usuario, 2026-12-24).

## Límite aceptado (T16)
- Si tras «Ya están en soles» se cambian los montos, el archivo viejo vuelve a avisar. Su TXT ya no coincide con los datos: hay que generar otro, que nace sin aviso. Es un aviso de más en una versión superada, nunca uno de menos.

## Verificación
- Suite completa en T14 (PostgreSQL 16; lint, typecheck y build limpios). Tras los arreglos de H-072-6 y 7 (T16) corrieron solo las pruebas 072 y las afectadas.
- Rojas ajenas, conocidas: `credencial-r1a.adv.spec.ts:150` (PG 16) y E2E `correo.e2e.ts:226`, `cuenta-segura.e2e.ts:138` y `bandeja.e2e.ts:300` (intermitente).
- Cobertura: cumple los umbrales, con la salvedad de dos archivos de `db`: `packages/db/src/compras/repositorio.ts` (83.3 % de ramas) y `packages/db/src/compras/operaciones.ts` (88.1 %). Sus líneas anteriores a la 072 quedan bajo 90 %; la config de `db` no les fija umbral. El frontend no tiene configuración de cobertura.
- CI completo en verde en 4af3d04 (PostgreSQL 17, Mailpit y E2E). Sin verificar: una venta USD real (P-1) y el archivo aceptado por SUNAT.

## Al desplegar
1. Backend y worker juntos. `despliegue/scripts/actualizar.sh` migra (0113) con la versión anterior en marcha y luego reinicia todo.
2. Lo que la versión anterior escriba en ese rato queda con marca vacía: una agregada en USD sale «por confirmar», nunca mal marcada.
3. «Volver a evaluar» en cada periodo abierto: revisa de nuevo las sugerencias guardadas y rechaza las viejas. Un previo abierto o una generación en cola con compras USD cambia de huella y responde `resumen_cambiado`.
4. Avisar al contador: revisar las filas «por revisar» y las agregadas «por confirmar».
5. Sin vuelta atrás simple: la versión anterior volvería a convertir las altas nuevas. Se corrige hacia adelante.

## Pendiente
- 058 (`058-grilla-compras`): revisar R-1, R-2, R-7, CA-1 y CA-6 (ESTADO; la spec 072 nombra R-7, CA-1 y CA-6). Riesgos:
  - Poner TC a una fila del SIRE USD que no lo tenía: sin TC, SUNAT dejó los montos en dólares, y `monedaDeMontos` toma una fila del SIRE con TC como soles. Los dólares pasarían sin convertir. La R-6 de la 058 (TC solo en USD) no lo impide.
  - Corregir el TC: la CA-6 de la 058 espera soles nuevos; en una fila del SIRE con TC los soles vienen del SIRE y no deben cambiar (CA-8 de la 072). Decidir en la 058.
- Descarga del SIRE: una compra en otra moneda, o en USD sin tipo de cambio, hace fallar toda la descarga. Se mantiene (spec 072, «Fuera de alcance»).
- Texto preexistente «Se deshizo la operación (1 compras).» (`apps/frontend/lib/compras.ts`): el plural no concuerda con 1. No lo toca la 072.

# Corte 2 (2026-12-31)

## Qué quedó
- **Entrega A, compras** (PR #45, 69fd87de): el XML en dólares se compara y mueve montos convertido a soles; confirmación obligatoria. Sugerencias viejas: «Volver a evaluar».
- **Entrega B, ventas** (PR #46, 5119d4d9): las del SIRE con tipo de cambio se toman en soles; el alta guarda soles; las agregadas antiguas quedan «Por confirmar» y bloquean generar; una venta en dólares se corrige en soles. Migración 0117 (`moneda_montos` en `venta` y `venta_version`).
- P-1 comprobada por el usuario con una venta real y su PDF: **«en soles»** (V0, 2026-12-31). Se calcula solo en `monedaDeMontosVenta`.

## Criterios y verificación
- CA-10 a CA-18 cumplidos (`resultados.md`). CI de los dos PR en verde (PostgreSQL 17, E2E incluida).
- Hallazgos H-A4-1 y 2, H-A6-1, H-B9-1 a 3 y H-B11-1 (035), corregidos.

## Al desplegar
Respaldo → 0117 → backend y worker juntos. Después, resolver las «Por confirmar» y comparar el coeficiente de prorrata de los meses con ventas en dólares. **Sin vuelta a la versión anterior.** Guía 21.

## Abierto
- P-9: si se envió a SUNAT un archivo con ventas en dólares agregadas (el usuario no ha contestado). V0: falta también si los montos suman el total.
- Consulta de prorrata cerca de su límite de 150 ms (`resultados.md`, B13). H-B11-2 y comprobantes repetidos del cruce SOL: `ESTADO.md`.
- Caso conocido, sin cambiar: proveedor marcado ISC con IGV distinto de 0 y base igual al ISC: la sugerencia mueve toda la base y ese IGV queda sin base; pide confirmación.
