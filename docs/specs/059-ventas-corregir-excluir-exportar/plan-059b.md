# Plan 059b · Corregir ventas y «Poner en 0.00»

Verificado contra `69a3bfa8`. Cubre CA-6 a CA-13. Migración **0115**.

## Idea
`venta` no cambia: es la versión 1. Corregir, poner en 0.00 y volver al original insertan una versión con los 8 montos. Sin versiones, todo sale como hoy, huella incluida. Vigente = mayor `n`. «Corregida» = algún monto vigente difiere del original, no «tiene versiones». Una versión intermedia nunca sirve de referencia: solo la vigente y la 1.

## BD · `0115_venta_version`
- `venta_version`: `tenant_id`, `cliente_id`, `periodo`, `venta_id`, `n`, 8 montos `numeric(14,2)`, `accion` (`corregir`, `cero`, `original`), `usuario_id`, `creada_en`. Única `(tenant_id, venta_id, n)`; FK sin cascada.
- CHECK: `n >= 2`; `cero`, todo en 0.00; salvo `original`, total = suma de los 7.
- Trigger al insertar: venta del mismo cliente y periodo, sin exclusión vigente; `n` = última + 1; `corregir`, solo en PEN; `original`, montos idénticos a `venta`.
- RLS forzada. Backend: SELECT, INSERT y DELETE; worker: SELECT. Sin UPDATE ni TRUNCATE. DELETE solo de una venta manual o del purgador.
- `interno.cliente_purgar`: copia de la 0106 que borra `venta_version` antes que `venta`; permisos del purgador.
- Auditoría `venta.corregida` con `{ periodo, accion }`, sin montos. El CHECK de acciones se amplía `NOT VALID`.

## `packages/db/src`
- **Un solo fragmento** en `ventas/lectura.ts`: `left join lateral` a la última versión y `coalesce` por monto. `VentaFila` gana `version` y `corregida`, obligatorios.
- Toda lectura con ese lateral va en `porIndice` (`compras/por-indice.ts`), incluida la prorrata. Cubre también el lateral de exclusiones.
- Nuevo `ventas/versiones.ts`: `corregirVenta`, `ponerVentaEnCero`, `volverVentaAlOriginal` y `leerVersionesVenta`. Volver al original es `insert … select` desde `venta`: exacto, aunque su total no cuadre.
- `quitarVentaManual` borra antes las versiones.

| Lectura | Montos |
|---|---|
| Grilla, filtro por monto, conteo, lupa, resumen, Excel | Vigentes |
| Previo, archivo y huella (`vigente`); prorrata e IGV estimado | Vigentes |
| `original` del reemplazo; `leerExistentes` (descargar e importar de nuevo) | Los de `venta` |
| Correlatividad, cruce con SOL, notas, excluidas | No los usan: en 0.00 sigue presente |

## Dominio
- `corregirVenta(venta, montos)`: 7 componentes en PEN; total = suma. Rechaza USD, desborde y sin cambios. Reenviar los mismos 7 cuando el total del SIRE no cuadraba **sí** es un cambio.
- `resumirCopiasVentas`: `modificadas` = ventas del SIRE no excluidas cuyos montos difieren del original; una manual sigue siendo «agregada». Hoy es 0 fijo: con una corrección, la 032 ofrecería «Aceptar propuesta» y SUNAT recibiría los montos originales.
- `igvVentaCuadra`: la regla de `prevalidar` (`tasasIgvDe`, ±0.01), exportada.

## HTTP (`…/ventas/:ventaId`)
| Ruta | Cuerpo → respuesta | Permiso |
|---|---|---|
| `POST /corregir` | `{ versionBase, montos }` → `VentaDto` | `sire.clasificar` |
| `POST /corregir/vista` | `{ montos }`; no escribe → `{ antes, despues, bloqueos, avisos }` | `sire.clasificar` |
| `POST /cero` · `POST /original` | `{ versionBase }` → `VentaDto` | `sire.clasificar` |
| `GET /versiones` | `{ version, versiones: [{ n, accion, montos, autor, en }] }` | `clientes.ver` |

- `bloqueos`: los de `erroresDeFilaVenta`, como el previo (IGV; cliente desde 700.00). `avisos`: `nota_en_positivo`.
- `VentaDto` gana `version`, `corregida` e `igvNoCuadra?: true` (solo en corregidas).
- Orden: 400 → cliente (404, 409) → periodo (403, 409) → venta (404) → 409 `venta_excluida`, `venta_en_dolares`, `version_obsoleta` → 400 sin cambios.
- `sin_cambios` (400) también cuando `/cero` parte de todo en 0.00 o `/original` de una venta que no está corregida. La vista aplica los mismos rechazos que `/corregir`, periodo incluido, salvo `version_obsoleta`. Desborde: 400 `solicitud_invalida`. 404: `no_encontrado`.
- USD: solo `/corregir` y su vista dan 409 (R-11; ver P-7).

