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
| modificar | alta y edición de compras y alta de ventas (backend y frontend) | DTO zod en `packages/shared`, formularios con los campos nuevos |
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
interface FormatoTxt { …; codigoLibro?: "080400" | "140400"; palotFinal: boolean; negativo: "pegado" | "con-espacio"; car: "vacio" | "propuesta"; permiteVacio: boolean }
```
- `ResultadoGenerarTxt` no cambia; `lineas = 0` es válido solo con `permiteVacio`.
- Códigos nuevos en `CodigoError`: `FALTA_VENCIMIENTO`, `FALTA_DOC_MODIFICADO`, `DAM_ANIO`, `FALTA_NOMBRE_CLIENTE`. Sin `MONTO_FUERA_DE_RANGO`: `Money` ya limita a 12 enteros y un monto de 13 no cumple el patrón del campo (decisión del orquestador tras T2). Los textos con `|`, `/` o `\` usan el `CARACTER_NO_PERMITIDO` que ya existe.

**Posiciones**: las de las tablas §4.1 y §4.2 de la investigación, sin reordenar. Cada formato exporta `POSICIONES` (número del anexo → nombre de campo) y una prueba fija que el campo n esté en la columna n.

## Contratos de T8 (R-8)
- `POST /clientes/:cid/periodos/:p/ventas/:ventaId/datos-sunat` con `{ datosOficiales }` (mismo esquema que el alta de ventas, pero mezcla por dato: `null` borra, `{}` → 400). Mismo permiso y alcance que el alta manual de ventas. Responde `VentaDto`. Auditoría con los nombres de los datos cambiados, nunca sus valores. 409 si el periodo de ventas no está en un estado editable (los mismos estados que el alta).
- Persistidores de compras y ventas: en filas «iguales», `UPDATE` solo de columnas nuevas en `NULL` (en compras, sobre la versión vigente sin crear versión nueva).

## Decisiones
- **D-1 · Registro**: `REGISTRO_FORMATOS` pasa a tener solo los oficiales, con `vigenteDesde = "202301"`. Los provisionales se mueven a `REGISTRO_PROVISIONAL`, exportado para pruebas.
  - Las versiones viejas de `archivo_generado` no se regeneran: guardan sus bytes, su `formato_id` y su `provisional`.
  - Un periodo anterior a `202301` → `FormatoNoVigenteError`, como hoy.
- **D-2 · Candidato**: mientras R-1 no se cumpla, los oficiales llevan `oficial: false` y una versión `anexo11-rs040-2022-candidato`. En desarrollo y E2E se genera con ellos (`permitirProvisional`, D2 de 012b); en producción, no.
  - La tarea de cierre (T11) cambia a `oficial: true` y quita `-candidato`.
- **D-3 · Montos**: se escriben desde `Money.toFixed(2)`. El negativo se compone según `negativo`. El tope de 12 enteros se valida en la prevalidación, no al serializar.
- **D-4 · NC de periodo anterior (R-5)**: la decide el dominio con `modificado.fecha < periodo`. Si falta `modificado`, R-4 ya lo rechazó.
- **D-5 · CAR (R-6)**: con `car: "vacio"` (inicial) el campo 4 va vacío. Con `car: "propuesta"`:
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

## Apéndice T1 · Posiciones

Fuentes leídas el 2026-12-05: PDF de la RS 112-2021 (Anexo 1 Tabla 5 y 7, Anexo 3) y de la RS 040-2022 (Anexo 1 Tablas 7, 12 y 13, Anexo 11), y el control de cambios del aplicativo SIRE. Notación: **[V]** verificado en el anexo, **[I]** inferido, **[B]** por confirmar en T10. Nombres de código: los de `valores.ts` cuando el dato es el mismo.

**Patrones** (sin banderas; en el literal TS se escapa `/`):
- `PER` `^[0-9]{4}(0[1-9]|1[0-2])$` · `FEC` `^(0[1-9]|[12][0-9]|3[01])/(0[1-9]|1[0-2])/[0-9]{4}$` · `RUC` `^[0-9]{11}$` (+ módulo 11 por el tipo `ruc`)
- `TCP` `^[0-9]{2}$` · `SER` `^[0-9A-Za-z]{1,20}$` · `NUM` `^[0-9A-Za-z-]{1,20}$` · `TDOC` `^[01467A-F]$` · `NDOC` `^[0-9A-Za-z]{1,15}$` (Tabla 12: «A = solo letras y números»)
- `MON` según R-2: pegado `^-?[0-9]{1,12}\.[0-9]{2}$`, con espacio `^(- )?[0-9]{1,12}\.[0-9]{2}$`. Nunca `-0.00`. Largo 17 (signo, espacio, 12 enteros, punto, 2 decimales).
- `TC` `^[0-9]\.[0-9]{3}$` («1 entero y 3 decimales») · `MONEDA` `^(PEN|USD)$` · `ANIO` `^[0-9]{4}$` · `ADU` `^[0-9]{3}$` · `CAR` `^[0-9A-Z]{27}$`
- Tipo `texto`: sin `|`, `/` ni `\` (`CARACTER_NO_PERMITIDO`) [V].
- Fechas de entrada `AAAA-MM-DD` → `DD/MM/AAAA` (`fechaTxt`). Montos: `Money.toFixed(2)` (D-3). Sin dato → `0.00` (RCE nota 3, RVIE anulados) [V].

### A.1 RCE · Anexo 11 (37 campos, 36 `|`) [V]

| # | Nombre | Largo | Tipo | Patrón | Obligatorio | Fuente |
|---|---|---|---|---|---|---|
| 1 | `rucDeclarante` | 11 | ruc | RUC | sí | cabecera `rucDeclarante` |
| 2 | `razonSocialDeclarante` | 1500 | texto | — | sí | cabecera `razonSocialDeclarante` (`cliente.razon_social`) |
| 3 | `periodo` | 6 | codigo | PER | sí | cabecera `periodo` |
| 4 | `car` | 27 | codigo | CAR si no vacío | **[B] C-1** | El anexo dice «Consignar vacío. Se completará automáticamente» [V]. R-6 dice `compra_version.car` o, si falta, `armarCar()` (A.3). Ver C-1 |
| 5 | `fechaEmision` | 10 | fecha | FEC | sí; AAAAMM ≤ periodo | `compra.fecha` |
| 6 | `fechaVencimiento` | 10 | fecha | FEC | condicional: tipo ∈ {14, 46, 50, 51, 52, 53, 54} (C-2). En 14: ≤ mes siguiente del periodo; en el resto: ≤ periodo | `compra_version.fecha_vencimiento`; si no aplica, `""` |
| 7 | `tipoComprobante` | 2 | codigo | TCP | sí; nunca 91, 97, 98 | `compra.tipo_doc` |
| 8 | `serie` | 20 | codigo | SER | sí [B]: «obligatorio u opcional según Tabla 11». En DAM/DSI (50–54) va el código de aduana (Tabla 4) | `compra.serie` |
| 9 | `damAnio` | 4 | codigo | ANIO | condicional: tipo ∈ {50, 51, 52, 53, 54}; > 1981 y ≤ año del periodo (`DAM_ANIO`) | `compra_version.dam_anio`; si no aplica, `""` |
| 10 | `numero` | 20 | codigo | NUM [B] | sí, salvo tipo 00 | `compra.numero` |
| 11 | `numeroFinal` | 20 | codigo | — | no (F-4) | `""` |
| 12 | `tipoDocProveedor` | 1 | codigo | TDOC | sí, salvo tipo 00 o rango | `compra.doc_tipo` |
| 13 | `numeroDocProveedor` | 15 | codigo | NDOC | ídem 12 | `compra.doc_numero` |
| 14 | `razonSocial` | 1500 | texto | — | ídem 12 | `compra.razon_social` |
| 15 | `biDg` | 17 | monto | MON | sí | `compra_version.bi_dg` |
| 16 | `igvDg` | 17 | monto | MON | sí | `compra_version.igv_dg` |
| 17 | `biDgng` | 17 | monto | MON | sí | `compra_version.bi_dgng` |
| 18 | `igvDgng` | 17 | monto | MON | sí | `compra_version.igv_dgng` |
| 19 | `biDng` | 17 | monto | MON | sí | `compra_version.bi_dng` |
| 20 | `igvDng` | 17 | monto | MON | sí | `compra_version.igv_dng` |
| 21 | `noGravado` | 17 | monto | MON | sí (`0.00`) | `compra_version.no_gravado` |
| 22 | `isc` | 17 | monto | MON | sí (`0.00`) | `compra_version.isc` |
| 23 | `icbper` | 17 | monto | MON | sí (`0.00`) | `compra_version.icbper` |
| 24 | `otrosTributos` | 17 | monto | MON | sí (`0.00`) | `compra_version.otros_tributos` |
| 25 | `total` | 17 | monto | MON | sí | `compra_version.total` |
| 26 | `moneda` | 3 | codigo | MONEDA | sí | `compra.moneda` (`M=1` fijo en el nombre) |
| 27 | `tipoCambio` | 5 | tc | TC | condicional: moneda ≠ PEN | `compra.tipo_cambio`; en PEN `""` [B] |
| 28 | `modFecha` | 10 | fecha | FEC | condicional: tipo ∈ {07, 08, 87, 88}; ≤ periodo | `compra_version.mod_fecha` |
| 29 | `modTipo` | 2 | codigo | TCP | ídem 28 | `compra_version.mod_tipo` |
| 30 | `modSerie` | 20 | codigo | SER | ídem 28 | `compra_version.mod_serie` |
| 31 | `modDam` | 3 | codigo | ADU | condicional: `modTipo` ∈ {50, 52} | `compra_version.mod_dam`; si no aplica, `""` |
| 32 | `modNumero` | 20 | codigo | NUM | ídem 28 | `compra_version.mod_numero` |
| 33 | `clasificacion` | 1 | codigo | — | no (F-3) | `""` |
| 34 | `idProyecto` | 50 | codigo | — | no (F-3) | `""` |
| 35 | `porcentajeParticipacion` | 5 | codigo | — | no (F-3) | `""` |
| 36 | `imb` | 17 | monto | MON | sí [B]: nota 3 «sin dato, 0.00» | `0.00` fijo [I] |
| 37 | `carOriginal` | 27 | codigo | — | no: «Vacío, solo ajustes posteriores» [V] | `""` (R-6) |

Sin NC/ND, los campos 28–32 van `""`. Negativos solo en 07 y 87 (y 25, fuera de alcance), con el signo que ya trae el monto.

### A.2 RVIE · Anexo 3 (33 campos, 32 `|`) [V]

| # | Nombre | Largo | Tipo | Patrón | Obligatorio | Fuente |
|---|---|---|---|---|---|---|
| 1 | `rucDeclarante` | 11 | ruc | RUC | sí | cabecera `rucDeclarante` |
| 2 | `razonSocialDeclarante` | 1500 | texto | — | sí | cabecera `razonSocialDeclarante` (`cliente.razon_social`) |
| 3 | `periodo` | 6 | codigo | PER | sí | cabecera `periodo` (tipo 14: periodo de vencimiento o de pago, que es el de la fila) |
| 4 | `car` | 27 | codigo | — | no: «Consignar vacío» [V] | `""` |
| 5 | `fechaEmision` | 10 | fecha | FEC | sí; ≤ periodo | `venta.fecha` |
| 6 | `fechaVencimiento` | 10 | fecha | FEC | condicional: tipo 14; ≤ mes siguiente del periodo | `venta.fecha_vencimiento`; si no aplica, `""` |
| 7 | `tipoComprobante` | 2 | codigo | TCP | sí | `venta.tipo` |
| 8 | `serie` | 20 | codigo | SER [B] | sí | `venta.serie` |
| 9 | `numero` | 20 | codigo | NUM [B] | sí | `venta.numero` |
| 10 | `numeroFinal` | 20 | codigo | — | no (F-4) | `""` |
| 11 | `tipoDocContraparte` | 1 | codigo | TDOC | condicional (C-3): sí, salvo tipo ∈ {00, 05, 06, 07, 08, 11, 12, 13, 14, 15, 16, 18, 19, 23, 28, 30, 34, 35, 36, 37, 55, 56, 64, 87, 88}, exportación (campo 14 > 0), o 03/12 con total < 700.00. Opcional nunca acepta `0` | `venta.tipo_doc_contraparte`; consumidor final → `""` |
| 12 | `docContraparte` | 15 | codigo | NDOC | ídem 11 | `venta.doc_contraparte`; `-` → `""` |
| 13 | `nombreContraparte` | 1500 | texto | — | ídem 11 [B] (umbral de 700 en USD) | `venta.nombre_contraparte` (nuevo); si no hay, `""` |
| 14 | `valorExportacion` | 17 | monto | MON | sí | `0.00` fijo (alcance) |
| 15 | `baseGravada` | 17 | monto | MON | sí | R-5: `venta.base_gravada`; en NC de periodo anterior, `0.00` |
| 16 | `descuentoBase` | 17 | monto | MON | sí | R-5: `0.00`; en NC de periodo anterior, `venta.base_gravada` (negativa) |
| 17 | `igv` | 17 | monto | MON | sí | R-5: `venta.igv`; en NC de periodo anterior, `0.00` |
| 18 | `descuentoIgv` | 17 | monto | MON | sí | R-5: `0.00`; en NC de periodo anterior, `venta.igv` (negativo) |
| 19 | `exonerada` | 17 | monto | MON | sí | `venta.exonerada` |
| 20 | `inafecta` | 17 | monto | MON | sí | `venta.inafecta` |
| 21 | `isc` | 17 | monto | MON | sí | `venta.isc` |
| 22 | `biIvap` | 17 | monto | MON | sí | `0.00` fijo (alcance) |
| 23 | `ivap` | 17 | monto | MON | sí | `0.00` fijo (alcance) |
| 24 | `icbper` | 17 | monto | MON | sí | `venta.icbper` |
| 25 | `otros` | 17 | monto | MON | sí | `venta.otros` |
| 26 | `total` | 17 | monto | MON | sí | `venta.total` |
| 27 | `moneda` | 3 | codigo | MONEDA | sí | `venta.moneda` |
| 28 | `tipoCambio` | 5 | tc | TC | condicional: moneda ≠ PEN | `venta.tipo_cambio`; en PEN `""` [B]: la regla dice «#.##» y el largo «1 entero y 3 decimales» |
| 29 | `modFecha` | 10 | fecha | FEC | condicional: tipo ∈ {07, 08, 87, 88}; ≤ periodo | `venta.mod_fecha` |
| 30 | `modTipo` | 2 | codigo | TCP | ídem 29 | `venta.mod_tipo` |
| 31 | `modSerie` | 20 | codigo | SER | ídem 29 | `venta.mod_serie` |
| 32 | `modNumero` | 20 | codigo | NUM | ídem 29 | `venta.mod_numero` |
| 33 | `idProyecto` | 50 | codigo | — | no (F-3) | `""` |

**R-5 exacta** [V]: «NC de periodo anterior» = tipo ∈ {07, 87} y AAAAMM de `modFecha` < `periodo`. Una ND (08, 88) nunca usa 16 ni 18. Los campos 19–26 de una NC van negativos en ambos casos.

### A.3 CAR (Tabla 7 del Anexo 1, RS 040-2022) [V]

`CAR = E(11) + T(2) + S(4) + N(10)`, 27 caracteres:
- **E**: documento del emisor. RUC: sus 11 dígitos. Si tiene menos de 11, ceros a la izquierda. Si tiene más, los 11 de la derecha. En tipos 46 y 50–54, E = RUC del importador, usuario o retenedor, o sea `cabecera.rucDeclarante`.
- **T**: tipo de comprobante, 2 dígitos.
- **S**: serie con ceros a la izquierda hasta 4. Si tiene más de 4, los 4 de la derecha. Vacía: `0000`. En DAM, la serie es el código de aduana.
- **N**: número con ceros a la izquierda hasta 10. Si tiene más de 10, los 10 de la derecha. Vacío: ceros.
- Consolidado: datos del primer comprobante del rango (no aplica, F-4). Las letras se conservan [B]: el `CHECK` de 0100 exige mayúsculas.

Ejemplos sintéticos (RUC de `fixtures/rucs-prueba.json`):
- Factura 01 `F001-123` del proveedor `20700000045` (dígito verificador 5 válido): `20700000045`+`01`+`F001`+`0000000123` = `2070000004501F0010000000123`.
- DAM 50, aduana `118`, número `123456`, declarante `20700000002`: `20700000002`+`50`+`0118`+`0000123456` = `207000000025001180000123456`.
- Número `123456789012` (12 caracteres): N = `3456789012`.

### A.4 Encabezados del export de la propuesta (041/044)

Los fixtures `fixtures/sire/http/{compras,ventas}-propuesta-202610.txt` copian el encabezado real. La prueba de contrato del usuario (041 CA-15, 2026-11-28) confirmó que coincide. Por eso los nombres son [V]. Los **valores** de estas columnas en los fixtures son inventados (`CARPRUEBA…`), así que su formato es [I]: fechas `DD/MM/AAAA` como «Fecha de emisión», año de 4 dígitos.

| Dato | Compras (col.) | Ventas (col.) |
|---|---|---|
| CAR | `CAR SUNAT` (4) | `CAR SUNAT` (4); no se guarda (solo compras) |
| Vencimiento o pago | `Fecha Vcto/Pago` (6) | `Fecha Vcto/Pago` (6) |
| Año DAM | `Año` (9) | — |
| Fecha del modificado | `Fecha Emisión Doc Modificado` (28) | `Fecha Emisión Doc Modificado` (29) |
| Tipo del modificado | `Tipo CP Modificado` (29) | `Tipo CP Modificado` (30) |
| Serie del modificado | `Serie CP Modificado` (30) | `Serie CP Modificado` (31) |
| Código DAM del modificado | `COD. DAM O DSI` (31) | — |
| Número del modificado | `Nro CP Modificado` (32) | `Nro CP Modificado` (32) |
| Nombre del cliente | — | `Apellidos Nombres/ Razón Social` (13). No confundir con `Razon Social` (2), que es el declarante |

Todas son opcionales (D-6) y se buscan con `normalizarEncabezado`. En compras, `Apellidos Nombres/ Razón  Social` lleva doble espacio en el export y ya se lee normalizado.

### A.5 Contradicciones con la spec o el plan
- **C-1 · CAR del RCE (R-6, D-5)**: el Anexo 11 dice que el campo 4 va vacío y SUNAT lo completa. R-6 y D-5 lo llenan con el CAR de la propuesta o con `car.ts`. Recomendación: decide el usuario. Propongo un parámetro `car: "vacio" | "propuesta"` junto a los de R-2, con `vacio` como valor inicial (lo que dice la norma), y que T9 genere las dos variantes para el PVSIRE. La columna `car` y `car.ts` siguen sirviendo para 032 (ajustes, campo 37).
- **C-2 · R-4 vencimiento**: en el RCE la fecha del campo 6 también es obligatoria en los tipos 46 y 50–54 (fecha de pago), no solo en el 14. Hay que ampliar `FALTA_VENCIMIENTO`.
- **C-3 · R-4 cliente**: en el RVIE, los campos 11–13 son obligatorios también en boletas 03/12 de 700.00 o más, no solo en facturas. Las NC/ND quedan exceptuadas. Riesgo para CA-12: una boleta ≥ 700 de consumidor final fallaría en la prevalidación.
- **C-4 · R-4 NC/ND**: los tipos 97 y 98 no existen en el reemplazo del RCE, que los rechaza en el campo 7. La lista de NC/ND del formato oficial es {07, 08, 87, 88}.

### A.6 Puntos [B] para el PVSIRE (T10)
1. C-1 (resuelta 2026-12-05: parámetro `car`, inicial `vacio`, T9 prueba las dos variantes): campo 4 del RCE, vacío o con CAR.
2. R-2: codificación, fin de línea, palote final y negativo (`-12.34` o `- 12.34`).
3. Tipo de cambio en PEN: vacío o `1.000` (el export de la propuesta trae `1.000`). Formato `#.###` en el RVIE.
4. RCE 36 (IMB): `0.00` o vacío.
5. Patrones de serie y número (RCE 8 y 10, RVIE 8 y 9) frente a las reglas por tipo de las Tablas 11 y 3. Serie vacía en tipo 14.
6. RVIE 11–13: umbral de 700.00 en una boleta en USD.
7. RCE 6 en DAM: «menor» o «menor o igual» al periodo (la validación 416 del control de cambios dice «menor»).
8. Extensión `.TXT` en mayúsculas dentro del ZIP.
9. Formato real de los valores de las columnas nuevas del export (A.4). Se confirma con una propuesta real, en la prueba de contrato de 041, no en el PVSIRE.
