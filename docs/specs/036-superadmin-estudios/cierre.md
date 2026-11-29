# Cierre 036 · Vista de estudios del super-admin

Nivel C · verificada · Merge pendiente: rama `claude/keen-hawking-90vup4` sin mergear. Evidencia por CA y comandos: `resultados.md`.

## Entregado
- `auth.estudios_listar` (migración `0094_estudios_listar.sql`; siguiente libre: 0095): por estudio, RUCs usados y límite, usuarios activos y máximo, último uso y vencimiento de la prueba.
- `public.estudio_uso_plataforma(uuid)`: SECURITY DEFINER de dueño `contapp_migrator`; `EXECUTE` solo a `contapp_auth`.
- DTO `EstudioPlataformaDto` en `packages/shared`, usado por backend y frontend.
- `GET /plataforma/estudios` ampliada (13 claves; sin precios, correos, RUC ni razón social).
- `/admin`: columnas RUCs, Usuarios, Último uso y «Vence la prueba» con «vencida»; RUCs adicionales precargado; recarga tras asignar.

## Decisiones del usuario (2026-11-29, con la recomendación)
- P-1 último uso: lo más reciente entre `auth.sesion.ultimo_uso` y la auditoría con persona (`usuario_id IS NOT NULL`); sin `plataforma.*` ni trabajos del sistema.
- P-2 usuarios: activos / máximo, sin invitaciones pendientes. P-3 «vencida» solo visual. P-4 RUCs adicionales con el valor vigente.
- P-5 orden por nombre, sin búsqueda. P-6 la nota [RF-005/006] va con RF-006 en R3.
- Decisión de seguridad de T2: función nueva con un único privilegio nuevo (`EXECUTE` a `contapp_auth`); la regla «solo estrecha» de D-3 ahora vale solo para la sesión.

## Criterios y pruebas ajenas
- CA-1 a CA-8 verificados (verde); casos reales: ninguno aplica. T6 no dejó fallos ni hallazgos: `HALLAZGOS.md` sin cambios.
- Pruebas ajenas aprobadas 2026-11-29: T3 `planes-funciones.spec.ts`, `planes-ronda1.spec.ts:347`, `escalada.adv.spec.ts` (+ `estudio_uso_plataforma(uuid)`); T4 `repositorio-planes.spec.ts`, `plataforma.service.spec.ts`, `plataforma.int.spec.ts`, `registro-t13.int.spec.ts` (T6 restituyó el `toEqual` original en `estudios-036.cierre.int.spec.ts`); T5 `pruebas/planes.ts`, `admin/page.spec.tsx:49`.

## Pendientes
- E2E: no aplica (nivel C, sin flujo nuevo); no corrido aquí, sin Playwright.
- Rojos de 033 en el frontend (`reglas-motor*.spec.tsx`, `pruebas/reglas.ts`; 033 R-1): los aplica el usuario a mano.
- Dos pruebas de aislamiento rojas solo en PG16 local (el CI usa PG17): `compras-xml-tablas.spec.ts:906` y `credencial-r1a.adv.spec.ts:150`.
- «Último uso» cuenta `sesion.ingreso` con la hora del login (hallazgo de T3); anotado en ESTADO.
- El CI no mide la cobertura del frontend; T6 la midió en local, informativa y sin umbral.