**Bloqueo y lectura.** `exigirEscrituraVentas` (advisory del libro, `venta_periodo FOR SHARE`) → leer la vigente → comparar `versionBase` → insertar. Nada leído antes del bloqueo decide. La única es la última barrera: `23505` → `version_obsoleta`. La vista no bloquea.

## Worker y Excel
El worker se despliega por `db` y dominio; su código solo cambió por H-059b-1 y H-059b-5 (C10). Excel: «Versión» (entero, como compras) entre «Origen» y «Motivo de exclusión».

## Pantalla
- Menú «Más» por fila (`ui/dropdown-menu`): «Corregir montos» (PEN), «Poner en 0.00», «Volver al original» (si está corregida) e «Historial» (también en solo lectura). Los botones actuales no se mueven; la fila sigue en 36 px. En una excluida, solo «Historial».
- Insignias «Corregida» e «IGV no cuadra».
- `corregir-venta.tsx`: 7 campos, total y cuadre desde la vista (con espera, descartando la vieja). Guardar exige una vista al día; un bloqueo se muestra y no lo impide.
- `version-venta.tsx`: 0.00 y volver leen `/versiones` al abrir y muestran antes → después; sirven también desde el previo.
- El diálogo de excluir ofrece «Poner en 0.00» junto al aviso de anuladas (P-5).
- Todo termina en `recargarTrasCambio()`, también con 403, 404 y 409.
- Lupa: en una corregida, la columna «SIRE» se titula «Corregida».

| Dónde | Texto |
|---|---|
| Poner en 0.00 | «La venta sigue en el archivo, con todos sus montos en 0.00. Úsalo si está anulada o de baja. Puedes volver al original.» |
| `venta_excluida` | «Restaura la venta antes de cambiar sus montos.» |
| `venta_en_dolares` | «Las ventas en dólares todavía no se corrigen.» |
| `version_obsoleta` | «Otra persona cambió esta venta. Revisa los montos y vuelve a intentarlo.» |
| Nota del previo | «Corrige los montos en la grilla (menú «Más»; solo ventas en soles) o excluye la venta con un motivo.» |

## Despliegue
Migración, worker, backend con frontend. Migrar con la versión anterior en marcha es seguro. Un worker anterior no genera con correcciones: otra huella, `resumen_cambiado`. **Vuelta atrás:** solo es segura si `venta_version` está **vacía** (contarla como superusuario: con RLS forzada, otro rol ve 0). «Ninguna venta corregida» no basta: con versiones ya devueltas al original, la versión anterior no puede quitar esa venta manual (FK) y su Auditoría no abre la página con `venta.corregida`. Con correcciones, la versión anterior generaría con los montos originales **sin avisar**.

## Riesgos
- **Lentitud:** medir con estadísticas viejas y tras borrar (como `compras-indice-058r`). Listado de 5.000 sin versiones, hasta 1,3 × lo de antes; con 5.000 corregidas, < 2 s; vista < 100 ms; prorrata de 12 meses, dentro de su tope.
- **Quitar una manual corregida** borra su historial; queda la auditoría.
- **NC en positivo:** guardar solo avisa, pero si modifica un periodo anterior el previo la bloquea desde la 043 (H-043-8). Se mantiene.
- **USD en 0.00:** conserva el aviso «sin comprobar» y, sin TC, su error.

## Preguntas
- **P-7 · USD en 0.00:** cerrada, se permite: ya lo dice la R-11 aprobada.
- **P-9 · Anuladas según SOL:** cerrada, sin botón en la tarjeta de SOL: P-5 aprobó el diálogo de excluir y R-9 el menú. Se puede añadir cuando el cruce con SOL real esté verificado.
- **P-8 · Notas de una venta puesta en 0.00:** cerrada (usuario, 2026-12-27): el diálogo de «Poner en 0.00» avisa de cada nota vigente que la modifica, sin bloquear, con el mismo cálculo que el aviso al excluir (`notasDeVentas`, P-6). No hay aviso nuevo en el previo.
  - Los datos ya llegan con la correlatividad (`notasPorVenta`, `ventas.service.ts`), hoy solo para ventas del SIRE: se amplía a las agregadas a mano, porque también se ponen en 0.00. El diálogo de excluir no cambia.
  - Una nota cuyos montos vigentes son todos 0.00 no avisa, ni aquí ni al excluir: ya no suma. El previo sigue la misma regla.
  - Texto en 0.00: «Esta venta tiene notas vigentes: <notas>. Seguirán sumando aunque la venta quede en 0.00. Revisa si también están de baja.»
- **P-10 · Factura o boleta en negativo:** cerrada (usuario, 2026-12-27): avisar sin bloquear, como la nota en positivo. `corregirVenta` devuelve el aviso `venta_en_negativo` si el comprobante no es nota de crédito (07 u 87) y queda con algún monto menor que 0. Texto: «Un comprobante que no es nota de crédito lleva montos positivos: en negativo resta ventas e IGV.» No cambia el previo.
