# Spec 037 · Eliminar cliente y retención de auditoría

Estado: aprobada (2026-11-29)
Nivel de riesgo: A — (2) un borrado mal acotado toca datos ajenos; (3) restos invisibles (filas, objetos, credenciales); (4) trabajos en vuelo y carreras cancelar/purgar.
Cubre: RF-038, RNF-020 (borrado total), RNF-021 (auditoría 5 años, 017 D-7) · notas [mantenimiento] y [033].

## Objetivo
Derecho de cancelación (Ley 29733): tras la gracia se borra todo el cliente en BD y storage sin tocar a terceros; la auditoría conserva el hecho sin datos personales.

## Contexto (hoy)
- Archivar (007a D5/D6) conserva todo, credenciales incluidas, en solo lectura. `cliente.eliminado` se audita (0045); `cliente.editado` guarda RUC y razón social.
- 27 tablas con FK NO ACTION a cliente, más hijas y tablas con cliente_id sin FK (D-6). Trece son solo inserción por trigger (0065–0093, excepción superusuario); auditoria rechaza a todos (0041).
- Storage: prefijos `archivos|xml|buzon/{tenant}/{cliente}/`; el puerto solo tiene `eliminar(ruta)`.

## Alcance
- Solicitar la eliminación de un cliente archivado con su RUC; cancelarla en 7 días. Tabla `cliente_eliminacion` sin FK a cliente ni RUC. Migraciones desde 0095.
- En plazo, reactivar, editar, asignar, credenciales, verificar y encolar: 409 `cliente_en_eliminacion`; el despacho cancela sus trabajos.
- Worker (trabajo diario): purga del cliente y anonimización de su auditoría; purga de auditoría > 5 años.
- Frontend: modal con el RUC, banner con fecha y «Cancelar»; campanas (P-7).

## Decisiones técnicas
- D-1 Rol `contapp_purgador` NOLOGIN, sin miembros, **sin BYPASSRLS**; dueño de `interno.cliente_purgar(p_cliente)` SECURITY DEFINER, EXECUTE solo `contapp_worker`. Estudio desde `app.tenant_id`, nunca por parámetro; políticas `FOR DELETE TO contapp_purgador` por tenant_id (RLS forzada).
- D-2 Triggers de solo inserción: DELETE por fila solo si `current_user = contapp_purgador` y la fila es del cliente fijado en `app.cliente_purga` (LOCAL). UPDATE y TRUNCATE siguen rechazados (salvo D-5).
- D-3 Una transacción: bloquea `cliente_eliminacion` y cliente; con un trabajo suyo `ejecutando`, reintenta sin cambios; borra hijas → padres → cliente; ya purgada: no-op. El trabajo no lleva cliente_id.
- D-4 `StorageProvider.eliminarPrefijo` (local con defensas de ruta, mock, contrato), **tras el commit** para los 3 prefijos, con reintento hasta marcar `archivos_purgados_en`.
- D-5 Anonimizar: `datos` de la auditoria del cliente (cliente_id o entidad_id) → `{"anonimizado": true}`; acción, actor, fecha e ids quedan. Se borran sus notificacion y correo_envio_aviso; auditoria_descifrado queda.
- D-6 Prueba de inventario sobre `pg_constraint`/`information_schema`: toda tabla con cliente_id o FK transitiva a cliente está clasificada (purga o conservada); una nueva sin clasificar la rompe.
- D-7 Las confirmaciones (033) se borran; el catálogo global publicado no cambia. Logs y `resultado`: solo ids y conteos; el backend no lee credencial.
- D-8 Purga > 5 años: mismo rol, triggers y trabajo diario.

## Fuera de alcance
Borrar el estudio (P-6; 027 y 028 lo esperaban). Copias de seguridad. El RUC como proveedor de otros clientes. Exportar antes de borrar.

