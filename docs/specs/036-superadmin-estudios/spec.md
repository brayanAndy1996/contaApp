# Spec 036 · Listado de estudios del super-admin

Estado: aprobada (usuario, 2026-11-29: P-1..P-6 en bloque; Decisión T2 y exclusión de trabajos del sistema en P-1)
Nivel de riesgo: C — (1) no; (2) sí: lectura nueva de `cliente` y `auditoria` entre estudios, solo agregados (Decisión T2); (3) no; (4) no. Un solo «sí»: C, con las pruebas puntuales de la Decisión T2.
Cubre: RF-008 · completa D13 de 006

## Objetivo
Que el super-admin vea, por estudio, plan, RUCs usados, usuarios, último uso y estado (RF-008), sin ver datos de los clientes de ningún estudio.

## Ya existe (no se rehace)
- `GET /plataforma/estudios` (`@SinEstudio` + `@SoloPlataforma`) → `auth.estudios_listar` (0024): id, nombre, plan, estado; incluye estudios sin suscripción (D14).
- `/admin`: tabla con asignación de plan y RUCs adicionales (`PUT …/suscripcion`, auditada en 0093).

## Alcance (lo faltante)
- Migración **0094**: `auth.estudios_listar` agrega `rucs_usados`, `max_rucs`, `max_rucs_extra`, `rucs_extra_contratados`, `usuarios_activos`, `max_usuarios`, `ultimo_uso`, `prueba_vence_en`.
- Backend: DTO con `rucs: {usados, limite|null, extraContratados|null}`, `usuarios: {activos, maximo|null}`, `ultimoUso|null`, `pruebaVenceEn|null`.
- `/admin`: columnas RUCs («usados / límite»), Usuarios («activos / máx.» o «sin tope»), Último uso (fecha de Lima o «Nunca») y vencimiento de la prueba (P-3); RUCs adicionales precargado (P-4); orden por nombre (P-5).

## Fuera de alcance
- RF-005, RF-006, RF-007 y la nota [RF-005/006] (P-6): R3.
- Búsqueda, filtro, paginación (P-5); columna de último uso escrita al validar sesión (P-1).
- Acceso de soporte a datos de un estudio (RNF-022): esto son solo agregados.
- Desactivar estudios, auditar la consulta, nombre del super-admin en la auditoría (033 R-3).

## Decisiones del usuario (2026-11-29)
- **P-1** Último uso = lo más reciente entre `auth.sesion.ultimo_uso` de sesiones con ese estudio activo y `auditoria.ocurrida_en` de filas del estudio con persona (`usuario_id IS NOT NULL`), sin `plataforma.*`. Los trabajos del sistema (`actor_tipo = 'trabajo'` sin `creado_por`, que quedan con `usuario_id` nulo) y las filas `sistema` no cuentan; un trabajo lanzado por un usuario sí. No se toca la validación de sesión.
- **P-2** Usuarios = activos / máximo del plan (sin invitaciones pendientes).
- **P-3** Estado `prueba` con su vencimiento y marca «vencida» si ya pasó; solo visual.
- **P-4** RUCs adicionales se precarga con el valor vigente.
- **P-5** Orden por nombre, sin búsqueda.
- **P-6** La nota [RF-005/006] va con RF-006 en R3.

## Decisiones técnicas
- D-1 Conteos como el cupo: clientes con `archivado_at IS NULL` y membresías con `desactivada_en IS NULL` (`packages/db/src/planes/uso.ts:17-18`). Clientes y auditoría (con el filtro de P-1) salen de la función de la Decisión T2; membresías y sesiones, de la propia función.
- D-2 La función devuelve los cuatro enteros; el backend calcula el límite con `limiteEfectivoRucs` (`packages/shared/src/planes/limites.ts`). Sin precios (006 D8/D13).
- D-3 `DROP FUNCTION` + `CREATE` (cambia `RETURNS TABLE`, como 006 a1); se reaplican dueño `contapp_auth`, `search_path` y `EXECUTE` solo a `contapp_backend`; el conteo de `tests/aislamiento/auth.spec.ts` no cambia. Sesión como `auth.catalogo_crear` (0093) más `factor <> 'pendiente'`; cierra la nota [029] para esta función.
- D-4 El DTO pasa a `packages/shared` (`EstudioPlataformaDto`, como `PlanDto`); `apps/frontend/lib/plataforma.ts` lo importa de ahí.
- D-5 Una sentencia con subconsultas por estudio; el máximo de auditoría usa `auditoria_fecha_idx` (0041) y cubre sesiones purgadas (0020). La consulta no se audita.
- D-6 Ninguna columna nueva identifica clientes ni personas: ni RUC, razón social, correos ni credenciales.

