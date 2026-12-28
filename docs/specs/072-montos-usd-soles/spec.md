# Spec 072 · Montos en soles para comprobantes en dólares

Estado: corte 1 hecho (2026-12-24, PR #35); corte 2 pendiente de P-1 (aprobada por el usuario, 2026-12-23)
Nivel de riesgo: **A** — (1) sí: infla el crédito fiscal; (3) sí: nada lo señala; (4) sí: origen, tipo de cambio (TC), XML y datos guardados.
Cubre: RF-193 (nuevo, M17); corrige RF-067, RF-069, RF-093, RF-100, RF-102 y RF-134 · HU-18, HU-25, HU-36

## Problema
El SIRE entrega las compras en USD con los montos **ya en soles** (comprobado por el usuario; RS 040-2022, Anexo 11); la app los toma por dólares. Ejemplo: US$ 100.00 + 18.00 con TC 3.750; el SIRE trae 375.00 + 67.50.

| Ruta | Hoy | ¿Mal? | Debe |
|---|---|---|---|
| Fila del SIRE: descarga, importación y archivo | Montos tal cual | No | Igual |
| Resumen, IGV estimado, impacto del previo | Convierte otra vez: IGV 253.13 | **Grave** | 67.50 |
| Archivo, agregada a mano o desde XML | Lleva 100.00 + 18.00 | **Grave** | 375.00 + 67.50 |
| R-ISC y R-ICB con XML real en USD | Pueden mover dólares en una fila en soles | **Grave** | No mover |
| Lupa con ese XML | Todo «difiere» | Falsa alarma | Comparar en soles |
| R-MIX, error `IGV` y edición | ±0.01 falla por el redondeo de SUNAT | Bloquea sin razón | R-5 |
| Grilla, edición y Excel | «USD» junto a montos en soles | Confunde | Rotular «en soles» |
| Ventas: resumen, prorrata, umbral de 700.00 y altas (también desde el cruce SOL) | Como compras | Sin comprobar | P-1 |

## Reglas
- **R-1 · Todo monto guardado está en soles.** `moneda` y TC describen el **documento**: en el dominio van aparte de los montos, que siempre son `PEN`.
- **R-2 · Se convierte una sola vez, al entrar,** y solo lo que llega en dólares (alta a mano y desde XML): por componente, total = suma (010 D7). Lo del SIRE no.
- **R-3 · Marca:** columna nueva `moneda_montos` en `compra_version`: las altas y las filas del SIRE escriben `PEN`. Vacía en una fila del SIRE = soles; en una agregada USD = **por confirmar**, y así sigue aunque se edite.
  Una fila del SIRE «por revisar» solo sale de la lista si se editan sus montos o con «Ya están en soles»; ninguna otra acción la saca, salvo deshacer la edición que cambió el total: la fila queda con el total del SIRE.
- **R-4 · XML en USD:** sus montos no alimentan reglas sobre una fila en soles; R-GP sigue leyendo la glosa.
- **R-5 · Tolerancia del IGV** si el documento es USD: 0.015 × TC + 0.01, hacia arriba (±0.07 con 3.750): lo que cuadra a ±0.01 en dólares también cuadra en soles. El cuadre del total sigue en 0.00, con la sugerencia de R-RED.

## Alcance
- **Corte 1 (urgente, compras):** R-1 a R-5, rótulos, «por confirmar» y avisos. La lupa muestra el XML sin convertir, con aviso y sin «difiere». Resumen de ventas y prorrata avisan «ventas en USD sin comprobar».
- **Corte 2:** ventas según P-1; lupa y reglas usan el XML convertido (±0.01 por componente) y piden confirmación.

## Datos ya guardados
Nada se convierte solo ni se pisa (RNF-052).
- **Filas del SIRE:** bien guardadas; resumen e IGV se corrigen al desplegar. Se listan «por revisar» las que aceptaron una sugerencia con XML real en USD o cambiaron de total. «Ya están en soles» las saca de la lista con versión nueva, sin cambiar montos (usuario, 2026-12-23).
- **Agregadas USD:** quedan «por confirmar», con «Convertir a soles» o «Ya están en soles» (versión nueva, se deshace). Mientras, el resumen las convierte, como hoy.
- **Archivos generados:** intactos. Si pueden llevar agregadas en dólares o un impacto en IGV mal calculado, se avisa en la versión y en su envío.

## Fuera de alcance
- **Sin TC publicado:** SUNAT deja los montos en la moneda original. Hoy una compra así, o en otra moneda, hace fallar toda la descarga; se mantiene.
- **Contabilidad en dólares:** el archivo siempre declara soles (043, `M=1`).
- **Corregir el TC (058):** cambia los soles; la 058 debe revisar R-7, CA-1 y CA-6.

## Criterios de aceptación
- [x] CA-1: la fila del ejemplo → resumen 375.00, 67.50 y 442.50; IGV estimado con 67.50; excluirla da impacto −67.50; su línea del archivo no cambia.
- [x] CA-2: agregar US$ 100.03 + 18.01 con TC 3.750, a mano y desde XML → guarda y escribe 375.11, 67.54 y 442.65, `USD`, `3.750`.
- [x] CA-3: 375.11 / 67.54 → sin R-MIX ni error `IGV` en regla, edición y previo; con 67.58 y 67.59, tampoco; con 67.60, error. En PEN sigue ±0.01.
- [x] CA-4: fila del SIRE de 1000.00 con IGV 0.00 y XML con ISC US$ 50.00 → nunca sugiere mover 50.00; con glosa «zapatilla», R-GP sigue.
- [x] CA-5: una agregada antigua de 100.00 + 18.00 queda «por confirmar» y el previo no es apto (P-2); «Convertir» da 375.00 + 67.50 y «Ya están en soles» no cambia montos; la versión 1 sigue igual y deshacer la vuelve a marcar.
- [x] CA-6: tras migrar, versiones y SHA-256 de archivos son idénticos; el aviso sale solo donde corresponde.
- [x] CA-7: volver a descargar lo mismo → 0 nuevas y 0 distintas.
- [x] CA-8 (propiedad): el TC de una fila del SIRE no altera ningún total.
- [x] CA-9: el mock entrega el SIRE en soles y su XML en dólares; grilla, edición y Excel dicen «en soles».
- [ ] CA-10 (corte 2, si P-1 = soles): una venta USD de 375.00 + 67.50 suma eso en resumen, IGV y coeficiente; una boleta de 442.50 no exige nombre. *Pendiente: corte 2.*
- [x] Casos reales: redondeo USD (cifras inventadas), San Juan ISC, mixta 21.48/1.61 y zapatilla.

## Decisiones cerradas que cambia
010 D7 (solo dónde se aplica) · 011 CA-10 · 012 D3 · 013 D11 y P-10 · 014 D-8 y D-10 · 016 D-6 y CA-9 · 026 R-2 · 043 punto [B] 6 · 053 R-4 (tolerancia, solo USD).

## Dependencias
- Specs: las citadas, hechas. Una migración (columna que admite vacío). Backend y worker juntos; luego, «Volver a evaluar».
- Externas: una venta real en USD (P-1).

## Decisiones (usuario, 2026-12-23)
- **P-1 · Ventas:** comprobar una venta USD real antes del corte 2; si no hay ninguna, asumir soles. *2026-12-28: el contador afirma que vienen en soles y el usuario aprobó seguirlo. Antes de publicar el corte 2 se compara una venta USD real con su PDF.*
- **P-2 · Agregadas «por confirmar»:** impiden generar hasta confirmarlas, también en lote.
- **P-3 · Alta a mano en USD:** se escriben los dólares y se ven los soles antes de guardar. El contador puede confirmarlo después.
- **P-4 · Tolerancia del IGV en USD:** la de R-5; ampliada de 0.01 a 0.015 × TC tras T12 (usuario, 2026-12-24).
- **P-6 · Publicación:** en dos cortes.

## Pregunta abierta (no bloquea)
- **P-5 · ¿Ya se envió a SUNAT un archivo con compras USD agregadas? (usuario, 2026-12-24):** no se envió ninguno; no hay periodos que corregir.