## Criterios de aceptación
- [ ] CA-1 (quién): solo el Dueño solicita o cancela; Administrador, asistente, rol propio con todos los permisos y super-admin: 403. Cliente ajeno, no asignado o de otro estudio: 404 como inexistente. RUC distinto: 422 sin cambios. Cliente activo: 409 `cliente_no_archivado`.
- [ ] CA-2 (gracia): repetir la solicitud da la misma fecha; cancelar en plazo deja el archivado intacto; fuera de plazo, 409; en plazo, acciones del Alcance: 409.
- [ ] CA-3 (borrado total): con datos en todas las tablas para A, B (estudio E) y C (estudio F), tras purgar A: 0 filas de A; B y C iguales (conteo y hash por tabla).
- [ ] CA-4 (inventario): D-6 pasa y falla con una tabla nueva sin clasificar.
- [ ] CA-5 (storage): 0 objetos bajo los prefijos de A; B y C intactos; un fallo simulado se reintenta hasta terminar; nada de A reaparece.
- [ ] CA-6 (inmutables): fuera de `cliente_purgar`, DELETE, UPDATE y TRUNCATE dan 42501 a backend, worker y migrator; el purgador no toca otro cliente ni estudio aunque se falsee `app.cliente_purga` o `app.tenant_id`.
- [ ] CA-7 (auditoría): quedan `cliente.eliminacion_solicitada`, `…_cancelada` y `cliente.eliminado` con actor; ningún RUC ni razón social centinela de A en auditoria; B intacto; el Historial (031) muestra «Cliente eliminado».
- [ ] CA-8 (concurrencia): con un trabajo de A ejecutando, la purga espera; solicitar, cancelar y purgar en paralelo: consistentes, sin 40P01 ni huérfanos; dos purgas valen una.
- [ ] CA-9 (credenciales): credencial de A: 0 filas, sin nuevas en auditoria_descifrado; centinelas ausentes de logs, respuestas y resultados.
- [ ] CA-10: tras purgar, el RUC se puede crear de nuevo; cupo intacto.
- [ ] CA-11 (retención): el trabajo diario borra solo auditoria y auditoria_descifrado > 5 años.
- [ ] CA-12 (frontend): solo el Dueño ve la acción; el modal exige el RUC; el banner cancela; los Dueños reciben las tres campanas.
- [ ] Casos reales aplicables: ninguno.

## Para el adversario (1 ronda; 2.ª solo con medios o altos)
Ids ajenos; `set_config` falsificado; huérfanos y tablas futuras; triggers y TRUNCATE CASCADE; anonimización incompleta; objetos tardíos y rutas con `..`; trabajos en vuelo; escalada a Dueño; secretos en logs.
- Ronda 2: T16 corrigió H-1 (`gnd_ciiu`, 0096), H-2 (inventario), H-3 (rename + lstat/realpath), H-4 (storage único); T18 corrige H-6 (no reescribir la caché del RUC en eliminación), H-7 (inventario ampliado); H-5: Límites aceptados.

## Dependencias
Specs 007a/b, 008, 017, 023–028, 031, 033, 035 (hechas). Externas: ninguna.

## Límites aceptados
- H-5 (baja): en la purga local (`packages/storage/src/local.ts`) comprobar el padre `{area}/{tenant}` y el `rename` a `.purga/` no es atómico; quien escriba en STORAGE_DIR podría cambiar el padre por un enlace justo antes y vaciar una carpeta fuera de la raíz. Node no ofrece ahí una operación atómica que no siga enlaces. Mitigación: despliegue (abajo).

## Riesgos y pendientes
- Pendiente del equipo: confirmar que los 7 días caben en los 10 días hábiles del Reglamento de la Ley 29733 (cifra no verificada).
- Requisito de despliegue (H-5): solo el worker tiene escritura en STORAGE_DIR (permisos del directorio).
  `.purga` se crea con 0o700, pero `{area}` y `{tenant}` con el modo por defecto (0o777 & ~umask; R2-S1b en `purga-r2.adv.spec.ts`): con umask 002/000 otros usuarios podrían escribir en ellas, así que el despliegue fija umask 077 o dueño y modo de STORAGE_DIR.

## Decisiones del usuario (2026-11-29)
- P-1 Borrado físico; auditoría anonimizada.
- P-2 Exige archivado; 7 días cancelables.
- P-3 Auditoría del cliente: 5 años, anonimizada.
- P-4 Solo el Dueño, con el RUC.
- P-5 Purga > 5 años aquí (D-8).
- P-6 Borrar el estudio: spec propia, RF nuevo.
- P-7 Campana a Dueños al solicitar, cancelar y completar.
