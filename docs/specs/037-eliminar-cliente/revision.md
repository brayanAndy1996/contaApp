# 037 · Revisión final del arquitecto (T20, nivel A)

**Dictamen: APRUEBA CON OBSERVACIONES.** Antes de T21 hay que cerrar O-1 (CI) y O-2 (texto de la mitigación de H-5).

Base: spec, plan, `verificacion.md` (T19) y `git diff origin/main` de 037 (105 archivos). Evidencia propia: `vitest run src/purga` en `packages/storage`, 5 archivos y 126 pruebas OK. Lo de BD e integración se toma de T19.

## Comprobado
- CA-1..CA-12: cada uno tiene implementación y prueba (tabla de `verificacion.md` §1). El recorrido E2E de CA-12 solo corre en CI (`tests/e2e/flujos/eliminar-cliente.e2e.ts`).
- CLAUDE.md: el backend no lee credenciales ni llama a SUNAT (`eliminacion.service.ts`, el interceptor solo lee `leerClienteDto`). Todo va dentro de `withTenant`. Los logs del worker llevan solo ids, códigos y conteos (`purgar-clientes.ts:57-64`). No hay montos. El frontend solo importa de `@contapp/shared`.
- SECURITY DEFINER: las 5 públicas tienen dueño `contapp_migrator`, `search_path = pg_catalog, pg_temp`, sin PUBLIC y EXECUTE solo para backend o worker (0095:798-1001). Las 2 `interno.*` tienen dueño `contapp_purgador` y EXECUTE solo para `contapp_migrator` (0095:690-725, 0096:209-212).
- Rol `contapp_purgador`: NOLOGIN, NOINHERIT, sin BYPASSRLS, sin miembros ni CREATE, y dueño solo de esas 2 funciones. Los triggers dejan pasar al purgador solo con tenant y `app.cliente_purga` coincidentes, y TRUNCATE nunca. Lo prueban `cliente-purga-roles.spec.ts:61-420`, `cliente-purga-triggers.spec.ts` y `escalada.adv.spec.ts:101-110,196-200`.
- Purga idempotente y reanudable. El orden de bloqueo es `cliente`, luego `cliente_eliminacion`, luego `job_registro` (0095:890-917). Una segunda purga da `ya_purgada`. El storage se borra tras el commit y se marca solo si terminan los 3 prefijos (`purgar-clientes.ts:128-158,194-196`). Los plazos están fijos en SQL: 7 días (0095:783, 842, 908) y 5 años (0095:459, 713-715).
- Auditoría: se anonimiza al final por `cliente_id` o `entidad_id` (0096:195-197) y la retención borra solo lo de más de 5 años.
- Inventario D-6: `gnd_ciiu` entra por RUC (0096:177) y su reescritura tardía se cierra (0097). Se borran `notificacion` y `correo_envio_aviso`. Los jobs de BullMQ usan `removeOnComplete/Fail`.
- Pruebas ajenas: solo cambian las marcadas «requiere aprobación del usuario», más `venta.spec.ts:391`, aprobada en el commit `d59689c6`. No se quitó ninguna aserción.

## Hallazgos
| # | Sev. | Archivo:línea | Hallazgo |
|---|---|---|---|
| O-1 | media | `apps/backend/src/modules/clientes/eliminacion.service.ts:24-25,57` | Cobertura del 89,5 % en líneas y del 58,3 % en ramas, por debajo del umbral del 90 % por archivo (`verificacion.md` §4.1). `cobertura:backend` fallará en CI. Faltan pruebas de 42501→403, P0002→404 y `dto === null` (T19a/T19b). |
| O-2 | media | `docs/specs/037-eliminar-cliente/spec.md:61` | La mitigación de H-5 dice «solo el worker tiene escritura en STORAGE_DIR». Pero el backend también escribe ahí (`compras/xml.service.ts:102`, `compras/desde-xml.service.ts:166`, `ventas/lupa.service.ts:122`), así que el requisito no se puede aplicar tal como está escrito. Debe decir: backend y worker con el mismo usuario del SO, ningún otro usuario con escritura y umask 077. Hay que admitir también el riesgo residual: un backend comprometido podría plantar el enlace. Además, el requisito no figura en ninguna guía de despliegue. |
| O-3 | baja | `apps/worker/src/trabajos/procesadores/purgar-clientes.ts:194-195`; `packages/db/src/clientes/purga.ts:42-46` | Una vez marcado `archivos_purgados_en`, los prefijos de A no se vuelven a barrer. Caso: un procesador con el arriendo vencido (como en H-6) que se cae entre `storage.guardar` y su compensación (`obtener-xml.ts:245`, `generar-archivo.ts:373`, `abrir-mensaje.ts:123`). Dejaría un objeto de A para siempre, lo que contradice «nada de A reaparece» (CA-5). Opciones: volver a barrer en las N corridas siguientes o aceptarlo como límite en la spec. |
| O-4 | baja | `spec.md:22` (D-1) y `spec.md:25` (D-4) | La spec no recoge dos desvíos del plan. EXECUTE de `interno.cliente_purgar` va a `contapp_migrator`, llamado desde las públicas del worker, no a `contapp_worker`. Y el puerto de purga es `StoragePurga` aparte (`packages/storage/src/purga.ts`), no `StorageProvider.eliminarPrefijo`. La única constancia de la aprobación es un comentario en `escalada.adv.spec.ts:68,101`. Hay que actualizar D-1 y D-4 en el cierre. |
| O-5 | baja | `apps/backend/src/modules/clientes/eliminacion.controller.ts:17-18` | El plan pedía comprobar en la API `rolSistema === "dueno"`. Se delegó al 42501 de la función SQL (0095:753-758): es equivalente, más estricto (exige Dueño activo) y está probado en CA-1. Basta con anotarlo en el cierre. |
| O-6 | baja | `packages/db/src/clientes/{eliminacion,purga}.ts` | Ramas por debajo del 90 % (78,9 % y 81,5 %). No bloquean CI porque los globs de `db` no los incluyen. |

## Preguntas para el usuario
- O-3: ¿se agrega un barrido de los prefijos durante N días tras la purga, o se acepta como límite?
- Sigue pendiente confirmar que los 7 días caben en los 10 días hábiles del Reglamento de la Ley 29733.
