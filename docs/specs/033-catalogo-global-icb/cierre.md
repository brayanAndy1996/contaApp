# Cierre 033 · Catálogo global de proveedores y R-ICB

Nivel A · verificada el 2026-11-29 · rama `claude/keen-hawking-90vup4`, sin mergear. Evidencia: [resultados.md](resultados.md) (T17, T20) y [revision.md](revision.md) (T21, con observaciones).

## Entregado
- Tablas `proveedor_global` (marcas ISC/ICBPER; sin `tenant_id`, sin RLS, solo columnas con grant) y `proveedor_global_historial` (solo inserción, también TRUNCATE).
- Marcas leídas por `leerMarcasProveedores` en la misma tx que las reglas: worker (descarga, reevaluar, XML, archivo) y backend (escritura y previo).
- R-ICB pura en `packages/domain/src/reglas/r-icb.ts`, apagable por estudio; chip y textos «Marcas del catálogo de ContApp» en el motor.
- `correccion_confirmacion` (solo inserción, RLS FORCE) y `correccion_confirmar` (RUC y cliente de la compra; aporte comprobado en BD).
- Funciones `auth.catalogo_listar/crear/editar/historial` y `auth.plataforma_vigente`; `public.catalogo_senales` con k = 3 fijo.
- Auditoría nueva, solo 2 acciones: `plataforma.suscripcion_asignada` y `plataforma.plan_editado`.
- Rutas `/plataforma/catalogo*` (5, solo super-admin) y pantalla `/admin/catalogo`.

## Migraciones
0090 (tablas, `correccion_confirmar`) · 0091 (funciones de plataforma y `catalogo_senales`) · 0092 (ronda 1) · 0093 (ronda 2). Siguiente libre: **0094**.

## Decisiones
- P-1 a P-5: recomendación (a), aprobada por el usuario.
- T10: `auth.plataforma_vigente`, opción B (decisión de seguridad; `plan.md`).
- Límites aceptados: H-1 (el super-admin puede romper k = 3 con sus funciones), H-7 (sesión `pendiente`, límite previo [029]) y H-9 (k cuenta estudios, no personas).
- Corregidos: H-2 a H-5 (ronda 1); H-6, H-8, H-10 y H-11 (ronda 2, en 0093 y shared).
- Notas sin cambio: R-2 (`plan_editar` no guarda el precio, aceptado) y R-3 (filas `plataforma.*` en la auditoría del estudio, sin nombre; spec futura de auditoría).

## Pruebas ajenas (aprobadas el 2026-11-29)
- Con commit «aprobado por el usuario»: `hu40-api.int.spec.ts` y `planes-ronda1.spec.ts` (3840870), `tests/aislamiento/auth-soporte.ts` (3840870), `previo-gastos.spec.ts` (50adc17), `reglas-motor.int.spec.ts`, `obtener-xml-ramas.spec.ts` y `domain/reglas/catalogo.spec.ts` (00349c8), `shared/auditoria/acciones*.spec.ts` (66→68 en 1ac0a5f; `acciones-035` en 00349c8).
- Con aprobación prevista en `tasks.md` (T1 a T3): `shared/reglas/esquemas.spec.ts` y `candidatas-025.spec.ts` (94c0dfd), `domain/reglas/motor.spec.ts` (44d3968), `tests/aislamiento/catalogo.spec.ts` (002) y `escalada.adv.spec.ts` (6283c0e).
- `ronda2b.adv.spec.ts`: sin cambios.

## Pendiente
- Usuario, a mano en `apps/frontend` (los agentes tienen denegado el permiso): `components/reglas/reglas-motor-025.spec.tsx` (líneas 17, mapa `descripciones` de la 18 y 52), `components/reglas/reglas-motor.spec.tsx` (líneas 69 y 142, de 8 a 9 interruptores) y `pruebas/reglas.ts` (R-ICB en `DESCRIPCIONES` y `motorDe`). Hasta entonces, el job `ci` del PR queda rojo en esas pruebas (R-1).
- E2E `tests/e2e/flujos/catalogo-icb.e2e.ts`: no corrido aquí (sin Playwright); debe pasar en el CI del PR antes de mergear (R-5).
- CA-10: razón 1,22 una vez en la suite completa del worker (límite 1,2×). Intermitentes ajenas: `auth/totp-r1a.adv.int.spec.ts:303` (029) y `programar-correo.int.spec.ts:340` (028).
- Coberturas: medidas en T20 (`resultados.md`); no se volvieron a medir tras `50adc17`.
