# Revisión final · Spec 044 (nivel A)

Arquitecto, 2026-12-04. Rama `spec/044-importar-archivo-sire` (HEAD 99922a58) contra `origin/main`, sin `docs` ni `pnpm-lock.yaml`.

## Evidencia ejecutada
| Comando | Resultado |
|---|---|
| `pnpm --filter @contapp/sire-archivo exec vitest run` · `test:cobertura` | 14 archivos, 396 pruebas en verde · cobertura 94 % líneas, 90,8 % ramas |
| `pnpm --filter @contapp/{sunat,storage,queue} exec vitest run` | 1023 · 391 · 906 en verde (CA-9: las 041 siguen en verde) |
| `lint` de sire-archivo, sunat, storage, queue, backend, worker y frontend | en verde (`--max-warnings=0`) |
| `typecheck` de sire-archivo, sunat, backend, worker y frontend | en verde |
| `eslint --stdin`: backend→`sunat`, sire-archivo→`sunat`/`db`, domain→`sire-archivo`, frontend→`sire-archivo` | los cinco rechazados; backend→`sire-archivo` permitido (CA-9, 03 §2) |
| worker `--mode int`: `importar-propuesta*`, `descargar-propuesta*`, `purgar-clientes.int` | 8 archivos, 106 pruebas en verde |
| backend `--mode int`: `compras/importar-propuesta*`, `ventas/importacion*`, `trabajos/*` | 253/254; falla solo `trabajos/stream-notificacion.int.spec.ts` (ver R-9) |
| `tests-aislamiento` `escalada.adv` | 14 en verde (0098/0099: dueño migrator, SECURITY DEFINER, `search_path` fijo, EXECUTE solo `contapp_backend`) |
| frontend `compras/importar`, `ventas/importar`, `page.importar-044` | 6 archivos, 68 pruebas en verde |
| `diff` de `txt/*.ts` y `zip-seguro.ts` contra `origin/main:packages/sunat/src/http/` | solo cambian las rutas de import: el lector se movió sin cambiar su lógica |

## Criterios de aceptación
| CA | Estado | Evidencia |
|---|---|---|
| CA-1 | cumple (ver R-8) | `ventas/importacion-sire-044.int.spec.ts` «CA-1» (TXT y ZIP; fuente `importacion`) |
| CA-2 | cumple | `worker/.../importar-propuesta.int.spec.ts` «CA-2»: mismo resumen, alertas R-ISC/R-MIX/R-NEW y lotes de XML que la descarga |
| CA-3 | cumple (mensajes: R-2) | ventas y compras: ajenos, `columnas_faltantes`, otro libro y columnas permutadas |
| CA-4 | cumple | `NODE_ENV=production` en las dos specs int (real 200/202, provisional 422 `layout_no_oficial`) |
| CA-5 | cumple con riesgo residual (R-1) | adv1/adv2 (bomba, entradas, latin1, UTF-16, `\r`); `superaFilasTxt` antes de `leerTxt` |
| CA-6 | cumple | `columna_sin_equivalente` en backend, worker y frontend |
| CA-7 | cumple | 403 lectura, 404 ajeno/no asignado, 409 `generado` en ambas rutas |
| CA-8 | cumple (R-7) | borrado en éxito, error definitivo, último intento (`alTerminarConError`), interrupción (`alInterrumpir`), cancelación (backend y despachador) y purga 037 (4 prefijos); nada del archivo en logs, auditoría (`{periodo, trabajoId}`) ni respuesta |
| CA-9 | cumple | pruebas 041 en verde y regla de eslint activa |
| Casos reales | cumple | «nota de crédito negativa, USD con TC, boletas sin documento» en la spec int de ventas; fixture de compras en CA-2 |

Decisiones del usuario: P-1 (b) paquete `packages/sire-archivo` con regla propia en `eslint.config.mjs` y en 03 §2 ✓; P-2 cola con `persistirPropuesta` compartido (refactor de `descargar-propuesta.ts` sin cambio de orden ni de resultado) ✓; P-3 ventas síncrono ✓; P-4 archivo entero ✓; P-5 ✓; P-6 8 MB + topes 041 ✓; P-7 ✓; P-8 ajustada (sin caducidad; borrado al terminar, fallar, cancelar y en la purga; auditoría con 0098/0099 e inventarios actualizados) ✓.
Reglas de CLAUDE.md: montos con `Money` (`validarFilaCompraSire`), consultas del backend dentro de `withTenant`, backend sin `@contapp/sunat`, `domain` sin el lector, ningún secreto ni contenido del archivo en logs/auditoría/respuesta; `parametros` (con la ruta) no se exponen en la vista del trabajo ✓. Aislamiento del objeto: `rutaImportacion` solo con UUID, `importacionDelCliente` exige estudio y cliente del trabajo en el procesador, los tres ganchos y la cancelación del backend ✓.

