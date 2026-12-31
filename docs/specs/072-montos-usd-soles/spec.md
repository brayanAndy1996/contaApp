# Spec 072 · Montos en soles para comprobantes en dólares

Estado: corte 1 hecho (2026-12-24, PR #35); corte 2 hecho (2026-12-31, PR #45 y #46): P-7 (a), P-8 (a), P-1 comprobada «en soles»; P-9 sin responder, no bloquea (spec aprobada por el usuario, 2026-12-23)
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
- **Corte 2:** ventas según P-1; lupa y reglas usan el XML convertido (±0.01 por componente) y piden confirmación. Detalle en la sección siguiente; diseño en `plan-corte2.md`.

## Corte 2 · Reglas
R-1 a R-5 valen también en ventas, con sus 12 componentes (060). Además:
- **R-6 · Venta del SIRE en USD con TC:** sus montos son soles y no se convierten en ningún sitio: resumen, impacto del previo, IGV estimado, prorrata, umbral de 700.00 y Excel. Su línea del archivo no cambia. Vale también para las importadas de un archivo: la vista previa avisa de que sus montos se toman en soles.
- **R-7 · Agregar una venta USD, a mano o desde el cruce SOL:** se escriben dólares, se ven los soles antes de guardar y se guardan en soles (P-3). El TC pasa a ser obligatorio, como en compras.
- **R-8 · Agregadas USD antiguas:** quedan «por confirmar» e impiden generar (P-2) hasta «Convertir a soles» o «Ya están en soles»; «Volver al original» las deja otra vez por confirmar. Mientras, resumen y prorrata las convierten y avisan. En 0.00 no hay nada que confirmar: se corrige directamente. Convertir o confirmar no la deja «corregida», que se mide contra esa decisión, pero permite volver al original; decidir otra vez da 409.
- **R-9 · Corregir una venta USD:** en soles, lo que declara el archivo, como en compras; moneda y TC no cambian. No se corrige una «por confirmar» (antes se confirma) ni una sin TC.
- **R-10 · Meses de la prorrata:** el mes declarado y el ingresado a mano no cambian. El que sale del SIRE se corrige solo al desplegar. La prorrata usada no se toca: si difiere, sigue la alerta de hoy.
- **R-11 · XML en USD, en compras y ventas:** la lupa muestra dólares y soles, y compara en soles con el TC de la fila: ±0.01 por cada columna distinta de 0.00 que forma la cifra (al menos ±0.01). En compras, R-ISC, R-ICB y R-MIX sugieren el monto convertido, siempre con confirmación. R-RED sigue como hoy: un céntimo de redondeo no dice qué columna está mal.

**Fuera del corte 2:** venta USD del SIRE sin TC (hoy entra, no suma e impide generar: se excluye o se corrige en origen); corregir TC, fecha o cliente de una venta; diferencia de TC frente a lo emitido (V§1.3, spec 074); exportaciones en la prorrata (060b).

## Datos ya guardados
Nada se convierte solo ni se pisa (RNF-052).
- **Filas del SIRE:** bien guardadas; resumen e IGV se corrigen al desplegar. Se listan «por revisar» las que aceptaron una sugerencia con XML real en USD o cambiaron de total. «Ya están en soles» las saca de la lista con versión nueva, sin cambiar montos (usuario, 2026-12-23).
- **Agregadas USD:** quedan «por confirmar», con «Convertir a soles» o «Ya están en soles» (versión nueva, se deshace). Mientras, el resumen las convierte, como hoy.
- **Archivos generados:** intactos. Si pueden llevar agregadas en dólares o un impacto en IGV mal calculado, se avisa en la versión y en su envío.

- **Ventas (corte 2):** las del SIRE están bien guardadas; solo cambian los totales. Las agregadas USD, según R-8. Archivos: intactos, con los mismos avisos que en compras.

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
- [x] CA-10 (corte 2): venta del SIRE en USD de 375.00 + 67.50, TC 3.750, y una exonerada de 125.00; los otros 11 meses en 0.00 → la venta USD suma en el resumen 375.00, 67.50 y 442.50 (hoy 1406.25, 253.13 y 1659.38); IGV de ventas 67.50; coeficiente 75.00 % (hoy 91.84 %); excluirla da impacto −67.50 (hoy −253.13); su línea del archivo no cambia. Una boleta USD de 442.50 o 699.99 no exige cliente; una de 700.00, sí.
- [x] CA-11 (alta): US$ 100.03 + 18.01 con TC 3.750, a mano y desde el cruce SOL → se ven, guardan y escriben 375.11, 67.54 y 442.65, `USD`, `3.750`. Exportación de US$ 533.33 → 1999.99. Nota de −20.00 − 3.60 → −75.00 − 13.50. Sin TC, 400.
- [x] CA-12 (antiguas): una agregada de 100.00 + 18.00 con TC 3.750 → «por confirmar» y previo no apto; «Convertir», 375.00 + 67.50; «Ya están en soles», 100.00 + 18.00; volver al original la marca de nuevo. En 0.00 no bloquea.
- [x] CA-13 (corregir): la de 375.00 + 67.50 a 370.00 + 66.60 → 436.60, `USD`, `3.750`, 1 modificada, impacto −0.90; volver al original → 375.00 + 67.50. «Por confirmar» o sin TC, 409 y nada escrito.
- [x] CA-14 (redondeo): venta USD de 375.11 con IGV de 67.45 a 67.59 → sin error `IGV`; con 67.44 o 67.60, error. En PEN sigue ±0.01. Una venta de 0.50 + 0.10 con total 0.59 no cuadra; corregirla con los mismos montos la deja en 0.60.
- [x] CA-15 (lupa, compras y ventas): 375.11 + 67.54 = 442.65 y XML de US$ 100.03 + 18.01, TC 3.750 → nada difiere; con base 375.12, tampoco; con 375.13, difiere la base.
- [x] CA-16 (reglas): fila de CA-4 con TC 3.750 → R-ISC sugiere mover 187.50, con confirmación; nunca 50.00. Compra PEN con XML USD: sin cambios.
- [x] CA-17 (datos): tras migrar, ventas, versiones y SHA-256 de archivos son idénticos; descargar lo mismo, 0 nuevas y 0 distintas; un mes declarado y la prorrata usada no cambian; 5.000 ventas en < 2 s.
- [x] CA-18 (publicación): el PR de ventas no se fusiona sin la respuesta «en soles» de la comparación con el PDF (tarea V0 de `tasks-corte2.md`).
- [x] Casos reales: redondeo USD (cifras inventadas), San Juan ISC, mixta 21.48/1.61 y zapatilla.

## Decisiones cerradas que cambia
010 D7 (solo dónde se aplica) · 011 CA-10 · 012 D3 · 013 D11 y P-10 · 014 D-8 y D-10 · 016 D-6 y CA-9 · 026 R-2 · 043 punto [B] 6 · 053 R-4 (tolerancia, solo USD).

Corte 2: 013 D9 y D11 · 026 R-2 · 034 D-2 y D-5 · 043 punto [B] 6 (umbral en ventas) · 059 R-6 y R-11 · 060 P-5 y P-6 (±0.01, solo USD).

## Dependencias
- Specs: las citadas, hechas. Una migración (columna que admite vacío); el corte 2 añade la 0117. Backend y worker juntos; luego, «Volver a evaluar».
- Externas: una venta real en USD (P-1).

## Decisiones (usuario, 2026-12-23)
- **P-1 · Ventas:** comprobar una venta USD real antes del corte 2; si no hay ninguna, asumir soles. *2026-12-28: el contador afirma que vienen en soles y el usuario aprobó seguirlo. Antes de publicar el corte 2 se compara una venta USD real con su PDF.*
- **P-2 · Agregadas «por confirmar»:** impiden generar hasta confirmarlas, también en lote.
- **P-3 · Alta a mano en USD:** se escriben los dólares y se ven los soles antes de guardar. El contador puede confirmarlo después.
- **P-4 · Tolerancia del IGV en USD:** la de R-5; ampliada de 0.01 a 0.015 × TC tras T12 (usuario, 2026-12-24).
- **P-6 · Publicación:** en dos cortes.

## Pregunta abierta (no bloquea)
- **P-5 · ¿Ya se envió a SUNAT un archivo con compras USD agregadas? (usuario, 2026-12-24):** no se envió ninguno; no hay periodos que corregir.

## Preguntas del corte 2 (P-7 y P-8 decididas: (a); P-9, abierta)
- **P-7 · ¿Se publica la parte de compras sin esperar la comparación?** La lupa y las reglas con XML en dólares no dependen de P-1.
  - (a) Dos entregas: primero compras; ventas, cuando la comparación diga «en soles». Si sale mal, solo se detiene ventas.
  - (b) Todo junto: un solo despliegue, pero compras espera también.
  - *Recomendada: (a).*
- **P-8 · ¿Y si ningún cliente tiene una venta USD real que comparar?** P-1 decía «si no hay ninguna, asumir soles»; después se acordó comparar antes de publicar.
  - (a) Ventas espera a la primera venta real; hasta entonces siguen los totales inflados y sus avisos, y la 060b también espera.
  - (b) Se publica asumiendo soles y se mantiene el aviso «sin comprobar». Si el supuesto fuera falso, se declararía IGV de menos.
  - *Recomendada: (a). Con la palabra del contador es probable que vengan en soles, pero nadie lo ha visto.*
- **P-9 · ¿Ya se envió a SUNAT algún archivo de ventas con una venta USD agregada en ContApp?** (como P-5). No bloquea el desarrollo.
  - (a) Ninguno: no hay nada que corregir.
  - (b) Alguno, o no se sabe: ese archivo pudo declarar dólares como soles; el contador revisa esos meses y ve si toca un ajuste posterior en SOL. La app los señala, no los corrige.
  - *Recomendada: revisarlo antes de publicar y responder solo (a) o (b), sin datos del cliente.*
