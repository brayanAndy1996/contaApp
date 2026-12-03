# Plan 044 · Importar el archivo real del SIRE

Supone las recomendaciones (a) de P-2 a P-8 y P-1 = (b): paquete nuevo `packages/sire-archivo`. Si el usuario elige otra, el arquitecto ajusta este plan antes de T1.

## Archivos
| Acción | Ruta | Para qué |
|---|---|---|
| mover | `packages/sunat/src/http/txt/*` y `zip-seguro.ts` → `packages/sire-archivo/src/` (con sus `*.spec.ts`) | Lector puro del TXT y del ZIP (A1) |
| modificar | `packages/sunat/src/http/*` e `index.ts` | Importar desde `@contapp/sire-archivo` y reexportar; nada más |
| crear | `packages/sire-archivo/{package.json,tsconfig,src/index.ts}` (depende de `domain` y `shared`); reglas de arquitectura en `eslint.config.mjs` y `03-arquitectura.md` (lo pueden importar `sunat`, backend y worker) | Exportar `leerArchivoSire`, `mapearVentas`, `mapearCompras` y `extraerTxtDeZip` |
| crear | `packages/sire-archivo/src/detectar.ts` | `detectarFormato(bytes)` → `sire-ventas` · `sire-compras` · `zip-sire` · `xlsx` · `texto` |
| modificar | `apps/backend/src/modules/ventas/importar-propuesta.service.ts` | Rama del formato real (A2), RUC y periodo esperados (A4); gate solo para el provisional (A5) |
| crear | `apps/backend/src/modules/compras/importar-propuesta.{controller,service}.ts` | `POST …/compras/importar/vista-previa` y `…/importar/confirmar`, con el periodo como en ventas |
| modificar | `apps/backend/src/app.ts` | Ruta cruda de compras con el mismo límite que ventas (P-6) |
| crear | `packages/queue`: tipo `sire.propuesta.importar` | Trabajo con `{ clienteId, periodo, libro: "compras", objeto }` |
| crear | `apps/worker/src/trabajos/procesadores/importar-propuesta.ts` | Lee el objeto, mapea con `sire-archivo` y llama al persistidor de compras; borra el objeto |
| modificar | `packages/storage` | Área `importaciones/{tenant}/{cliente}/` con borrado y caducidad de 24 h (P-8) |
| modificar | purga de la 037 (`packages/storage/src/purga.ts` y su inventario) | Incluir el área nueva (CA-8) |
| crear | `apps/frontend/app/(app)/clientes/[clienteId]/compras/importar/page.tsx` | Pantalla como la de ventas, con `.txt` y `.zip` |
| modificar | ventas `importar/page.tsx`, `lib/ventas.ts`, `lib/compras.ts` | `.zip` en `accept`, mensajes nuevos y enlace «Importar propuesta» en compras |
| modificar | `packages/shared` | Motivos de error nuevos y acción de auditoría `compras.propuesta_importada` |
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
- El trabajo `sire.propuesta.importar` tiene un solo intento de lectura del objeto. Si falla, el trabajo falla sin escribir. `resultado` lleva los mismos conteos que la descarga.

## Decisiones
- El lector se mueve sin cambiar su lógica: sus pruebas se mueven con él y deben seguir en verde (CA-9).
- `detectarFormato` mira solo los primeros bytes y el encabezado; nunca adivina la codificación (UTF-8 estricto, como la 041).
- Compras pasa por la cola para no duplicar el persistidor de la 014 (reglas, historial, gastos, catálogo y XML).
- La comparación de CA-1 y CA-2 se hace en pruebas de integración: el mismo fixture por la descarga (servidor falso de la 041) y por la importación, con resultado idéntico.

## Riesgos
- **Mover el lector rompe la 041.** CA-9 y las pruebas movidas lo detectan.
- **El portal SIRE cambia el formato del archivo descargado frente a la API.** Lo confirma un archivo real del usuario en T9; se anota cualquier diferencia de nombre de columna.
- **El archivo temporal queda huérfano.** La caducidad de 24 h y la purga de la 037 lo cubren (CA-8).
