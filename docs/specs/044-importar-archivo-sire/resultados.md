# Resultados · Spec 044

## Ronda adversarial 1 (T6, 2026-12-04)

Pruebas (quedan como regresión las que pasan):
- `packages/sire-archivo/src/importacion-044.adv.spec.ts` (14: 12 pasan, 2 fallan → H-044-1-2)
- `apps/backend/src/modules/compras/importar-propuesta.adv.int.spec.ts` (16: 14 pasan, 2 fallan → H-044-1-1, H-044-1-6)
- `apps/backend/src/modules/ventas/importacion-sire-044.adv.int.spec.ts` (9: 8 pasan, 1 falla → H-044-1-5)
- `apps/worker/src/trabajos/procesadores/importar-propuesta.adv.int.spec.ts` (8: 5 pasan, 3 fallan → H-044-1-2, H-044-1-3, H-044-1-4)

Sin hallazgo (pasan): ZIP bomb de 40 y 100 MiB (también la que declara 1 MiB) sin subir la memoria; ZIP con `../`, rutas absolutas,
`\`, NUL o 9 a 100 entradas; UTF-16 con BOM; RUC o periodo ajeno solo en la última de 19.999 filas (TXT y ZIP); TXT de ventas en compras
y de compras en ventas (`columnas_faltantes`, también en producción); fórmulas (`=`, `+`, `@`, `-`) en celdas del formato real (ventas
las rechaza; compras no las devuelve); dos `confirmar` simultáneos (dos trabajos, dos objetos, una auditoría por trabajo) y dos trabajos a
la vez sin compras duplicadas; periodo `generado` entre la vista previa y el confirmar (409) y entre el confirmar y el trabajo (falla sin
escribir y borra); archivo ausente o cambiado por otro RUC; `objeto` de otro estudio, de otro cliente o en mayúsculas (no se lee ni se
borra); cancelar desde otro estudio o sin asignación (404, el archivo sigue) y cancelar un trabajo con `objeto` forjado de otro cliente
(ese archivo no se toca); la función de auditoría rechaza un trabajo inexistente, de otro estudio, de otro usuario o de otro periodo.

| ID | Severidad | Archivo:línea | Escenario | Prueba |
|---|---|---|---|---|
| H-044-1-1 | alta | `apps/backend/src/modules/compras/importar-propuesta.service.ts:63` (tope después de `leerTxt` + `mapearCompras`; mismo patrón en `ventas/importar-propuesta.service.ts:186`) | Un ZIP de < 8 MB (razón < 200:1) que se expande a ~60 MiB con ~238.000 filas: la vista previa decodifica, parte en celdas y mapea TODAS las filas antes de mirar el tope de 20.000 y recién responde 422. El proceso del API sube ~530 MiB de memoria residente por petición; unas pocas en paralelo agotan el heap (CA-5 «sin agotar la memoria»). Lo puede hacer cualquier usuario con `sire.descargar`. | compras `…adv.int.spec.ts` «un ZIP de < 8 MB que se expande a ~60 MiB» |
| H-044-1-2 | media | `packages/sire-archivo/src/detectar.ts:70-72` y `apps/worker/src/trabajos/procesadores/importar-propuesta.ts:85` | Un ZIP cuyo TXT empieza con una línea vacía (o un CRLF): el backend no vuelve a detectar el TXT de dentro del ZIP y `leerTxt` salta líneas vacías, así que la vista previa da todas las filas válidas y `confirmar` responde 202; el worker sí llama a `detectarFormato(txt)`, que solo mira la primera línea (vacía) y dice `texto`, y el trabajo falla con `archivo_invalido`. Rompe «lo que la vista previa acepta, el trabajo también». | sire-archivo «coherencia…»; worker «ZIP cuyo TXT empieza con una línea vacía»; backend (control) «la vista previa lo acepta entero» |
| H-044-1-3 | media | `packages/queue/src/reconciliador.ts:148-153` (sin gancho como `alDescartar`, `apps/worker/src/trabajos/iniciar.ts:423`) | El worker muere a mitad del trabajo en su último intento; el reconciliador lo pasa a `error/interrumpido` y nadie borra `importaciones/{tenant}/{cliente}/{uuid}`. Sin la caducidad de 24 h (P-8 ajustada), el archivo con las compras del cliente queda indefinidamente hasta que se elimine el cliente (CA-8 «al fallar»). | worker «el worker muere a mitad del trabajo» |
| H-044-1-4 | baja | `apps/worker/src/trabajos/procesadores/importar-propuesta.ts:115-117` con `packages/sunat/src/errores.ts:43` | Un error transitorio al persistir (conexión a la BD cortada) no es `ErrorSunat`, así que el ejecutor lo reintenta como `transitorio`; pero el `finally` ya borró el archivo y todos los reintentos terminan en `objeto_no_encontrado`. El contador ve un error de datos sobre un archivo válido y tiene que volver a subirlo. O el error debe ser definitivo o el archivo debe sobrevivir al reintento. | worker «un error transitorio de la BD al persistir» |
| H-044-1-5 | media | `apps/backend/src/modules/ventas/importar-propuesta.service.ts:219-221` con `packages/sire-archivo/src/detectar.ts:70` | TXT real de ventas en latin1 (el encabezado trae «emisión» y «Razón»): `detectarFormato` no puede decodificarlo, lo da por `texto` y `clasificar` lo manda al layout provisional. En producción responde 422 `layout_no_oficial` («el formato no está disponible») en vez de 400 `archivo_invalido` como el mismo TXT dentro de un ZIP o en compras (CA-3 «mensaje claro», CA-5). Si el portal entrega latin1 (lo confirma T9), el contador no tiene cómo saber que el problema es la codificación. En `test` ya da `archivo_invalido`. | ventas `…adv.int.spec.ts` «NODE_ENV=production: TXT suelto en latin1» |
| H-044-1-6 | baja | `packages/db/migrations/0098_compras_importacion_auditoria.sql:43-52` | `compras_importacion_auditar` acepta el mismo trabajo cualquier número de veces: un segundo llamado (error o reintento del backend) deja dos filas `compras.propuesta_importada` para una sola importación. La función ya se protege de lo que no se encoló; falta «una vez por trabajo». | compras `…adv.int.spec.ts` «el mismo trabajo dos veces» |

Decisión sobre la nota de T2 (TXT latin1 que cae en `columnas_faltantes`): en `NODE_ENV=test` hoy responde `archivo_invalido`; en producción
responde `layout_no_oficial`, que sí es engañoso → H-044-1-5.

Corre: `pnpm --filter @contapp/sire-archivo exec vitest run src/importacion-044.adv.spec.ts`; con `.env` cargado,
`pnpm --filter <backend|worker> exec vitest run --mode int <archivo>`.

### Correcciones de la ronda 1 (T7, 2026-12-04)

| ID | Estado | Commit | Corrección |
|---|---|---|---|
| H-044-1-1 | corregido | 6f466ae9 | `superaFilasTxt` (`sire-archivo`) cuenta las filas sobre los bytes, con el criterio de línea de `leerTxt`, y corta en cuanto pasa el tope; compras y ventas la llaman antes de `leerTxt`/`mapear*`. La descarga de 041 no cambia. |
| H-044-1-2 | corregido | 6f466ae9 | `detectarFormato` salta el BOM y las líneas vacías (`\n`, `\r\n`) antes del encabezado, como `leerTxt`. |
| H-044-1-3 | corregido | 6f466ae9 | Gancho `alInterrumpir` del reconciliador (tras el commit; su fallo no cambia nada) con `borrarImportacionDescartada`: solo `sire.propuesta.importar` y solo una ruta del mismo estudio y cliente. |
| H-044-1-4 | corregido | 6f466ae9 | El procesador borra en éxito o con un error no transitorio; con uno transitorio el archivo queda para el reintento y, si era el último intento, lo borra el gancho `alTerminarConError` del ejecutor (mismo criterio acotado). |
| H-044-1-5 | corregido | 6f466ae9 | `esSireEnOtraCodificacion` (`sire-archivo`): un texto que no es UTF-8 cuyo encabezado, leído como windows-1252, es el del SIRE va al lector real (400 `archivo_invalido` en todo entorno). La basura no UTF-8 sigue en el gate del provisional (013 D6: 422 `layout_no_oficial` en producción). |
| H-044-1-6 | corregido | 6f466ae9 | Migración 0099: `compras_importacion_auditar` (misma firma, dueño, REVOKE/GRANT) toma un candado de transacción por trabajo y responde 23505 si el trabajo ya tiene su `compras.propuesta_importada`. |

Pendiente (escalado): H-044-1-4 contradice la aserción de T3 `apps/worker/src/trabajos/procesadores/importar-propuesta.int.spec.ts`
«un fallo de la BD al guardar: … el objeto se borra igual» (el procesador, con un error transitorio, ahora conserva el archivo para el
reintento). No se editó; decide el orquestador si se ajusta esa prueba o se opta por hacer definitivo el error.

## Ronda adversarial 2 (T6, 2026-12-04)

Ataques a las correcciones de T7 (6f466ae9). Pruebas (quedan como regresión las que pasan):
- `packages/sire-archivo/src/importacion-044.adv2.spec.ts` (17: 13 pasan, 4 fallan → H-044-2-1, H-044-2-2)
- `apps/backend/src/modules/compras/importar-propuesta.adv2.int.spec.ts` (5: 4 pasan, 1 falla → H-044-2-1)
- `apps/backend/src/modules/ventas/importacion-sire-044.adv2.int.spec.ts` (2: 1 pasa, 1 falla → H-044-2-2)
- `apps/worker/src/trabajos/procesadores/importar-propuesta.adv2.int.spec.ts` (4: pasan)

Sin hallazgo (pasan): `superaFilasTxt` cuenta igual que `leerTxt` con LF, CRLF, BOM, líneas vacías, `\r` sueltos y la última línea sin
salto (también en el borde: 20.000 filas → 200, 20.001 → 422, dentro de un ZIP); `detectarFormato` y `leerTxt` ven el mismo encabezado
con BOM, BOM tras una línea vacía y más de 64 KiB de líneas vacías; `esSireEnOtraCodificacion` con encabezado UTF-8 y cuerpo latin1
(true) y sin falsos positivos (CSV latin1 con `;`, binario con el encabezado tras 64 KiB); 0099: la segunda transacción con el mismo
trabajo espera el candado y responde 23505 (una fila), si la primera hace ROLLBACK la segunda sí audita, y el candado de un trabajo no
bloquea al de otro; worker real: un error transitorio en el primer intento conserva el archivo y el reintento importa todo, uno en todos
los intentos termina en `error` y `alTerminarConError` borra el archivo, un worker muerto en un intento que no es el último se re-encola
con el archivo intacto, y `alInterrumpir` no borra un `objeto` forjado de otro cliente del estudio ni de otro estudio. La carrera
cancelar/despachar/reconciliar es excluyente por `transicionar` (cancelar solo `en_cola`, el reconciliador solo `ejecutando`, el
ejecutor no llama al gancho si perdió la transición final). La 0099 en `REPEATABLE READ` duplicaría (la instantánea no ve la fila de la
otra), pero `withTenant` solo abre RR en modo `foto` (READ ONLY), así que no es alcanzable.

| ID | Severidad | Archivo:línea | Escenario | Prueba |
|---|---|---|---|---|
| H-044-2-1 | alta | `packages/sire-archivo/src/txt/contar-filas.ts:9` (cuenta líneas, no celdas) con `txt/leer-txt.ts:37` (`linea.split("\|")`); llamada en `apps/backend/src/modules/compras/importar-propuesta.service.ts:64` y `ventas/importar-propuesta.service.ts:190` | Reabre H-044-1-1: un ZIP de < 8 MB (razón < 200:1) con ~60 MiB y ~238.600 filas separadas solo por `\r` (o cualquier segunda línea gigante con muchos `\|`) son 2 líneas para `superaFilasTxt`, así que el tope no salta; `leerTxt` decodifica y parte la «fila» en ~10 M celdas antes de ver que no cuadra con el encabezado (422 `filas_con_errores`). La vista previa sube **+518 MiB** de memoria residente por petición (CA-5). El tope debe acotar también el largo de la línea o las celdas, no solo los saltos. | compras `…adv2.int.spec.ts` «ZIP < 8 MB con ~60 MiB de filas separadas solo por `\r`»; sire-archivo «filas separadas solo por `\r`» |
| H-044-2-2 | baja | `packages/sire-archivo/src/detectar.ts:75-78` (`esSireEnOtraCodificacion` lee como windows-1252) con `apps/backend/src/modules/ventas/importar-propuesta.service.ts:140` | El TXT real de ventas en UTF-16 (LE o BE, con o sin BOM; lo que deja el Bloc de notas al guardar como «Unicode»): leído como windows-1252 el encabezado trae NUL entre letras, no se reconoce, cae en el layout provisional y en producción responde 422 `layout_no_oficial` en vez de 400 `archivo_invalido` (el mismo caso que H-044-1-5 corrigió solo para latin1; CA-3 «mensaje claro»). | ventas `…adv2.int.spec.ts` «UTF-16LE con BOM»; sire-archivo «esSireEnOtraCodificacion … UTF-16» |

Corre: `pnpm --filter @contapp/sire-archivo exec vitest run src/importacion-044.adv2.spec.ts`; con `.env` cargado,
`pnpm --filter <@contapp/backend|@contapp/worker> exec vitest run --mode int <archivo>`.

### Correcciones de la ronda 2 (2026-12-04)

| ID | Estado | Commit | Corrección |
|---|---|---|---|
| H-044-2-1 | corregido | 7c28e682 | `superaFilasTxt` acota también las celdas que crearía `leerTxt` (`\|` + 1 por línea): el encabezado a lo sumo 128 y todas las líneas a lo sumo `encabezado + tope × (encabezado + 1)`, lo que cabe en `tope` filas válidas (nunca rechaza un archivo válido dentro del tope). Una línea gigante (filas separadas solo por `\r`) responde 422 `propuesta_demasiado_grande` sin partirse; pocas filas con `\r` siguen en `filas_con_errores`. El worker aplica el mismo tope antes de `leerTxt`. `leerTxt` y la descarga de 041 no cambian. Prueba de ventas equivalente en `ventas/importacion-sire-044.r2.int.spec.ts`. |
| H-044-2-2 | corregido | 7c28e682 | `esSireEnOtraCodificacion` lee el encabezado también como UTF-16 LE y BE (con o sin BOM; sin BOM es UTF-8 válido con NUL). Ventas y compras rechazan el TXT (también dentro de un ZIP) con 400 `archivo_invalido` en todo entorno antes del tope y de `leerTxt`. |

Pendiente: `importar-propuesta.adv2.int.spec.ts` de compras (backend) y del worker traen en la línea 1 un `eslint-disable` sin uso
que hace fallar `lint` de `@contapp/backend` y `@contapp/worker` (`--max-warnings=0`); no se editaron (son del adversario).

## Verificación (T8, 2026-12-04)

Entorno: PostgreSQL 16.15 y Redis locales, Node 22.23.5 (el proyecto pide Node 24 y PostgreSQL 17 en el CI), Chromium 1243 de Playwright 1.63.0.
Corrida sobre `99922a58` más el E2E nuevo. No se tocó código de producción.

### Suites de los paquetes afectados (todas en verde)

| Paquete / carpeta | Comando | Archivos | Pruebas |
|---|---|---|---|
| `packages/sire-archivo` | `pnpm --filter @contapp/sire-archivo test` | 14 | 396 |
| `packages/sunat` (unit) | `pnpm --filter @contapp/sunat test` (`test:int` no tiene archivos) | 45 | 1023 |
| `packages/queue` unit + int | `test` y `test:int` | 36 + 15 | 906 + 123 |
| `packages/storage` | `test` | 15 | 391 |
| `packages/shared` | `test` (auditoría: `src/auditoria`, 10 archivos, 254) | 84 | 4716 |
| `apps/backend` unit | `vitest run src/modules/{ventas,compras,importacion}` | 34 | 391 |
| `apps/backend` int | `vitest run --mode int src/modules/{ventas,compras,importacion}` | 63 | 1456 |
| `apps/backend` int trabajos (cancelar) | `vitest run --mode int src/modules/trabajos` | 12 | 105 |
| `apps/worker` unit | `vitest run src/trabajos` | 61 | 613 |
| `apps/worker` int | `vitest run --mode int src/trabajos` (importar, descarga, purga y persistidores) | 77 | 733 |
| `apps/frontend` | `vitest run` de ventas, compras y `lib` | 36 | 387 |
| `tests/aislamiento` | `escalada.adv.spec.ts` + `cliente-purga-inventario.spec.ts` | 2 | 27 |
| `tests/limites` | `vitest run` (reglas de arquitectura) | 14 | 347 |
| Lint (`--max-warnings=0`) | backend, worker, sire-archivo, sunat, storage, queue, frontend | — | sin avisos |
| E2E (Playwright) | `E2E_CORREO=consola playwright test flujos/importar-sire.e2e.ts flujos/ventas.e2e.ts flujos/grilla-compras.e2e.ts` | 3 | 22 (3 nuevas + 19 de regresión) |

El conteo de acciones de auditoría (71) y el inventario de `escalada.adv.spec.ts` con la 0098 y la 0099 pasan. La aserción de T3 que contradecía H-044-1-4
quedó ajustada en `03404a18` y pasa.

### E2E nuevo: `tests/e2e/flujos/importar-sire.e2e.ts` (E-13)

- «ventas: el TXT real muestra la vista previa y se confirma sin pasar por la cola»: `fixtures/sire/http/ventas-propuesta-202610.txt` del contribuyente de prueba (RUC 20700000002); 8 filas válidas, 0 con error, «8 nuevos, 0 difieren» y las boletas B001-290/292 y la factura F001-11 en la grilla.
- «compras: el ZIP real se revisa, se confirma, queda en cola y las compras llegan a la grilla»: entra por el enlace «Importar propuesta», sube el ZIP de `compras-propuesta-202610.txt`, 9 filas válidas, confirma, ve «La importación quedó en cola…», y el worker deja «9 nuevas, 0 distintas» y la mixta F001-2056 con R-MIX (21.48 / 1.61) y R-NEW.
- «compras: un archivo de otro RUC se rechaza entero…»: `compras-propuesta-202610-ruc-ajeno.txt` da el aviso «El archivo no corresponde a este cliente o a este periodo», sin vista previa ni botón de confirmar y sin compras en la grilla.
- Los Dueños entran con `sesiones.paginaDe`, que resuelve la verificación en dos pasos (029) por SQL, como el resto de los flujos.

### Evidencia por criterio

| CA | Prueba que lo demuestra | Resultado |
|---|---|---|
| CA-1 | `apps/backend/src/modules/ventas/importacion-sire-044.int.spec.ts`: «CA-1 · vista previa del archivo real» (TXT y ZIP: 8 filas válidas, mismas que el mapeo de 041, sin contenido de celdas) y «CA-1 · confirmar el archivo real: se guarda como importacion» (incluye «casos reales: nota de crédito negativa, factura en USD con tipo de cambio, boletas sin documento (la 291 falta)» y «el mismo archivo en TXT y luego en ZIP»); E2E «ventas: el TXT real…» | cumplido |
| CA-2 | `apps/worker/src/trabajos/procesadores/importar-propuesta.int.spec.ts`: «CA-2 · el trabajo deja lo mismo que la descarga del mismo contenido» (TXT y ZIP: mismas compras, versiones, alertas, sugerencias, resultado y lotes `xml.obtener`; «las alertas del archivo real: San Juan (R-ISC), mixta (R-MIX) y un proveedor nuevo (R-NEW)»; «fuente importacion»); `apps/backend/src/modules/compras/importar-propuesta.int.spec.ts`: «CA-2 / A3 · confirmar: 202 con el trabajoId… encola sire.propuesta.importar»; worker real por BullMQ «un archivo del cliente: el trabajo termina completado…»; E2E «compras: el ZIP real…» | cumplido |
| CA-3 | ventas `importacion-sire-044.int.spec.ts`: «CA-3 · RUC o periodo ajeno» y «CA-3 · encabezado: columna faltante, encabezado de otro libro o archivo malo»; compras `importar-propuesta.int.spec.ts`: «CA-3 · RUC o periodo ajeno» y «CA-3 / CA-5 · archivo ilegible o de otro libro» (incluye «columnas permutadas… se aceptan»); worker «un archivo de otro RUC: el trabajo queda error/datos_invalidos…»; frontend `page.importar-044.spec.tsx` y `page.sire-044.spec.tsx` (mensajes); E2E «compras: un archivo de otro RUC se rechaza entero…» | cumplido |
| CA-4 | ventas `importacion-sire-044.int.spec.ts`: «CA-4 · con NODE_ENV=production el formato real se acepta y el provisional da layout_no_oficial»; compras `importar-propuesta.int.spec.ts`: «CA-4 · con NODE_ENV=production el archivo real se acepta» | cumplido |
| CA-5 | `packages/sire-archivo/src/zip-seguro.spec.ts` («bomba deflate de 1 GiB», «topes») y `importacion-044.adv.spec.ts` / `importacion-044.adv2.spec.ts` (rutas peligrosas, 9 a 100 entradas, UTF-16, latin1, filas separadas por `\r`); compras `importar-propuesta.adv.int.spec.ts` y `.adv2.int.spec.ts` y ventas `importacion-sire-044.adv*.int.spec.ts` / `.r2.int.spec.ts` (ZIP de 60 MiB sin subir la memoria, 413 a más de 8 MB, «ZIP truncado o cuyo TXT no es UTF-8»: 400 `archivo_invalido`) | cumplido |
| CA-6 | ventas `importacion-sire-044.int.spec.ts`: «CA-6 · columna sin equivalente con monto: 422 columna_sin_equivalente»; compras `importar-propuesta.int.spec.ts`: «CA-6 · columna sin equivalente con monto» (también dentro de un ZIP); mensaje en frontend `MENSAJES_ARCHIVO_SIRE.columnaSinEquivalente` | cumplido |
| CA-7 | ventas `importacion-sire-044.int.spec.ts`: «CA-7 · permisos y aislamiento» (403, 404, 409 `periodo_generado`); compras `importar-propuesta.int.spec.ts`: «CA-7 · permisos y aislamiento: los mismos que la descarga» (403, 404 de otro estudio y de no asignado, 401, 409 generado, revisado, archivado) | cumplido |
| CA-8 | Al terminar y al fallar: worker `importar-propuesta.int.spec.ts` «CA-8 · el objeto temporal se borra al terminar y al fallar» (incluye el transitorio que lo conserva hasta el último intento); al cancelar: backend `importar-propuesta-cancelar.int.spec.ts` y worker `importar-propuesta-cancelado.int.spec.ts`; al eliminar el cliente (037): `packages/storage/src/importaciones.spec.ts` «la purga de la 037 borra el área del cliente (y solo la suya)», `purga.spec.ts`, worker `purgar-clientes-barrido.spec.ts` (el área `importaciones/` entre los prefijos del barrido). Nunca a la auditoría ni a la respuesta: compras `importar-propuesta.int.spec.ts` «A7 · auditoría… sin montos, sin RUC de proveedores, sin contenido» y «el nombre del archivo del usuario no entra en la ruta ni en la respuesta»; «la respuesta no lleva el RUC del archivo ni el del cliente». Sobre logs no hay una prueba que lea la salida del logger: se comprobó por revisión del código (`importar-propuesta.ts` del worker y `importar-propuesta.service.ts` del backend no registran el contenido; los errores llevan un `detalle` literal) | cumplido (la parte «logs» por revisión, sin prueba automática) |
| CA-9 | Pruebas de 041 en verde tras mover el lector: `sire-archivo` (396) y `sunat` (1023, 45 archivos), `queue` y worker de descarga; la regla «el backend no importa `packages/sunat`» sigue activa: `tests/limites/limites.spec.ts` «las reglas previas siguen vigentes (no se importa packages/sunat)» y `buzon-fronteras.spec.ts` (347 en verde), y el lint de backend y worker sin avisos | cumplido |
| Casos reales | ISC San Juan, mixta 21.48 / 1.61 y proveedor nuevo: worker «las alertas del archivo real…» y E2E (F001-2056 con R-MIX y R-NEW); nota de crédito negativa, USD con tipo de cambio y boletas sin documento (la 291 falta): ventas «casos reales…» | cumplido |

### Lo que solo el CI puede comprobar

- PostgreSQL 17 (aquí se corrió con 16.15) y Node 24 (aquí 22.23.5). Las migraciones 0098 y 0099 y el candado de transacción de `compras_importacion_auditar` pasan en 16; el CI repite todo en 17.
- La suite completa del monorepo (`pnpm test`, `test:int` de todos los paquetes y todos los E2E): aquí se corrieron los paquetes afectados y 22 pruebas E2E (3 archivos de flujos de 26), no toda la suite. Los nuevos E2E de importar sí corrieron en local y pasaron.
- El PR en borrador con el CI completo en verde no se abrió desde esta tarea: no hubo push.
- T9 (archivo real que baja el usuario del portal, y su codificación) sigue pendiente: los fixtures son sintéticos.