## Observaciones
| ID | Severidad | Archivo:línea | Observación | Qué hacer |
|---|---|---|---|---|
| R-1 | media | `packages/sire-archivo/src/zip-seguro.ts:29` con `apps/backend/src/modules/compras/importar-propuesta.service.ts:63-68` (igual en `ventas/importar-propuesta.service.ts:186-192`) | Riesgo residual de CA-5 dentro de los topes acordados (P-6): un ZIP de ~1 MB (razón ~60:1) que se expande a 61,6 MiB con 20.000 filas de celdas largas (razón social de 3 KB) pasa `superaFilasTxt` y se lee entero; medido con `dist`: +162 MiB de RSS por petición en el proceso del API, sin límite de concurrencia. No es regresión (H-044-1-1 subía +530 MiB), pero unas pocas peticiones en paralelo siguen pesando. | Decisión del usuario: bajar el tope descomprimido solo en la importación (p. ej. 24 MiB, ~1 KB por fila real) o acotar el largo de la línea en `superaFilasTxt`, o limitar las importaciones simultáneas por proceso. Si se acepta, anotarlo en `cierre.md`. |
| R-2 | media | `apps/frontend/lib/ventas.ts:163,165` | En ventas, `archivo_invalido` dice «Usa un .xlsx, .csv o .txt con el layout provisional» y `layout_no_oficial` dice que «la importación no está disponible». En producción el provisional está bloqueado y el formato real sí se acepta: un ZIP dañado o un TXT en latin1/UTF-16 (H-044-1-5, H-044-2-2) recibe un mensaje que manda al layout que no se puede usar. Contradice CA-3 «mensaje claro». | Textos de ventas que nombren el .txt/.zip del portal SIRE (como `MENSAJES_IMPORTAR_COMPRAS.archivoInvalido`) y, en `layout_no_oficial`, «sube el archivo que baja del portal SIRE». Prueba en `page.sire-044.spec.tsx`. |
| R-3 | baja | `apps/backend/src/modules/compras/importar-propuesta.service.ts:61-63` frente a `apps/worker/src/trabajos/procesadores/importar-propuesta.ts:89-93` | La vista previa no vuelve a detectar el TXT de dentro del ZIP; el worker exige `detectarFormato(txt) === "sire-compras"`. Un ZIP cuyo encabezado pasa de 64 KiB (una columna extra de nombre largo) da `texto` en el worker y se lee bien con `leerTxt`: vista previa 200, `confirmar` 202 y el trabajo falla con `archivo_invalido` (reproducido con `dist`). Mismo tipo que H-044-1-2. Además el tope está duplicado (`TOPE_FILAS` en el servicio, línea 38, y en `descargar-propuesta.ts:25`). | Una sola función en `sire-archivo` (p. ej. `leerArchivoCompras(bytes, esperado, tope)`) que usen backend y worker, con la misma detección y el mismo tope. |
| R-4 | baja | `apps/frontend/lib/compras.ts:1035` | `propuesta_demasiado_grande` (422) en compras cae en el mensaje genérico («Ocurrió un error. Inténtalo de nuevo.»). | Mensaje propio, como `MENSAJES_VENTAS.propuestaGrande`. |
| R-5 | baja | `apps/backend/src/modules/compras/importar-propuesta.service.ts:174`; `apps/worker/src/trabajos/procesadores/purgar-clientes.ts:6,9,54,137,155`; `apps/worker/test/purga.ts:12,57,99,118,140` | Comentarios desactualizados: «la caducidad cubren un corte aquí» (ya no hay caducidad, P-8) y «3 prefijos» (ahora son 4). | Corregir los comentarios. |
| R-6 | baja | `docs/specs/044-importar-archivo-sire/plan.md:17,47`; `tasks.md:20` y tabla (T2, T6 en `[ ]`) | El plan aún promete la caducidad de 24 h; el escalamiento de T7 sigue «pendiente de decisión» aunque 03404a18 ya ajustó la prueba (el objeto se conserva ante un error transitorio); T2 y T6 hechas sin marcar. | Actualizar plan y tareas (puede ir en T10). |
| R-7 | baja | `apps/backend/src/modules/compras/importar-propuesta.service.ts:156-176`; `apps/worker/src/trabajos/procesadores/importar-propuesta.ts:135` | Sin caducidad (P-8 ajustada), un corte del backend entre `guardar` y el commit del encolado, o un fallo de `eliminar` en el worker, deja el objeto hasta que se elimine el cliente. Riesgo aceptado por el usuario; no está documentado. | Anotarlo en `cierre.md` y en la guía 08 como límite conocido; si molesta, una tarea de barrido de `importaciones/` sin trabajo vivo en otra spec. |
| R-8 | baja | `apps/backend/src/modules/ventas/importacion-sire-044.int.spec.ts:82` | CA-1 se compara contra `mapearVentas` (el lector de la 041), no contra una descarga persistida del mismo fixture como pide el plan («Decisiones»). La descarga de ventas persiste con `persistidorVentas` del worker; las dos rutas usan `validarFilaVenta` y `prepararFilaVenta`, así que el riesgo es bajo. | En T8, una prueba que compare lo guardado por la importación con lo guardado por la descarga (servidor falso de la 041), o anotar en `resultados.md` por qué basta la comparación con el mapeo. |
| R-9 | baja | `apps/backend/src/modules/trabajos/stream-notificacion.int.spec.ts` | Falló dos veces, con casos distintos (`sin_plan` en vez de `cupo_rucs`), en la BD compartida mientras otro agente corría pruebas. El archivo no cambió en la 044 y `trabajos.service.ts` solo cambió la cancelación. Parece inestable o una interferencia, no una regresión. | Confirmar en el CI completo de T8. |
| R-10 | baja | — | Faltan T8 (E2E, PR en borrador y CI completo) y T9 (archivo real del usuario; guías 07 y 08, curso 25). | Completar antes del cierre. |

## Veredicto
**Aprobada con observaciones.** Ninguna observación bloquea. R-1 (tope residual de memoria, decisión del usuario) y R-2 (mensajes de ventas en producción) deberían resolverse o aceptarse de forma explícita antes de T10. R-3 a R-8 son de mantenimiento y documentación. Se puede pasar a T8 y T9.