## Criterios de aceptación
- [ ] CA-1: Estudio con 3 clientes activos + 1 archivado, 2 miembros activos + 1 desactivado + 1 invitación pendiente → `rucs.usados = 3`, `usuarios.activos = 2` (P-2).
- [ ] CA-2: `rucs.limite` = `limiteEfectivoRucs(max_rucs, max_rucs_extra, contratados)`; con contratados sobre el tope, no lo pasa.
- [ ] CA-3: Estudio sin suscripción: plan, estado, límites y `extraContratados` nulos y conteos reales; la pantalla dice «Sin plan» y «—».
- [ ] CA-4: `ultimoUso` sigue P-1; una fila `plataforma.*` o de un trabajo del sistema no lo cambia; sin actividad → `null` y «Nunca».
- [ ] CA-5: Sin alta en `admin_plataforma` → 403 en la ruta y 42501 en la función; sesión `pendiente` → 42501 en la función (D-3); `sin_factor` sigue en 403 por el guard (029 CA-4).
- [ ] CA-6: Las claves de cada elemento son exactamente las del DTO: sin precios ni datos de clientes o usuarios.
- [ ] CA-7: `/admin` muestra las columnas nuevas y «vencida» (P-3); RUCs adicionales arranca con el vigente; tras asignar un plan, recarga.
- [ ] CA-8: Pruebas de nivel C: función (feliz con dos estudios + 42501), ruta (feliz + 403), página (render + error de carga).
- [ ] Casos reales aplicables: ninguno.

## Dependencias
- Specs: 006 (planes, `estudios_listar`, D13–D14), 017 (auditoría), 029 (sesión de plataforma), 033 (0093).
- Externas: ninguna. Adaptadores sin cambios.

## Decisión T2 (seguridad) — aprobada (usuario, 2026-11-29)
- `contapp_auth` no lee `cliente` ni `auditoria` y no hay contador legible del cupo (`plan_aviso` solo guarda umbrales).
- `public.estudio_uso_plataforma(p_tenant uuid) RETURNS TABLE (rucs_usados int, ultima_auditoria timestamptz)`: SECURITY DEFINER plpgsql STABLE de **`contapp_migrator`** (dueño de ambas tablas, NOBYPASSRLS), `search_path` fijo. Como `interno.uso_plan` (0043): fija `app.tenant_id = p_tenant` (local), cuenta y toma el máximo (filtro de P-1) **con la RLS aplicada** y restaura el valor previo. `estudios_listar` la llama por fila (`LATERAL`) tras validar la sesión.
- Único privilegio nuevo: `EXECUTE` a `contapp_auth` (como `auditoria_registrar`). Sin grants de tabla ni columna, políticas, `USAGE` de esquema ni `BYPASSRLS`; RUC, razón social y filas no salen de la función.
- Descartadas: (a) SELECT de `cliente` a un rol BYPASSRLS; (b) datos de clientes a `contapp_auth` (rompe `clientes.spec.ts:269,286,304` y `auditoria-tablas.spec.ts:72`); (d) no ahorra privilegios y pierde sesiones purgadas.
- Prueba ajena aprobada: `tests/aislamiento/escalada.adv.spec.ts:180`, sumar `{ firma: "estudio_uso_plataforma(uuid)", dueno: MIGRATOR }` a `FUNCIONES_017` (inventario de `:459` y `:471`). Ninguna otra.
- T3 suma: los demás roles reciben 42501; `app.tenant_id` igual antes y después en la misma transacción; solo 2 columnas; un trabajo del sistema no mueve `ultima_auditoria`.
