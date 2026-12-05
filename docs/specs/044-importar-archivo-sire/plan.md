# Plan 044 · Importar el archivo real del SIRE

Supone las recomendaciones (a) de P-2 a P-8 y P-1 = (b): paquete nuevo `packages/sire-archivo`. Si el usuario elige otra, el arquitecto ajusta este plan antes de T1.

## Archivos
| Acción | Ruta | Para qué |
|---|---|---|
| mover | `packages/sunat/src/http/txt/*` y `zip-seguro.ts` → `packages/sire-archivo/src/` (con sus `*.spec.ts`) | Lector puro del TXT y del ZIP (A1); la lógica no cambia |
| modificar | `packages/sunat/src/http/*` e `index.ts` | Importar desde `@contapp/sire-archivo` y reexportar; nada más |
| crear | `packages/sire-archivo/{package.json,tsconfig,src/index.ts}` (depende de `domain`); reglas de arquitectura en `eslint.config.mjs` y `03-arquitectura.md` (lo importan `sunat`, backend y worker; `domain` y el frontend no) | Exportar `mapearVentas`, `mapearCompras`, `leerTxt`, `extraerTxtDeZip` y `validarFilaCompraSire` |
| crear | `packages/sire-archivo/src/detectar.ts` | `detectarFormato(bytes)` → `sire-ventas` · `sire-compras` · `zip-sire` · `xlsx` · `texto`; `esSireEnOtraCodificacion` rechaza latin1 y UTF-16 |
| crear | `packages/sire-archivo/src/txt/contar-filas.ts` | `superaFilasTxt(bytes, tope)`: tope de filas y de celdas sobre los bytes, antes de `leerTxt` |
| crear | `packages/sire-archivo/src/importar.ts` | Lectura única de la importación (R-1, R-3): `leerArchivoCompras` (detectar → extraer → tope de filas y celdas → `leerTxt` → `mapearCompras` → `validarFilaCompraSire`) para el backend y el worker; `txtParaImportar` (ZIP con tope descomprimido de 16 MiB, otra codificación y tope de filas) también para ventas |
| modificar | `apps/backend/src/modules/ventas/importar-propuesta.service.ts` | Rama del formato real (A2), RUC y periodo esperados (A4); gate solo para el provisional (A5); usa `txtParaImportar` |
| crear | `apps/backend/src/modules/compras/importar-propuesta.{controller,service}.ts` | `POST …/compras/importar/vista-previa` y `…/importar/confirmar`; la vista previa y confirmar leen con `leerArchivoCompras`, la misma función del worker |
| modificar | `apps/backend/src/app.ts` | Ruta cruda de compras con el mismo límite que ventas (P-6) |
| crear | `packages/queue`: tipo `sire.propuesta.importar` | Trabajo con `{ clienteId, periodo, libro: "compras", objeto }` |
| crear | `apps/worker/src/trabajos/procesadores/importar-propuesta.ts` | Lee el objeto, lo lee con `leerArchivoCompras` y llama a `persistirPropuesta` (el mismo persistidor de la descarga, refactor de `descargar-propuesta.ts` sin cambiar su orden ni su resultado), con `fuente = "importacion"`; borra el objeto |
| modificar | `apps/worker/src/trabajos/ejecutor.ts`, `reconciliador` e `iniciar.ts` | Ganchos `alDescartar` (cancelado por el despachador), `alTerminarConError` (último intento) y `alInterrumpir` (reconciliador): `borrarImportacionDescartada` borra el objeto sin caducidad (P-8) |
| modificar | `packages/storage` | Área `importaciones/{tenant}/{cliente}/{uuid}` (`rutaImportacion`, `importacionDelCliente`); sin caducidad de 24 h: el almacenamiento no lista objetos (P-8) |
| modificar | purga de la 037 (`packages/storage/src/purga.ts`, `apps/worker/.../purgar-clientes.ts` y su inventario) | Incluir el área nueva: 4 prefijos por cliente (CA-8) |
| modificar | `apps/backend/src/modules/trabajos/trabajos.service.ts` | Al cancelar un `sire.propuesta.importar`, borra su archivo tras el commit |
| crear | `packages/db/migrations/0098_compras_importacion_auditoria.sql` y `0099_compras_importacion_auditoria_r1.sql` | Acción `compras.propuesta_importada` y función `compras_importacion_auditar` (SECURITY DEFINER, `search_path` fijo, EXECUTE solo `contapp_backend`; 0099: una sola fila por trabajo); `datos = {periodo, trabajoId}` |
| crear | `apps/frontend/app/(app)/clientes/[clienteId]/compras/importar/page.tsx` | Pantalla como la de ventas, con `.txt` y `.zip` |
| modificar | ventas `importar/page.tsx`, `lib/ventas.ts`, `lib/compras.ts` | `.zip` en `accept`, mensajes nuevos y enlace «Importar propuesta» en compras |
| modificar | `packages/shared` | Motivos de error nuevos y acción de auditoría `compras.propuesta_importada` (inventarios de acciones y de `escalada.adv.spec.ts` actualizados) |
| modificar | `docs/guia/07-ventas.md`, `08-compras.md` y `docs/curso/25-sire-real.md` | Documentación |

