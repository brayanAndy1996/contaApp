# Plan 060b · Exportaciones e IVAP en la prorrata

Manda `spec.md` (R-10 a R-12, CA-10 y CA-11). Nivel A. **Sin migración**: las columnas existen desde la 0116 y el coeficiente se calcula al leer. La 0118 sigue libre.

## Archivos
| Ruta | Cambio |
|---|---|
| `packages/domain/src/prorrata/{meses,coeficiente}.ts` | Origen SIRE, avisos y comparación |
| `packages/db/src/prorrata/ventas.ts` | Dos columnas más |
| `packages/shared/src/prorrata/vistas.ts`, `apps/backend/src/modules/prorrata/vistas.ts` | Contrato y mapeo |
| `apps/frontend/lib/prorrata.ts`, `components/prorrata/{tabla-meses,mes-manual}.tsx` | Textos |

## Contratos
```ts
// domain/prorrata
interface TotalesSirePen { …; exportacion: string; baseIvap: string } // obligatorios: no compila quien los olvide
type AvisoMes = "usd_sin_tipo_cambio" | "usd_por_confirmar" | "manual_reemplazado"
  | "sire_con_exportaciones" | "sire_con_ivap"; // el último, solo con P-9 (b)
type AvisoCoeficiente = "numerador_cero";
interface MesProrrata { …; sire: { gravadas; exportaciones; noGravadas: Money; avisos } | null } // P-9 (b)
// db: MontosVentasProrrata suma exportacion y baseIvap, en `pen` y en cada `usd`
// shared: MesVista.sire, igual, con cadenas
```
- **Mes SIRE:** gravadas = base + descuento; exportaciones = exportación; no gravadas = exonerada + inafecta + **base IVAP**. El impuesto IVAP no suma en ninguna columna ni en el IGV.
- **`sire`:** lo que daría `desdeSire`, solo con origen manual y ventas cargadas; si no, o si no cabe en NUMERIC(14,2), `null`. Nunca cambia el coeficiente.
- **`sire_con_exportaciones`:** mes manual y exportación del SIRE distinta de 0.00, o alguna fila USD sin tipo de cambio que la traiga. `sire_con_ivap`: lo mismo con la base IVAP.

## Cómo queda cada caso
| Caso | Qué pasa |
|---|---|
| Exportaciones escritas a mano y también en el SIRE | Cada mes tiene **un solo origen**: no se suman. Gana lo manual, con aviso. Nada se borra solo: el contador usa «Eliminar mes manual», con motivo, y queda en el historial |
| Notas de crédito y descuentos | Restan en su columna: exportación en exportaciones, IVAP en no gravadas, descuento en gravadas. Un mes negativo se muestra tal cual (026 R-4) |
| FOB | Informativo: no se lee |
| Gratuitas | No cuentan ni avisan (P-10) |
| USD | Del SIRE, en soles. Agregada por confirmar: se convierte y avisa, también si **solo** trae exportación o IVAP (hoy no avisaría) |
| Mes del SIRE cargado antes de la 060a | Su 0.00 es cierto: la lectura rechazaba esas columnas |
| Exportación agregada como «inafecta» | Sigue en no gravadas hasta que el contador la corrija |
| Mes declarado | No cambia, aunque el SIRE traiga IVAP (CA-11) |
| Prorrata usada o declarada | No cambia. Si ya no coincide, salta la alerta que existe (026 R-8) |

El coeficiente anterior no se guarda: la guía pide anotarlo antes de actualizar en los clientes con exportaciones o IVAP.

## Consulta (límite: 150 ms)
Se suman las dos columnas y la exclusión pasa de los `filter` al `where` (`x.venta_id is null`); «cargado» sale de un `exists` que cuenta también las excluidas. El `lateral` de la versión vigente no se toca (072, B13).

Medido el 2026-12-31 (PostgreSQL 16, 12 × 5.000 ventas, con y sin exclusiones y versiones):

| Variante | Frente a hoy |
|---|---|
| Solo añadir las columnas | +8 ms |
| **Añadirlas y mover la exclusión** | **+2 ms** (hoy, 116 a 133; con todo corregido, 182) |

No se sube el umbral. Si CA-11 falla en el CI, se vuelve al arquitecto (índice en `venta_version`).

## Pantalla
- Fuera los dos avisos de R-2b.
- Mes manual: el aviso de R-11 y, con P-9 (b), debajo: «El SIRE trae: gravadas …, exportaciones …, no gravadas …».
- Diálogo manual: «“Ventas no gravadas” incluye la base del IVAP».

## Ley 28211, art. 6
- Que el IVAP cuente se decide en **un solo sitio** (`desdeSire`). Si el artículo dijera otra cosa, se cambia ahí, sin reparar datos.
- No va en la pantalla: el usuario retiró el aviso de supuesto. Va en la guía 15 (regla y base legal), en la 21 (paso previo a publicar) y en `cierre.md`.
- La tarea U1 no bloquea desarrollo ni fusión: bloquea **publicar para clientes**. Fusionar no publica.

## Despliegue
Backend y frontend juntos (`actualizar.sh`) y recargar las pestañas: una abierta no entiende los avisos nuevos. Volver atrás no toca datos.

## Preguntas abiertas
- **P-9 · Mes manual cuyo SIRE trae datos.** (a) Solo el aviso aprobado: el contador compara yendo a Ventas, y si falta el IVAP no se entera. (b) Además, las tres cifras del SIRE al lado, y avisar también con IVAP. **Recomendada: (b).** Con (a) se quitan `sire`, `sire_con_ivap` y la línea de la pantalla.
- **P-10 · Gratuitas.** El Reglamento del IGV (art. 6, num. 6.2) cuenta como no gravados los **servicios** gratuitos, y la columna del SIRE no los separa de los bienes. (a) Dejarlo para la 063, dicho en la guía: mientras, el coeficiente de esos clientes puede salir alto sin señal. (b) Avisar ya en el mes que las traiga: una columna más en la consulta. **Recomendada: (a).** No bloquea.

## Riesgos
- **Ventana mixta:** el PDT no separa el IVAP y un mes declarado puede no contarlo mientras los del SIRE sí. Hoy el PDT es simulado: se revisa al conectar el real. La guía lo dice.
- **Mes manual con solo las exportaciones**, por el aviso anterior: pierde las demás ventas. P-9 (b) lo deja a la vista.
