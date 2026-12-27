# Spec 059 · Ventas: excluir, exportar y corregir montos

Estado: 059a aprobada (usuario, 2026-12-26); 059b aprobada con P-2 y P-5 (usuario, 2026-12-27), por planificar
Nivel de riesgo: **A** — (1) sí: cambia lo declarado; (3) sí: un error no se nota; (4) sí: numeración, prorrata, USD y reenvíos.
Cubre: RF-178, RF-105, RNF-052 · HU-12, HU-25

## Objetivo
Corregir ventas sin perder lo que trajo SUNAT. Hoy no se corrigen, solo se excluyen las del SIRE con error y no hay Excel.

## Alcance
**059a · Excluir y exportar** (sin migración)
- **R-1 · Excluir** cualquier venta del SIRE (P-1). La agregada a mano se quita, como hoy (013 D23).
- **R-2 · Motivo** obligatorio, con la regla de compras (`motivoExclusionSchema`).
- **R-3 · Numeración:** la excluida cuenta como presente (012b D12): «Numeración completa · 1 excluida: F001-11», nunca «Falta». Diálogo y previo avisan del salto ante SUNAT.
- **R-4 · Cruce con SOL:** no sale como faltante (035 D-5; P-4).
- **R-5 · Anuladas:** el diálogo avisa que van en 0.00, no excluidas (P-5).
- **R-6 · Excel** del periodo entero, sin filtros, como compras; hojas «Ventas» y «Excluidas». Columnas: fecha, tipo, serie, número, documento y nombre del cliente, moneda, tipo de cambio (TC), 8 montos, moneda de los montos, origen, versión (059b) y motivo. Los textos pasan por `neutralizarTexto`.
- **R-13 · Notas de una excluida** (P-6): si una nota de crédito o débito vigente del mismo periodo modifica a la venta, lo avisan el diálogo y el previo: «FC01-1 modifica a F001-11, que excluiste. Revisa si también va excluida.» No bloquea ni cambia sumas. Se empareja por tipo, serie y número normalizados, como la numeración. Una nota sin esos datos, o que modifica un comprobante de otro periodo, no avisa.

**059b · Corregir** (una migración)
- **R-7 · Corregir** los 7 componentes de una venta en soles, del SIRE o a mano; el total es su suma. Una excluida, antes se restaura.
- **R-8 · Cuadre en vivo:** el IGV usa `tasasIgvDe` y ±0.01. Si no cuadra, se guarda señalado y bloquea generar. Una nota de crédito en positivo avisa sin bloquear.
- **R-9 · Versiones** como `compra_version`: el original es la 1 y nunca cambia. «Historial»: antes → después, quién y cuándo. «Volver al original» y «Poner en 0.00» crean otra versión.
- **R-10 · Efectos:**

| Dónde | Efecto |
|---|---|
| Grilla, filtro por monto, lupa, resumen, archivo | Montos vigentes |
| IGV estimado y prorrata (026) | Vigentes, salvo en un mes declarado o ingresado a mano |
| Previo | Cuenta «modificadas» e impacto en IGV contra el original |
| Descargar de nuevo | Compara con el original; no pisa la corrección (013 D16) |
| Periodo revisado, generado o enviado | Como hoy: 403 o 409 hasta reabrir (012b D5, 032 P-10) |
| Archivo generado o enviado | Intacto; reabrir y generar crea otro |

- **R-11 · Dólares:** no se sabe si el SIRE los trae en soles (072 P-1). Una venta USD se excluye, se exporta («sin comprobar») y se pone en 0.00; corregirla da 409.
- **R-12 · Seguridad:** excluir y corregir, `sire.clasificar`; Excel, `clientes.ver`. RLS forzada; se borra con el cliente (037). Versión obsoleta: 409. Auditoría sin montos ni motivo.

## Datos existentes y despliegue
- Ninguna venta se reescribe: vale como versión 1. Las exclusiones siguen en `venta_exclusion`; un motivo invisible se lee «Sin motivo registrado».
- «Datos para SUNAT», como hoy: sin versión (043 R-8).
- 059b usa la 0114, o la 0115 si la 058b llega antes. Orden: migración, worker, backend con frontend. Con correcciones, un worker anterior no genera (otra huella) y ya no se vuelve atrás.

## Fuera de alcance
Conversión y tolerancia USD (072, corte 2); fecha, TC y cliente; lote y totales al pie; exportación, IVAP y descuentos (060); qué errores bloquean (061); periodos presentados (066); avisar al excluir solo la nota, o al quitar una factura a mano.

