# Tablero de specs

Lo mantiene el **orquestador** (y lo cierra `devops` al terminar cada spec). Orden y roles: [04-metodologia.md §4](../04-metodologia.md).

Estados: `pendiente` · `borrador` · `aprobada` · `en curso` · `verificada` · `hecha` · `bloqueada`

Una línea por spec; el detalle de las cerradas está en `NNN-*/cierre.md` y los hallazgos cerrados en [HALLAZGOS.md](HALLAZGOS.md).

| Spec | Nivel | Estado | Tarea actual | Nota (≤ 200 caracteres) |
|---|---|---|---|---|
| 001-fundaciones | D | hecha | — | Sin Docker (decisión del usuario). TypeScript 6.0.3. CI de GitHub sin ejecutar: el repo no tiene remoto. Detalle: `001-*/cierre.md` |
| 002-db-rls | A | hecha | — | Aprobada por el usuario (D1–D3, D5–D7). Rama `spec/002-db-rls` desde `spec/001-fundaciones`. Detalle: `002-*/cierre.md` |
| 003-cifrado | A | hecha | — | Rama `spec/003-cifrado` sin mergear (desde 002). F2: límite aceptado por el usuario. Detalle: `003-*/cierre.md` |
| 004-auth | A | hecha | — | Rama `spec/004-auth` sin mergear (desde 010). O-2 y límites de T20a aceptados por el usuario. Detalle: `004-*/cierre.md` |
| 005-acceso | A | hecha | — | Rama `spec/005-acceso` sin mergear (desde 004). CI verde (1216e84). Detalle: `005-*/cierre.md` |
| 006-planes | B | hecha | — | Mergeada en `main` (5a9fd7a). Migraciones 0022–0025. Detalle: `006-*/cierre.md` |
| 007a-clientes | B | hecha | — | Mergeada en `main` (5a61f83). Migración 0026. Detalle: `007a-*/cierre.md` |
| 007b-credenciales | B | hecha | — | Mergeada en `main` (87326d4). Migración 0027. Detalle: `007b-*/cierre.md` |
| 008-cola | A | hecha | — | Mergeada en `main` (74d96c9). Revisión final aprobada; 26 hallazgos corregidos. Detalle: `008-*/cierre.md` |
| 009-adaptadores-mock | C | hecha | — | Mergeada en `main` (86311c7). Puertos `XmlProvider` y `SireApiClient` con mocks. Detalle: `009-*/cierre.md` |
| 010-dominio-dinero | A | hecha | — | Rama `spec/010-dominio-dinero` sin mergear (desde 003). Pendiente no bloqueante: caso real USD, sin cifras. Detalle: `010-*/cierre.md` |
| 011-motor-reglas | A | hecha | — | Mergeada en main (11e4cb8). Pendiente no bloqueante: caso real USD, sin cifras. Detalle: `011-*/cierre.md` |
| 012-prevalidacion-archivos | A | hecha | — | Mergeada en `main` (b8be2dc). Formato TXT provisional (`oficial: false`). Detalle: `012-*/cierre.md` |
| 012b-generar-archivo | A | hecha | — | Mergeada en `main` (534656f). Migraciones 0039–0040. Detalle: `012b-*/cierre.md` |
| 013-ventas | B | hecha | — | Mergeada en `main` (9ea92b2). Migraciones 0028–0031. Layout de importación provisional. Detalle: `013-*/cierre.md` |
| 014-compras-backend | B | hecha | — | Mergeada en `main` (2bc3252). Migraciones 0032–0034. Detalle: `014-*/cierre.md` |
| 015-compras-frontend | C | hecha | — | Mergeada en `main` (a065109). Sin cambios de backend ni BD. Detalle: `015-*/cierre.md` |
| 016-lupa-xml | A | hecha | — | Mergeada en `main` (1c79486). Migraciones 0035–0038. Detalle: `016-*/cierre.md` |
| 017-auditoria-notif | B | hecha | — | Mergeada en `main` (c2218de). Migraciones 0041–0045. Detalle: `017-*/cierre.md` |
| 018-e2e-r1 | C | hecha | — | Mergeada en `main` (06e9b6f). Sin migraciones. Pendiente del usuario: exigir el check E2E en la protección de `main`. Detalle: `018-*/cierre.md` |
| 019-docker-local | D | hecha | — | Pedida por el usuario (2026-11-03). Mergeada en `main`. Sin Dockerfiles de apps (spec futura de despliegue). Detalle: `019-*/cierre.md` |
| 020-deuda-r1 | C | hecha | — | Mergeada en `main` (52c8514). Migración 0046. Detalle: `020-*/cierre.md` |
| 021-reglas-aprendidas | A | hecha | — | Mergeada en `main` (5005bca). Migraciones 0047–0052. Detalle: `021-*/cierre.md` |
| 022-rendimiento | B | hecha | — | Mergeada en `main` (8c6ffef). Sin migraciones (0052–0054 liberadas). Detalle: `022-*/cierre.md` |
| 023-buzones-captura | A | hecha | — | Mergeada en `main` (f91c0af). Migraciones 0054–0058. Riesgos aceptados: tipos SUNAT provisionales, Playwright SOL. Detalle: `023-*/cierre.md` |
| 024-bandeja-buzones | B | hecha | — | Mergeada en `main` (96308db). Migraciones 0059–0060; 0059 exige migrar como superusuario. Detalle: `024-*/cierre.md` |
| 025-aprendizaje-arranque | A | hecha | — | Mergeada en `main` (0e6eac6). Migraciones 0061–0064. Detalle: `025-*/cierre.md` |
| 026-prorrata-igv | A | hecha | — | Mergeada en `main` (c7471fd). Migraciones 0065–0068. Pendiente: un contador del equipo revisa la tabla de casos de CA-2; PDT 621 provisional. Detalle: `026-*/cierre.md` |
| 027-gastos-no-deducibles | A | hecha | — | Mergeada en `main` (28872de). Migraciones 0069–0072. Pendiente: un contador del equipo revisa palabras, excepciones, matriz, rubros y feriados. Detalle: `027-*/cierre.md` |
| 028-correo-avisos | A | hecha | — | Mergeada en `main` (df50fd7). Migraciones 0073–0077 (siguiente libre: 0078). Deuda O-1–O-10 en la tarjeta T24. Detalle: `028-*/cierre.md` |
| 029-cuenta-segura | A | hecha | — | Rama spec/029-cuenta-segura sin mergear (desde main). Migraciones 0078–0081 (siguiente libre: 0082). 2 riesgos bajos aceptados. Detalle: `029-*/cierre.md` |
| 030-roles-personalizados | A | hecha | — | Rama sin mergear (sobre 029). Migraciones 0082–0087 (siguiente libre: 0088). Ronda 1: 2 altos, 3 medios, 4 bajos; ronda 2: 1 alto, 1 medio, 1 bajo; todos resueltos. Detalle: `030-*/cierre.md` |
| 031-auditoria-consulta | B | hecha | — | Mergeada en `main` (4bb0a50, PR #7). CI verde con la suite completa. Migración 0088 (siguiente libre: 0089). Detalle: `031-*/cierre.md` |
| 032-envio-sire-ticket | A | hecha | — | Mergeada el 2026-12-17 (PR #25). Piloto real hecho; parciales en uso real: CA-4, CA-6, CA-9. Migraciones 0106–0112 (siguiente migración libre: 0113). Detalle: `032-*/cierre.md` |
| 033-catalogo-global-icb | A | hecha | — | Mergeada en `main` junto con 035 y 036 (PR único). Migraciones 0090–0093. 2 rondas ADV; H-1, H-7, H-9 aceptados. Detalle: `033-*/cierre.md` |
| 034-lupa-ventas | C | hecha | — | Mergeada en `main` (24e62ba, PR #10). Sin migraciones (siguiente libre: 0089). CI verde con E2E (cobertura packages/* con 1 re-run por ruido de runner). Detalle: `034-*/cierre.md` |
| 035-cruce-emitidos-sol | B | hecha | — | Mergeada en `main` junto con 033 y 036 (PR único). Migración 0089 (siguiente libre: 0095). E2E validado en el CI del PR. Detalle: `035-*/cierre.md` |
| 036-superadmin-estudios | C | hecha | — | Mergeada en `main` junto con 035 y 033 (PR único). Migración 0094 (siguiente libre: 0095). Detalle: `036-*/cierre.md` |
| 037-eliminar-cliente | A | hecha (pendiente de PR/merge) | — | RF-038. Migraciones 0095–0097. Plazo de 7 días: confirmar vs. 10 días hábiles (Ley 29733, no verificado). Pendientes: I-2, índice compra(doc_numero), CA-12 solo en CI. Detalle: `037-*/cierre.md` |
| 038-diseno-visual | C | hecha | — | Mergeada en `main` (d1cc8fd). Modo oscuro fuera (P-1). Detalle: `038-*/cierre.md` |
| 039-actualizar-next | D | hecha | — | Decisión del usuario 2026-11-17. `next` → 16.4.5 (GHSA-mfr8-8qww-v76h). CI verde con E2E. Detalle: `039-*/cierre.md` |
| 040-avisos-dependencias | C | hecha | — | Decisión del usuario 2026-11-17. `pnpm audit --prod` de 6 avisos a 0. CI verde con E2E. Detalle: `040-*/cierre.md` |
| 041-sire-real-lectura | A | hecha | — | Mergeada en `main` (029a43b, PR #9). SIRE real de solo lectura (`SIRE_CLIENT=http`); sin migraciones; prueba de contrato corrida por el usuario en 2 RUC. Detalle: `041-*/cierre.md` |
| 042-acelerar-desarrollo | D | hecha | — | Merge b3255e5 (PR #2). CI completo 2 h 46 min → 27–31 min; nivel 1 en spec/* 6–7 min; cobertura única por app; ESTADO liviano. Detalle: `042-acelerar-desarrollo/cierre.md` |
| 043-formatos-importacion-sire | A | hecha | — | Mergeada en `main` (PR #20, 2026-12-08). Desbloquea 032 (P-1). RCE/RVIE oficiales, validados en el PVSIRE. Migraciones 0100–0101 (siguiente libre: 0102). Detalle: `043-*/cierre.md` |
| 045-sol-base | A | hecha | — | SOL base + SolAuth real. Cerrada 2026-12-08: CA-1 a CA-10 (contrato real favorable, `resultados.md`), revisión T12 aprobada con observaciones (deuda para 046 en `spec.md`). P-7: navegador con ventana (SOL corta el headless). Cierre: `cierre.md` |
| 046-buzon-sol-real | A | hecha (puerta cerrada) | — | Buzón SOL real. Cerrada 2026-12-10: CA-1 a CA-13 y CA-15; CA-14 (a) y (c) favorables contra SOL real. **Puerta de producción cerrada** hasta `puerta` (CA-14 b, con autorización escrita del titular), `listar` de madrugada y spec de despliegue (Xvfb). Adjuntos: visibles como no descargables. Migraciones 0102–0104 (siguiente libre: 0105). Cierre: `046-*/cierre.md` |
| 047-credencial-ilegible | B | hecha | — | Credencial que el worker no puede descifrar: sin reintentos, motivo `credencial_ilegible` (hoy sale como «SUNAT no responde»). Migración 0105 (siguiente libre: 0106). Cierre: `047-*/cierre.md` |
| 048-despliegue | C | en curso | T7 | Despliegue de la v0.1 en el VPS compartido con AquaGestión (Docker Compose, Caddy con `import`, WinSCP). T1–T6 hechas y probadas en local; falta la corrida de GitHub Actions y la instalación guiada (T9). Fix: `zod` del worker pasa a `dependencies`. Detalle: `048-*/resultados.md`
| 049-sire-real-vps | C | en curso | — | Lectura real del SIRE en el VPS para casos reales (sin enviar): red con salida solo para el worker, `probar-sunat` y `activar-sire-real`. Solo configuración. Pendiente: CA-4 y CA-5 en el VPS. Detalle: `049-*/spec.md` |
| 050-sol-envio-vps | C | en curso | — | SOL real (clave y buzón) y envío a SUNAT listos en el VPS y apagados por defecto: imagen con Chromium+Xvfb, `worker-sol`, `activar-sol-real` y `activar-envio`. La «puerta» del buzón es una acción humana (acta). Pendiente: CA-3 en el CI y CA-4 a CA-6 en el VPS. Detalle: `050-*/spec.md` |
| 051-ruc-real | B | borrador | — | Consulta RUC real con el padrón reducido de SUNAT; CIIU del cliente a mano o de pago (P-1, P-2 del usuario). Hasta entonces la razón social se escribe a mano. Detalle: `051-*/spec.md` |
| 052-puerta-ajustes | A | hecha | — | Prueba `puerta`: mide los mensajes que el visor intenta abrir (no el más reciente), contador de Notificaciones `no_visto` y 16/19 en Mensajes (SOL oculta Mensajes vencidos). `puerta` real espera un mensaje nuevo; `SOL_PUERTA_BUZON` sin fijar. Cierre: `052-*/cierre.md` |
| 075-buzon-lectura-completa | A | hecha | — | Revisión final aprobada con observaciones (O-1: guía 14 a corregir). Migraciones 0118–0119 (siguiente libre: 0120). H-075-1 abierto. Detalle: `075-*/cierre.md` |
| 044-importar-archivo-sire | A | hecha | — | Mergeada en `main` (6586a1e, PR #15). Paquete `sire-archivo`; importar TXT/ZIP real en ventas y compras. Migraciones 0098–0099 (siguiente libre: 0100). Detalle: `044-*/cierre.md` |
| 053-tasas-igv | A | hecha | — | Mergeada en `main` (b38589b, PR #34). Sin migraciones. Al desplegar: backend y worker juntos y «Volver a evaluar». Pendiente del contador: inicio del 10 % (D-8). Detalle: `053-*/cierre.md` |
| 054-xml-cpe | A | borrador | T0 | XML real por la API `consultacpe`, no documentada. Bloqueada por T0: prueba del usuario en Postman. Detalle: `054-*/spec.md` |
| 072-montos-usd-soles | A | en curso | — | Corte 1 en `main` (58fcb93, PR #35): compras en soles. Corte 2 (ventas): P-1 decidida, en soles; en dos entregas: A (compras) en `main` (69fd87de, PR #45); B (ventas) en curso. B no se fusiona sin V0 «en soles» (usuario). Detalle: `072-*/plan-corte2.md`. Migración 0113 (siguiente libre: 0117). Detalle: `072-*/cierre.md` |
| 058-grilla-compras | A | hecha | — | En `main`: 058a (3bdb267, PR #36) y 058b (725b4129, PR #40): corregir fecha y TC, migración 0114. Revisar el primer envío real con una compra corregida. Detalle: `058-*/cierre.md` |
| 059-ventas-corregir-excluir-exportar | A | hecha | — | 059a en `main` (69104d75, PR #39). 059b en `main` (f1bf4f4e, PR #41), con migración 0115 (`venta_version`). Detalle: `059-*/cierre.md` |
| 060-exportaciones-ivap-descuentos | A | en curso | — | Spec aprobada, P-1 a P-8 decididas. 060a en `main` (ef8a79d2, PR #44). Migración 0116 (siguiente libre: 0117). 060b (prorrata) espera el corte 2 de la 072. Detalle: `060-*/cierre.md` |
| 073-correcciones-contador | A | pendiente | — | Ficha en la hoja de ruta. Va después de la 060b |
| 074-comparar-emitido | A | pendiente | — | Ficha en la hoja de ruta. Depende de la 055 |
| 055 a 057 y 061 a 071 | — | pendiente | — | Requerimientos del contador, con orden y ficha por spec: [HOJA-DE-RUTA.md](HOJA-DE-RUTA.md) |

## Hallazgos adversariales abiertos

Los cerrados están en [HALLAZGOS.md](HALLAZGOS.md).

- [075] H-075-1 · baja · abierto — backend y worker comparten el login `contapp_app`, miembro de `contapp_backend` y `contapp_worker` con SET: el worker podría `SET LOCAL ROLE contapp_backend` y activar la casilla «Activar buzón» (la guarda de 0118/0119 confía en `current_user`). Requiere separar los logins (arquitectura de roles de 0002). Prueba `it.fails` en `packages/db/src/buzon/lectura-completa-075r2.adv.spec.ts`. → `075-*/cierre.md`
- [prorrata] posible 500 si el IGV de compras del mes pasa de 12 enteros (`compras/resumen.service.ts`, `igvVigente`). Visto en el código, sin reproducir.
- [060] A-3 · a la espera de una propuesta real — un «-» en «Nro Final (Rango)» se rechaza como rango (antes también se rechazaba).
- [072] H-A4-1 · media · corregido (7d6f0143) — `reglas/r-icb.ts:24,66`: con XML en USD convertido, si «otros tributos» trae el ICBPER un céntimo por debajo (1.87 frente a 1.88), R-ICB lo saca de otra columna y queda dos veces. A5.
- [072] H-A4-2 · baja · corregido (7d6f0143) — `reglas/r-isc.ts:44`: con el ISC convertido un céntimo por encima de la base, R-ISC queda sin sugerencia. A5.
- [072] H-A6-1 · media-alta · corregido (e5563aeb) — `components/compras/lupa-compra.tsx`: tras subir el XML sin cerrar la lupa, la confirmación mostraba la sugerencia anterior. A6.
- [072] H-B9-1 · media-baja · corregido (a05e0a9c) — `packages/db/src/ventas/lectura.ts:107`: una convertida y luego corregida a los mismos números de sus dólares sale sin «corregida». B10.
- [072] H-B9-2 · baja · corregido (a05e0a9c) — `ventas/exportar.service.ts:56`: el Excel supone P-1 fuera de `monedaDeMontosVenta`. B10. Si V0 dice «en dólares», revisar también `estadoMontos` y el rótulo de la grilla.
- [072] H-B9-3 · baja · corregido (a05e0a9c) — `ventas/correccion.service.ts:155`: «Ya están en soles» en una agregada con total descuadrado da 500. B10.
- [035] H-B11-1 · media-baja · corregido (638b8d1a) — `components/ventas/cruce-sol.tsx:226`: la lista de faltantes repite filas tras agregar o quitar (clave repetida); se arregla al recargar. Anterior a la 072. Queda: un comprobante que SOL trae por dos fuentes cuenta y se lista dos veces en faltantes y anulados (`cruce-ventas/cruce.ts` solo unifica las excluidas); decidir aparte.
- [035] H-B11-2 · baja · abierto — «Agregar» desde el cruce SOL no rellena el nombre del cliente; sin él, una factura bloquea el archivo hasta completarlo en «Datos SUNAT». Fuera de la 072.
- [037] H-5 · baja · aceptado — `packages/storage/src/local.ts`: la purga no es atómica entre comprobar el padre y el `rename`. Límite aceptado por el usuario: requisito de despliegue en `037-*/spec.md` («Límites aceptados»). Caracterización R2-S1: `packages/storage/src/purga-r2.adv.spec.ts`.

## Decisiones pendientes del usuario

- [054] T0: la prueba en Postman (`tools/sire-postman/README.md`).
- [055 a 074] D-4, D-6, D-8, D-13 y D-14 de [HOJA-DE-RUTA.md](HOJA-DE-RUTA.md) siguen abiertas; el resto lo respondió el contador (2026-12-25).

## Notas para specs futuras

No son decisiones tomadas ni pendientes del usuario: cada spec las resuelve al planificarse. Hasta 2 líneas por nota; `→` apunta a su texto completo (`cierre.md` de la spec de origen o `HALLAZGOS.md#notas-movidas`), donde también están las ya resueltas.

- [lint] Consultas en repositorios de `packages/db`; el lint también veta `sql` vía `import * as` de `drizzle-orm` (resuelto en 007a T10). → `007a-*/cierre.md`
- [infra] Restringir con `pg_hba` que `contapp_app` no entre a otras bases del clúster (hoy `postgres` conserva `CONNECT` y `TEMP` para PUBLIC).
- [003] Heredar el permiso por columnas de `credencial` (D3).
- [004/005] El backend nunca importa `@contapp/crypto/descifrado`. El lint lo vigila de forma heurística; la barrera real es la migración `0006`.
- [despliegue] Un adaptador KMS/Vault debe implementar `huellaPublica` (opcional) o fallar cerrado en producción; fuera del monorepo, rutas de llaves absolutas. → `HALLAZGOS.md#notas-movidas`
- [011/013] El lint contra `number` solo cubre `dinero/` y `comprobante/`: con montos en otra carpeta, ampliar su `files`. → `HALLAZGOS.md#notas-movidas`
- [013] 010 no trae las columnas de ventas (D4); 013 reutiliza `Money` y un `verificarCuadre` genérico. → `010-*/cierre.md`
- [004] Límites aceptados (O-2): re-hash simultáneo → 401 en el 2.º login; misma cookie + cambio de contraseña → posible 500. → `004-*/cierre.md`
- [007b y siguientes] Escrituras sobre `membresia`, `cliente` o `asignacion`: `filtroAlcance`, `ClienteScopeGuard` y el orden de bloqueo de 005. → `005-*/cierre.md`
- [despliegue] PostgreSQL de producción con colación ICU `und-x-icu`: la migración 0016 falla si falta. El CI (`postgres:17`, run 40524156972) la confirma.
- [despliegue] Riesgo bajo aceptado: Node 24 (Unicode 16) vs ICU de PostgreSQL: la BD puede rechazar letras muy nuevas. → `HALLAZGOS.md#notas-movidas`
- [005] Riesgo bajo aceptado: se rechazan ZWJ/ZWNJ en nombres de invitación (persa, índicos, emojis); no afecta al español. → `005-*/cierre.md`
- [005] Riesgo bajo aceptado: `invitacion_vigente` lee la membresía del invitador sin bloqueo. → `005-*/cierre.md`
- [siguientes] Próxima migración libre: 0117 (la 060a usa la 0116; la 059b usa la 0115; la 072 usa la 0113 y la 058b, la 0114); rangos usados por cada spec hasta 021. → `HALLAZGOS.md#notas-movidas`
- [permisos] Si se separan `clientes.crear` y `clientes.asignar`, revisar `POST /clientes` con `responsableId` y el select de responsable. → `HALLAZGOS.md#notas-movidas`
- [RF-005/006] Un plan asignado a un estudio en Prueba lo deja en `prueba` (decisión 2026-11-03): resolver antes de aplicar vencimientos. → `HALLAZGOS.md#notas-movidas`
- [R3] El Dueño aún no cambia de plan por su cuenta (RF-005); lo hace el super-admin.
- [despliegue] `db:plataforma-alta` lee la lista de contraseñas comunes de `apps/backend` por ruta relativa: correrlo desde un checkout completo. → `HALLAZGOS.md#notas-movidas`
- [006] D4 de la spec dice `FOR UPDATE`; prevalece el bloqueo advisory `plan.cupo:<tenant>` de `plan.md` (ratificado en T15).
- [pruebas] `seed-r2b.adv.spec.ts:29` falló una vez en local (¿timeout del `import` en frío?): si reaparece en CI, subir su timeout. → `HALLAZGOS.md#notas-movidas`
- [004] Precisa D3 (inactividad de 2 h): el stream de trabajos no renueva la sesión; las demás rutas sí (008 D22). → `008-*/cierre.md`
- [007b] Tras cambiar la clave SOL, los trabajos SIRE se cancelan (`credencial_invalida`) hasta verificar de nuevo la credencial (008 D23). → `008-*/cierre.md`
- [real] `SireAuth` real: si distingue la causa (`invalid_client` → `sire_api`; usuario o clave → `sol`), `ErrorCredencial` la indica (008 D23). → `008-*/cierre.md`
- [despliegue] NTP en los hosts de PostgreSQL y Redis: cupos, locks y reconciliador usan `TIME` de Redis. → `HALLAZGOS.md#notas-movidas`
- [despliegue] Límites por proceso: 3 streams SSE por sesión y un token SIRE en caché por worker. → `HALLAZGOS.md#notas-movidas`
- [despliegue] Redis gestionado: confirmar que admite BullMQ 6.5 (scripts Lua), `TIME` y pub/sub (`eventos:{tenantId}`) antes de usarlo.
- [006 y siguientes] El reconciliador solo ve los 100 `ejecutando` más nuevos: si `concurrencia_tenant` suma ≥ 100, paginar. → `HALLAZGOS.md#notas-movidas`
- [014] Pasar el mismo entorno al aplicar, re-evaluar la fila tras cada aplicación y tratar `SugerenciaObsoletaError` y `requiere_dato` como «revisar de nuevo». → `HALLAZGOS.md#notas-movidas`
- [013] La correlatividad (boleta 291, RF-053) va en `packages/domain/src/correlatividad/` y debe ampliar el lint de `number` si maneja montos.
- [diferido] Caso real USD sin cifras: agregarlo en `tests/casos-reales/`; si contradice D7 de 010, reabrir con el usuario. → `010-*/cierre.md`
- [R2] R-GP completo (RF-116 a RF-118), R-HIS y catálogo de proveedores ISC (hoy es dato del contexto).
- [real] Cola `xml` en R1: ~2 trabajos/s por estudio (decisión 2026-11-04, 007b D-3); revisarla con la consulta RUC real. → `007b-*/cierre.md`
- [dependencias] 007b agregó `fast-xml-parser` 5.11.2 y `fflate` al backend, con el override `is-unsafe: 2.0.2` en `pnpm-workspace.yaml`.
- [despliegue] Worker en producción exige `PERMITIR_ADAPTADORES_MOCK=1` sin adaptadores reales; el despliegue debe exigir `NODE_ENV=production` (009 D15). → `009-*/cierre.md`
- [pruebas] `CI=true pnpm ci:cierre` borra los trabajos vivos de la base de `MIGRATIONS_DATABASE_URL`: no usarlo con datos (009 D20). → `009-*/cierre.md`
- [real] Fixtures de 009: RUC de prueba no contrastados con SUNAT; tarifa ICBPER de 0.50 no fijada en `docs/`. → `009-*/cierre.md`
- [014] Mapear `tipoCambio: null` en las filas PEN (si no, bloquean) y quitar una fila agregada que luego se descarta. → `HALLAZGOS.md#notas-movidas`
- [013/oficial] La versión oficial del formato (o 013) debe rechazar `tipo: "ruc"` en los campos de texto de la fila distintos del documento del proveedor (012 D23).
- [oficial] Con el anexo de SUNAT y un archivo aceptado, revisar D18, D24, D14 y D17 del formato provisional. → `HALLAZGOS.md#notas-movidas`
- [proceso] Las pruebas de las tareas de corrección (`correcciones-*.spec.ts`) las escribe el tester, no el backend (nota de la revisión de 012).
- [014] Persistidor común (plan de 013): `PersistidorLibro` + `aplicarComplemento`; reutilizar `claveNormalizada` y `planificarComplemento`. → `013-*/cierre.md`
- [oficial] Sustituir `LAYOUT_VENTAS_PROVISIONAL` y el RVIE `oficial: false`; `validarFilaVenta` no valida fecha ni tipos (013 D25). → `013-*/cierre.md`
- [pruebas] adv-l2/l3/c4 (013 T22a) sensibles a la carga (`retry: 2`, 3 s); si fallan en CI, valorar `turbo run test --concurrency=2`. → `013-*/cierre.md`
- [013] Revisión T22: `leerFilasVentas` sin tope de filas tras D19; el worker no revisa si el cliente se archivó tras encolar. → `013-*/cierre.md`
- [015] Deshacer responde 409 `fila_cambiada` con ids: la grilla debe mostrarlas (014 DU-26); vista previa con `POST …/calcular` (DU-10). → `014-*/cierre.md`
- [lupa de ventas] Hecha en 034. Falta «Agregar venta desde XML» (RF-055): spec aparte de nivel B tras 034; la lupa de ventas no ofrece acciones de fila (034 P-3). → `034-*/cierre.md`
- [real] `RealXmlProvider` (rutas SOL «E…»/«F…», credencial y canal propios, 016 P-7); `documento_xml_obtencion` queda en `no_encontrado` tras subir. → `016-*/cierre.md`
- [R2] PDF, «Recordar para este proveedor», R-HIS (016 P-8). Firma y CDR sin fuente en R1.
- [mantenimiento] El trigger `compra_version_worker_acotado` (0038) reconoce la compra nueva por `xmin`: dentro de un `SAVEPOINT` falla cerrado (42501). → `HALLAZGOS.md#notas-movidas`
- [despliegue] `XML_SIMULADO_EN_REGLAS=0` en producción (es el valor por defecto) y adaptador S3 de `StorageProvider`.
- [pruebas] Las limpiezas de soporte deben borrar las tablas de 013, 014 y 016 antes del estudio, o `planes.spec.ts` falla (016). → `016-*/cierre.md`
- [mantenimiento] Unificar el escritor xlsx de compras (`escritor-xlsx.ts`) con la plantilla de 007b cuando haga falta un segundo Excel. → `HALLAZGOS.md#notas-movidas`
- [oficial] RVIE oficial: sustituir formato provisional y nombres de archivo; revisar 012 D14/D17/D18/D24; D7 si trae razón social (012b T25). → `012b-*/cierre.md`
- [013] 012b amplió 013: `venta_periodo` (toda escritura crea la fila `abierto` y la bloquea) y `venta_exclusion`. → `012b-*/cierre.md`
- [refactor] Lógica de desborde duplicada en backend (`archivos/desborde.ts`) y worker (`desborde-resumen.ts`): moverla a `packages/domain/src/archivos`. → `HALLAZGOS.md#notas-movidas`
- [frontend] Abierto (012b): desborde de 27 px a 390 px por «Usuarios» en el menú superior. → `012b-*/cierre.md`
- [pruebas] Pruebas del worker que encolan con `encolarGenerar` dejan `job_registro` en `en_cola` (el reconciliador los adopta): cancelarlos en `afterEach`. → `HALLAZGOS.md#notas-movidas`
- [mantenimiento] Purga de auditoría > 5 años (017 D-7, RNF-021): R1 no purga; spec de retención antes de 2031. → `017-*/cierre.md`
- [R2] De 017: filtros e historial por cliente (HU-39) quedaron cubiertos por 031; la exportación de auditoría sigue fuera. Pendientes: correo configurable y de avisos (RF-161/162, cola `notificaciones`); aviso de buzón crítico. → `031-*/cierre.md`
- [mantenimiento] Un trabajo encolado con Redis caído solo lo repone el reconciliador (≤ 30 s); límite aceptado por el usuario (018 T11c). → `018-*/cierre.md`
- [pruebas] `tests/e2e/flujos/lupa.e2e.ts:305` («XML no disponible») falló una vez sin traza antes de T11e; si reaparece en CI, abrir defecto con traza.
- [usuario] Configurar en la protección de `main` el check requerido «E2E de R1 (Playwright, Chromium y Mailpit)» (018 P-1).
- [pruebas] La BD local `contapp` con residuo de corridas viejas rompe ~17 pruebas de aislamiento: recrearla (migrar y sembrar) (020 T9). → `020-*/cierre.md`
- [pruebas] No correr varias suites completas contra una sola BD (se contaminan): el CI corre en serie; para carga, BD propias (020 T9). → `020-*/cierre.md`
- [frontend] «Verificando…» de credenciales es estado local (020 T4): si una «Inválida» vuelve a fallar, sondea hasta 120 s. → `020-*/cierre.md`
- [oficial] Nombre de descarga `_vN` en versiones anteriores del archivo (020 P-6): revisarlo cuando llegue el formato oficial de SUNAT.
- [pruebas] Pruebas de tiempo en BD reutilizada se degradan (10,8 s vs 1,2 s): medir en BD nueva o tras `ANALYZE` (022 T13). → `022-*/cierre.md`
- [mantenimiento] `escribirVersiones` (022 T9) solapa `evaluar` con las escrituras: correcto solo mientras `Evaluar` no lea de la BD. → `022-*/cierre.md`
- [rendimiento] Aceptado por el usuario (022): Ctrl+Z de la masiva ~1,4 s y archivo de compras de 20.000 filas ~2,4 s. → `022-*/cierre.md`
- [frontend] Vistos en 021 T23: «Historial» no cierra con Esc; «Según historial» no quita la fila corregida; periodo futuro da 400. → `021-*/cierre.md`
- [rendimiento] El trigger `compra_version_worker_acotado` (0038) se vuelve lento en una BD reutilizada (~0,9 s → ~3 s; 021 T25c). → `021-*/cierre.md`
- [033] Las confirmaciones de 021 (`regla_confirmacion`, 0049) son solo inserción, RUC 20 y con el aporte encendido; ninguna ruta las lee aún.
- [frontend] De 038 a 390 px: historial de compra desplaza 37 px sin pista; nombres largos truncados; áreas táctiles de ventas solapadas 8 px. → `038-*/cierre.md`
- [dependencias] Overrides de 040 en `pnpm-workspace.yaml` (fast-xml-builder, @nestjs/platform-express): revisarlos en la próxima actualización de dependencias. → `040-*/cierre.md`
- [029] Aceptado: las funciones previas a 029 (plan, gnd, suscripcion_asignar, invitación y registro) aceptan una sesión pendiente; el guard HTTP las cubre.
- [029] El token de invitación/registro vive solo en memoria (005 D15): quien debe enrolar TOTP reabre el enlace después. → `029-*/cierre.md`
- [031] El enlace «Historial» de la auditoría usa `clientes.ver` (no hay permiso de compras separado; si se quisiera, spec aparte que cambie el catálogo de 005/030). → `031-*/cierre.md`
- [031] `public.auditoria_ms` es LEAKPROOF: revisar si se redefine o se extiende. → `031-*/cierre.md`
- [real] Notas de débito sin verificar con datos reales (P-5). → `041-*/cierre.md`
- [real] SIRE 5.51: `codProceso` 70 y `codMoneda` obligatorio sin efecto de filtro (una sola solicitud). → `041-*/cierre.md`
- [041] El tope de 24 h de `expires_in` no está en la spec de 041: debe fijarlo la del token (008). → `041-*/cierre.md`
- [041] 256 MiB acumulados de TXT se vuelven objetos fila que ocupan varias veces ese tamaño: vigilar el heap del worker. → `041-*/cierre.md`
- [pruebas] `obtener-xml-027.int` y `cruzar-emitidos.int` ya usan `dbEstado.envolventes` (antes fallaban por una transacción ajena del worker). Quedan 13 sitios que aún leen `dbEstado.abiertas` en una foto, con el mismo riesgo (`grep -rn "=> [wp].dbEstado.abiertas" apps/worker`). → `041-*/cierre.md`
- [pruebas] La prueba de rendimiento de 027 (CA-15) pasó a `test:rendimiento` de domain, paso en serie de la CI (inestable dentro de `turbo test`; decisión del usuario 2026-11-28).
- [035] SOL real de emitidos sin contrastar: confirmar que lista boletas una a una y qué montos entrega; hoy solo mock. → `035-*/cierre.md`
- [033] CI no mide la cobertura por archivo de `packages/db/src/catalogo/**` ni de `shared/plataforma/catalogo.ts` (resultados T20). → `033-*/cierre.md`
- [033] CA-10 (rendimiento del worker, razón ≤ 1,2×) dio 1,22 una vez bajo carga en la suite completa. → `033-*/cierre.md`
- [033] `plan_editar` audita una fila por estudio suscrito y NO guarda el precio (R-2 aceptado). → `033-*/cierre.md`
- [033] Las filas `plataforma.*` se ven en la auditoría del estudio con el usuario_id del super-admin, sin nombre (R-3; spec futura de auditoría). → `033-*/cierre.md`
- [036] El «último uso» cuenta `sesion.ingreso` con la hora del login y excluye trabajos del sistema; el CI no mide el frontend. → `036-*/cierre.md`
- [037] Borrar el estudio completo va en una spec propia con RF nuevo (027 y 028 lo esperaban de 037). → `037-*/spec.md`
- [pruebas] `compras-existentes-022.spec.ts` CA-7: la razón ya no usa el reloj, cuenta filas del plan (usuario 2026-12-22). Abierto: sus topes de 1,0 s también corren en `cobertura:db`, que no fija `CONTAPP_COBERTURA`. → `022-*/plan.md` desvío 14
- [035] `faltantes` (y `anulados`) puede repetir un comprobante que SOL liste dos veces (sin comprobar que SOL lo haga; el mock repite B001-291/B001-00000291). `excluidas` ya cuenta una vez (059a T6). → `035-*/cierre.md`
- [033] El historial del catálogo muestra claves crudas en snake_case (`razon_social`) → `033-*/cierre.md`
- [037] Rendimiento: `gnd_ciiu_guardar` busca en `compra.doc_numero` (sin índice) cuando el estudio tiene eliminaciones y el RUC no está en caché. Proponer índice `compra(tenant_id, doc_numero)` si hace falta; no urgente. → `037-*/cierre.md`
- [043/5.37] Excluidos del RCE (5.37): encabezado de 80 columnas y filas de 41 celdas; una spec que los use debe aceptar filas cortas y fijar plazo máximo. → `043-*/cierre.md`
- [043/export] Una columna opcional renombrada queda vacía en silencio (aceptado 2026-12-07): candidata a aviso de «columna opcional ausente». → `043-*/cierre.md`
- [043/oficial] Sin confirmar en el PVSIRE: puntos [B] 6 (boleta USD sin cliente) y 9 (valores reales del export, con la prueba de contrato de 041). → `043-*/cierre.md`
- [034] Prueba intermitente `apps/frontend/components/compras/estado-xml.pendiente.spec.tsx:73`: tumbó el CI de 08c6206a; parece que mira `aborted` sin `waitFor`. → `059-*/resultados.md` R-2
- [043] El bloqueo por falta de documento muestra «El campo docContraparte es obligatorio», con el nombre interno (compras y ventas; `oficial.ts:116` y `:119`). → `059-*/resultados.md` R-6
- [053] En noviembre de 2027, revisar la tasa especial de IGV: SUNAT solo publica hasta 2027. → `053-*/spec.md` P-4
- [072] Una compra en otra moneda, o en USD sin tipo de cambio, hace fallar toda la descarga del SIRE (se mantiene). → `072-*/cierre.md`
- [072] El texto «Se deshizo la operación (1 compras).» es preexistente: el plural no concuerda con 1 (`apps/frontend/lib/compras.ts`). → `072-*/cierre.md`
- [frontend] `fechaCorta` (`apps/frontend/lib/fechas.ts:31`) escribe «5/1/2027» y el previo, «05/01/2027» (la prueba `fechas.spec.ts:27` lo fija). Anterior a la 058b: unificar con ceros. → `058-*/resultados.md` B12
- [012b] El previo de un periodo posterior al mes en curso dice «Revisa los datos: la solicitud no es válida.» sin el motivo (`apps/backend/src/modules/archivos/periodo.ts:17`). Anterior a la 058b: darle un código y un texto propios. → `058-*/resultados.md` B12
