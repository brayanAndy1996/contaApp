# Plan 043 · Formatos oficiales de importación RCE/RVIE

## Archivos
| Acción | Ruta | Para qué |
|---|---|---|
| crear | `packages/domain/src/formatos/oficial-rce.ts`, `oficial-rve.ts` | Definición de los anexos 11 y 3 (posición, nombre, largo, tipo, patrón) |
| crear | `packages/domain/src/formatos/montos-oficial.ts` | Monto oficial (2 decimales, negativo R-2, tope de 12 enteros) desde `Money` |
| crear | `packages/domain/src/formatos/car.ts` | CAR de la propuesta o armado por la Tabla 7 (R-6) |
| modificar | `tipos.ts`, `nombres.ts`, `registro.ts`, `valores.ts`, `serializar.ts`, `index.ts` | Nombre oficial con O/I/M, registro oficial, valores de los campos nuevos, archivo vacío (R-3), palote final |
| modificar | `packages/domain/src/prevalidacion/*` | Datos nuevos en `FilaReemplazo`/`FilaReemplazoVenta` y condicionales R-4 |
| crear | `packages/db/migrations/0100_formato_oficial.sql` | Columnas nuevas (abajo) con `CHECK`; sin tocar RLS |
| modificar | `packages/db/src/schema/compras.ts`, `ventas.ts` | Columnas en Drizzle |
| modificar | `packages/sire-archivo/src/filas.ts`, `txt/mapeo-compras.ts`, `txt/mapeo-ventas.ts` | Leer las columnas nuevas de la propuesta por nombre (opcionales) |
| modificar | persistidores de compras y ventas del worker y `generar-archivo.ts` | Guardar los datos nuevos; pasar razón social, `I` y los datos nuevos al generador |
| modificar | edición de compras y alta de ventas (backend y frontend) | DTO zod en `packages/shared`, formularios con los campos nuevos |
| crear | `packages/domain/src/formatos/pvsire/generar-sintetico.ts` + script `pnpm --filter @contapp/domain pvsire:sintetico` | ZIP sintético por libro para CA-10; no corre en CI |

## Contratos

**Columnas (0100)**: todas `NULL` por defecto. Van en `compra_version` (editables con versión) y en `venta`.
- `car varchar(27)`: solo compras. `CHECK ^[0-9A-Z]{1,27}$`.
- `fecha_vencimiento date`.
- `dam_anio smallint`: solo compras. `CHECK > 1981`.
- `mod_fecha date`, `mod_tipo char(2)`, `mod_serie varchar(20)`, `mod_numero varchar(20)`, `mod_dam char(3)` (`mod_dam` solo en compras).
- `nombre_contraparte varchar(200)`: solo ventas. En compras ya existe `razon_social`.
- Montos: no se agrega ninguno.

**Dominio**:
```ts
interface DatosOficiales {            // opcional en FilaReemplazo y FilaReemplazoVenta
  car?: string; fechaVencimiento?: string; damAnio?: string;   // fechas AAAA-MM-DD, año como texto (sin number)
  modificado?: { fecha: string; tipo: string; serie: string; numero: string; dam?: string };
  nombreContraparte?: string;          // solo ventas
}
interface CabeceraTxt { rucDeclarante; periodo; libro; razonSocialDeclarante?: string } // obligatoria con formato oficial
interface ComponentesNombre { ruc; periodo; conInformacion: boolean }  // O=1 y M=1 fijos en esta spec
interface FormatoTxt { …; codigoLibro?: "080400" | "140400"; palotFinal: boolean; negativo: "pegado" | "con-espacio"; permiteVacio: boolean }
```
- `ResultadoGenerarTxt` no cambia; `lineas = 0` es válido solo con `permiteVacio`.
- Códigos nuevos en `CodigoError`: `FALTA_VENCIMIENTO`, `FALTA_DOC_MODIFICADO`, `DAM_ANIO`, `FALTA_NOMBRE_CLIENTE`, `MONTO_FUERA_DE_RANGO`. Los textos con `|`, `/` o `\` usan el `CARACTER_NO_PERMITIDO` que ya existe.

**Posiciones**: las de las tablas §4.1 y §4.2 de la investigación, sin reordenar. Cada formato exporta `POSICIONES` (número del anexo → nombre de campo) y una prueba fija que el campo n esté en la columna n.

## Decisiones
- **D-1 · Registro**: `REGISTRO_FORMATOS` pasa a tener solo los oficiales, con `vigenteDesde = "202301"`. Los provisionales se mueven a `REGISTRO_PROVISIONAL`, exportado para pruebas.
  - Las versiones viejas de `archivo_generado` no se regeneran: guardan sus bytes, su `formato_id` y su `provisional`.
  - Un periodo anterior a `202301` → `FormatoNoVigenteError`, como hoy.
- **D-2 · Candidato**: mientras R-1 no se cumpla, los oficiales llevan `oficial: false` y una versión `anexo11-rs040-2022-candidato`. En desarrollo y E2E se genera con ellos (`permitirProvisional`, D2 de 012b); en producción, no.
  - La tarea de cierre (T11) cambia a `oficial: true` y quita `-candidato`.
- **D-3 · Montos**: se escriben desde `Money.toFixed(2)`. El negativo se compone según `negativo`. El tope de 12 enteros se valida en la prevalidación, no al serializar.
- **D-4 · NC de periodo anterior (R-5)**: la decide el dominio con `modificado.fecha < periodo`. Si falta `modificado`, R-4 ya lo rechazó.
- **D-5 · CAR (R-6)**:
  - La propuesta lo trae: se toma tal cual.
  - Fila agregada: lo arma `car.ts` desde RUC del proveedor + tipo + serie + número, con la regla de la Tabla 7, que el arquitecto transcribe en T1.
  - Si el PVSIRE la rechaza, T11 la corrige antes de pasar a oficial.
- **D-6 · Mapeo de la propuesta**:
  - Columnas nuevas buscadas por nombre y **opcionales**: un export sin ellas no rompe 041 ni 044.
  - Los nombres exactos de encabezado se fijan en T1 con el encabezado que el usuario confirme. Si no confirma, quedan los del manual y riesgo.
- **D-7 · Archivo vacío (R-3)**: el formato oficial tiene `permiteVacio: true`. `SIN_FILAS` pasa a aviso solo con él. 012b muestra «Sin operaciones: se enviará un archivo vacío».
- **D-8 · Separadores**: con R-2 en «sin palote final», una línea RCE tiene 37 campos y 36 `|`.

## Riesgos
- **Codificación, fin de línea, palote final o forma del negativo equivocados**: lo detecta el PVSIRE en T10. Mientras tanto D-2 impide usarlos en producción.
- **Versión más nueva de los anexos (F-2)**: riesgo aceptado. Si el PVSIRE rechaza un campo, se revisa el anexo vigente antes de corregir.
- **Regla del CAR de la Tabla 7 mal transcrita**: lo detecta el PVSIRE con una fila agregada en el sintético.
- **Filas viejas sin datos nuevos**: una NC o un tipo 14 de periodos ya descargados fallan en la prevalidación (R-4). El contador las completa o vuelve a descargar la propuesta. Se avisa en la pantalla de 012b.
- **Migración sobre tablas grandes**: solo agrega columnas `NULL` sin default, sin reescritura.