## Contratos
- `detectarFormato`: ZIP con `[Content_Types].xml` → `xlsx`. ZIP con un `.txt` → `zip-sire`. Texto cuyo encabezado normalizado trae `Ruc` y `Tipo CP/Doc.` → `sire-ventas`; con `RUC` y la columna de DG → `sire-compras`. Si no, `texto` (provisional).
- Ventas, formato real: `mapearVentas(leerTxt(bytes), { ruc, periodo })` → `FilaVentaSire[]` → el mismo `validarFilaVenta` y la misma vista previa. El error del lector se traduce a un código de `VentasError`:
  - `respuesta_ajena` → `archivo_ajeno`;
  - encabezado → `columnas_faltantes`;
  - fila → `filas_con_errores`, con la fila;
  - columna sin equivalente → `columna_sin_equivalente`.
- Compras:
  - `vista-previa` no escribe nada.
  - `confirmar` revalida, guarda el objeto, encola el trabajo y responde 202 con `trabajoId`.
  - Permiso `sire.descargar`, como la descarga.
  - Periodo `generado` → 409.
- El trabajo `sire.propuesta.importar` lee el objeto, lo procesa con `leerArchivoCompras` y lo persiste con `persistirPropuesta`. Si falla, no escribe nada. `resultado` lleva los mismos conteos que la descarga. Un error transitorio (la BD se cortó) se reintenta y deja el objeto para el reintento; un error definitivo lo borra. Al terminar en error, ser interrumpido o ser cancelado, lo borran los ganchos `alTerminarConError`, `alInterrumpir` y `alDescartar` (CA-8).
- Tope descomprimido de la importación: 16 MiB (`TOPE_IMPORTACION_DESCOMPRIMIDO`, decisión del usuario, R-1), solo para importar en ventas y compras. La descarga de 041 sigue con 64 MiB (`extraerTxtDeZip` recibe el tope como parámetro opcional). Un ZIP que lo pasa es `zip_invalido`, el mismo error que uno sobre los topes de siempre. Tope de filas: 20.000 (`TOPE_FILAS_IMPORTACION`, el mismo de la descarga).

## Decisiones
- El lector se mueve sin cambiar su lógica: sus pruebas se mueven con él y deben seguir en verde (CA-9).
- `detectarFormato` mira solo los primeros bytes y el encabezado; nunca adivina la codificación (UTF-8 estricto, como la 041).
- Compras pasa por la cola para no duplicar el persistidor de la 014 (reglas, historial, gastos, catálogo y XML).
- Una sola función de lectura de compras (`leerArchivoCompras`) para el backend y el worker (R-3): detecta también el TXT de dentro del ZIP, así que un archivo que la vista previa acepta no falla después en el trabajo por otra detección o por otro tope.
- La comparación de CA-1 y CA-2 se hace en pruebas de integración: el mismo fixture por la descarga (servidor falso de la 041) y por la importación, con resultado idéntico.

## Riesgos
- **Mover el lector rompe la 041.** CA-9 y las pruebas movidas lo detectan.
- **El portal SIRE cambia el formato del archivo descargado frente a la API.** Lo confirma un archivo real del usuario en T9; se anota cualquier diferencia de nombre de columna.
- **El archivo temporal queda huérfano.** Se borra al terminar, fallar, interrumpirse o cancelarse el trabajo y en la purga de la 037 (CA-8); no hay caducidad de 24 h. Límite conocido (R-7): un corte del backend entre `guardar` y el commit del encolado, o un fallo de `eliminar` en el worker, deja el objeto hasta que se elimine el cliente.
- **Memoria del API por petición.** Un ZIP de ~1 MB se expande como mucho a 16 MiB y 20.000 filas (R-1); no hay límite de concurrencia de importaciones por proceso.