## Criterios de aceptación
202610: F001-10, 1000.00 + 180.00; F001-11, 200.00 + 36.00; F001-12, 500.00 + 90.00; B001-20, exonerada 300.00. Otros 11 meses, 0.00.

**059a**
- [ ] CA-1: resumen 1700.00, 306.00 y 2306.00; excluir F001-11 → 1500.00, 270.00 y 2070.00; impacto −36.00; archivo de 3 líneas; prorrata de 85.00 % a 83.33 %; restaurar lo revierte.
- [ ] CA-2: R-3 y R-4 con F001-11 excluida y vigente en SOL.
- [ ] CA-3: motivo vacío, invisible o de 201 → 400 y nada escrito; una manual, 409.
- [ ] CA-4: Excel con filtro → todo el periodo; el cliente `=1+1`, como texto; una USD de 118.00, igual y «sin comprobar».
- [ ] CA-5: ajena, 404; sin permiso, 403; generado o enviado, 409; dos a la vez, una vigente.
- [ ] CA-14: con la nota FC01-1 (−200.00 − 36.00) de F001-11: resumen 1500.00, 270.00 y 2070.00. Excluir F001-11 → 1300.00, 234.00 y 1834.00; previo generable, con el aviso. Excluir FC01-1 → 1500.00, 270.00 y 2070.00, sin aviso. Restaurarla → vuelve.

**059b**
- [ ] CA-6: F001-12 a 550.00 + 99.00 → total 649.00; resumen 1750.00, 315.00 y 2365.00; 1 modificada; impacto +9.00; prorrata 85.37 %.
- [ ] CA-7: con base 550.00, IGV 99.01 cuadra y 99.02 bloquea; 57.75 cuadra el 2026-10-15 y no el 2027-01-05.
- [ ] CA-8: F001-10 en 0.00 → su línea sigue en el archivo; volver al original → 1180.00 y 3 versiones.
- [ ] CA-9: tras corregir, descargar de nuevo da 0 nuevas y 0 distintas; la fila `venta` no cambia.
- [ ] CA-10: dos correcciones desde la misma versión → una entra, otra 409; USD o excluida, 409.
- [ ] CA-11: enviado → reabrir, corregir y generar: archivo 2; el 1 conserva su SHA-256.
- [ ] CA-12: boleta sin cliente, de 590.00 a 708.00 → pide el cliente (043).
- [ ] CA-13: 5.000 filas en < 2 s; recálculo < 100 ms.
- [ ] Casos reales: boleta 291; redondeo USD (no se corrige).

## Dependencias
Las citadas. Va antes de la 060; no espera a la 072.

## Preguntas abiertas [recomendación]
**Usuario**
- **P-1 · Excluir sin error:** 012b P-8 y D12 solo lo permiten con error. (a) Cualquiera del SIRE; (b) igual que hoy. **Aprobada (a)** (usuario, 2026-12-26), avisado de que también deja fuera ventas válidas: se pide motivo, se avisa y se audita.
- **P-2 · Corregir montos:** 012b P-6 lo manda al sistema de facturación, con otra descarga. (a) Cualquiera, marcada «corregida»; (b) solo con error; (c) no. [(a): RS 112-2021, art. 8.2.1 c, reemplazar la propuesta «para modificarla».] **Aprobada (a)**: cualquier venta en soles (usuario, 2026-12-27).
- **P-3 · Cortes:** (a) 059a y después 059b; (b) todo junto. **Aprobada (a)** (usuario, 2026-12-26).
- **P-4 · Tarjeta de SOL:** 035 P-1 solo lista lo que falta. (a) Añadir «Emitidas y excluidas por ti: 1»; (b) no. **Aprobada (a)** (usuario, 2026-12-26).
- **P-6 · Nota de una venta excluida:** avisar en el diálogo y en el previo, sin bloquear. **Aprobada** (usuario, 2026-12-26).

**Contador**
- **P-5 · Anuladas o de baja:** (a) avisar y ofrecer «Poner en 0.00»; (b) impedir excluirlas; (c) excluirlas. [(a): deben «ser anotados con importe cero (0.00)» (RS 112-2021, Anexo 3, nota 3), pero la app no siempre sabe si lo están. La 059a lleva solo el aviso; el botón, la 059b.] **Aprobada (a)** (usuario, 2026-12-27).
