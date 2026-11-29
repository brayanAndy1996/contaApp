# Spec 036 · Listado de estudios del super-admin

Estado: aprobada (usuario, 2026-11-29, en bloque; P-1..P-6 = (a))
Nivel de riesgo: C — (1) no; (2) no en la práctica: la función ya cruza estudios por diseño, solo para el super-admin, y solo suma conteos y fechas; (3) no, las cifras se ven; (4) no. Con las decisiones de 2026-11-29 no se toca la sesión ni se agregan parámetros ni escrituras: sigue en C.
Cubre: RF-008 · completa D13 de 006

## Objetivo
Que el super-admin vea, por estudio, plan, RUCs usados, usuarios, último uso y estado (RF-008), sin ver datos de los clientes de ningún estudio.

## Ya existe (no se rehace)
- `GET /plataforma/estudios` (`@SinEstudio` + `@SoloPlataforma`) → `auth.estudios_listar` (0024): id, nombre, plan, estado; incluye estudios sin suscripción (D14).
- `/admin`: tabla de estudios con asignación de plan y RUCs adicionales (`PUT …/suscripcion`, auditada en 0093).

## Alcance (lo faltante)
- Migración **0094**: `auth.estudios_listar` agrega `rucs_usados`, `max_rucs`, `max_rucs_extra`, `rucs_extra_contratados`, `usuarios_activos`, `max_usuarios`, `ultimo_uso`, `prueba_vence_en`.
- Backend: `EstudioDto` ampliado con `rucs: {usados, limite|null, extraContratados|null}`, `usuarios: {activos, maximo|null}`, `ultimoUso|null` y `pruebaVenceEn|null`.
- `/admin`: columnas RUCs («usados / límite»), Usuarios («activos / máx.» o «sin tope»), Último uso (fecha de Lima o «Nunca») y Estado con el vencimiento de la prueba (P-3); el campo RUCs adicionales se precarga con el valor vigente (P-4). Orden por nombre, como hoy (P-5).

## Fuera de alcance
- Cambio de plan por el Dueño (RF-005), vencimiento y solo lectura (RF-006), cobro (RF-007): R3.
- Nota [RF-005/006] (asignar plan a un estudio en Prueba lo deja en `prueba`): va con RF-006 en R3 (P-6).
- Búsqueda, filtro y paginación (P-5); columna de último uso escrita en la validación de sesión (P-1).
- Acceso de soporte a datos de un estudio (RNF-022): esto no lo es, solo agregados.
- Desactivar estudios, auditar la consulta, nombre del super-admin en la auditoría (033 R-3).

## Decisiones del usuario (2026-11-29)
- **P-1** Último uso = lo más reciente entre `auth.sesion.ultimo_uso` de sesiones con ese estudio activo y `auditoria.ocurrida_en` de acciones de usuarios o trabajos del estudio, sin `plataforma.*`; no se toca la validación de sesión.
- **P-2** Usuarios = activos / máximo del plan (sin invitaciones pendientes).
- **P-3** Estado `prueba` con su fecha de vencimiento y marca «vencida» si ya pasó; solo visual.
- **P-4** El campo RUCs adicionales se precarga con el valor vigente.
- **P-5** Orden por nombre como hoy, sin búsqueda.
- **P-6** La nota [RF-005/006] no se resuelve aquí: va con RF-006 en R3.

## Decisiones técnicas
- D-1 Conteos iguales a los del cupo: clientes con `archivado_at IS NULL` y membresías con `desactivada_en IS NULL` (`packages/db/src/planes/uso.ts:17-18`).
- D-2 La función devuelve los cuatro enteros y el backend calcula el límite con `limiteEfectivoRucs` (`packages/shared/src/planes/limites.ts`). Sin precios (006 D8/D13).
- D-3 Reemplazo con `DROP FUNCTION` + `CREATE` (cambia `RETURNS TABLE`, como 006 a1); se reaplican dueño `contapp_auth`, `search_path` y `EXECUTE` solo a `contapp_backend`; el conteo de funciones de `tests/aislamiento/auth.spec.ts` no cambia. La sesión se valida como en `auth.catalogo_crear` (0093): además exige `factor <> 'pendiente'`. Cierra la nota [029] para esta función; solo estrecha.
- D-4 El DTO pasa a `packages/shared` (`EstudioPlataformaDto`, como `PlanDto`); `apps/frontend/lib/plataforma.ts` lo importa de ahí (regla de CLAUDE.md).
- D-5 Una sola sentencia con subconsultas por estudio; el máximo de auditoría usa `auditoria_fecha_idx (tenant_id, ocurrida_en DESC)` (0041); la auditoría cubre las sesiones ya purgadas (0020). La consulta no se audita, como hoy.
- D-6 Ninguna columna nueva identifica clientes ni personas: ni RUC, razón social, correos ni credenciales.

## Criterios de aceptación
- [ ] CA-1: Dado un estudio con 3 clientes activos y 1 archivado, 2 miembros activos y 1 desactivado y 1 invitación pendiente, `GET /plataforma/estudios` da `rucs.usados = 3` y `usuarios.activos = 2` (P-2).
- [ ] CA-2: `rucs.limite` = `limiteEfectivoRucs(max_rucs, max_rucs_extra, contratados)`; con contratados sobre el tope, el límite no lo pasa.
- [ ] CA-3: Un estudio sin suscripción sale con plan, estado, límites y `extraContratados` nulos y conteos reales; la pantalla dice «Sin plan» y «—» en los límites.
- [ ] CA-4: `ultimoUso` sigue P-1; una fila `plataforma.*` no lo cambia; un estudio sin actividad da `null` y la pantalla «Nunca».
- [ ] CA-5: Un usuario sin alta en `admin_plataforma` recibe 403 en la ruta y 42501 en la función; una sesión `pendiente` recibe 42501 en la función (nuevo, D-3); `sin_factor` sigue en 403 por el guard (029 CA-4).
- [ ] CA-6: Las claves de cada elemento de la respuesta son exactamente las del DTO (prueba de forma): sin precios ni datos de clientes o usuarios.
- [ ] CA-7: `/admin` muestra las columnas nuevas y la marca «vencida» (P-3); el campo RUCs adicionales arranca con el valor vigente; tras asignar un plan la tabla se recarga con los conteos.
- [ ] CA-8: Pruebas de nivel C: función (1 feliz con dos estudios, 1 error 42501), ruta (feliz + 403) y página (render + error de carga).
- [ ] Casos reales aplicables: ninguno.

## Dependencias
- Specs: 006 (planes, `estudios_listar`, D13–D14), 017 (auditoría), 029 (sesión de plataforma), 033 (0093, patrón de sesión).
- Externas: ninguna. Adaptadores sin cambios.
