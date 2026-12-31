# Spec 075 · Verificación (T15)

Fecha: 2026-12-31 · rama `spec/075-constancia-buzon` · código de producción verificado: `97992e2f` (incluye la 2.ª ronda adversarial).

Rutas abreviadas: `W` = `apps/worker/src/trabajos/procesadores`, `SS` = `packages/sunat-sol/src`, `DB` = `packages/db/src/buzon`,
`BE` = `apps/backend/src/modules/buzon`, `SH` = `packages/shared/src`, `FE` = `apps/frontend/components`.

## Criterios de aceptación

| CA | Evidencia (archivo:línea) | Cumplido |
|---|---|---|
| CA-1 casilla apagada por omisión, todo como 046 | `DB/lectura-completa.spec.ts:141` · `BE/lectura-completa.spec.ts:255` (409) · `W/revisar-buzon-075.spec.ts:432` · `W/revisar-buzon-075.int.spec.ts:85` (BD real) | Sí |
| CA-2 permiso, casilla deshabilitada, RLS | `BE/lectura-completa.spec.ts:155` · `FE/clientes/activar-buzon.spec.tsx:100` · `DB/lectura-completa.spec.ts:309,346` · `apps/backend/src/aislamiento/hu40-api.int.spec.ts` (caso `PUT .../buzon/lectura-completa`) | Sí |
| CA-3 confirmación y auditoría antes/después | `BE/lectura-completa.spec.ts:171` · `SH/buzon/autorizacion.spec.ts:29` · `FE/clientes/activar-buzon.spec.tsx:49,66` · `DB/lectura-completa.spec.ts:266` | Sí |
| CA-4 hasta 10 en un solo ingreso, con contenido y leídos | `W/revisar-buzon-075.spec.ts:316,351` · `SS/buzon-lectura-completa-075.spec.ts:84,156` (SOL falso, `sesionesCreadas` 1) · `W/revisar-buzon-075.int.spec.ts:93` (BD real: 10 y luego 2) | Sí (falta SUNAT real) |
| CA-5 casilla apagada entre encolar y ejecutar | `W/abrir-mensaje-075.spec.ts:99` · durante el lote: `W/revisar-buzon-075.spec.ts:463` | Sí |
| CA-6 el adaptador no abre sin autorización (`marcadosLeido` 0) | `SS/buzon-lectura-completa-075.spec.ts:45,61` · `SS/buzon-lectura-completa-075.adv.spec.ts:46,64` · `SS/no-disponible-075.spec.ts:48` | Sí |
| CA-7 constancia legible; otro JSON, aviso; texto, igual | `SH/buzon/presentar.spec.ts:39,52,77,91` · `FE/buzon/detalle-mensaje-075.spec.tsx:29,46` | Sí |
| CA-8 JSON hostil | `SH/buzon/presentar.spec.ts:104-155` · `SH/buzon/presentar-075.adv.spec.ts:11-51` · `FE/buzon/detalle-mensaje-075.spec.tsx:52` | Sí |
| CA-9 sin clave SOL ni contenido en logs ni respuestas | `W/revisar-buzon-075.spec.ts:630` · `W/abrir-mensaje.int.spec.ts:674` · `W/revisar-buzon.int.spec.ts:692` | Sí |
| CA-10 revisión adversarial de la autorización | rondas 1 (`47b871da` → `8b80ceea`) y 2 (`5eb2a4ac` → `97992e2f`); `*075*.adv.spec.ts` y `*075r2*.adv.spec.ts` en verde. No existe `resultados.md` con las severidades (T13) | Sí (acta pendiente) |
| Caso real: constancia de resolución coactiva (valores sintéticos) | `SH/buzon/presentar.spec.ts:39` | Sí |

## Corridas
PostgreSQL 16 y Redis temporales; `db:migrate` dos veces y `db:seed`; Node 22 (el repo pide 24).

| Suite | Resultado |
|---|---|
| unit shared / db / sunat-sol / sunat / domain | 5687 / 2847 (+1 fallo esperado) / 611 / 1531 / 5491 (+3 todo), en verde |
| unit worker / backend / frontend | 1101 / 1982 / 2903, en verde |
| int worker (`test:int`) | 1120 en verde |
| int backend completa | 6295 en verde y 8 en rojo por inventarios viejos; corregidos, buzón + clientes + acceso + HU-40: 1837 en verde (+1 fallo esperado) |
| aislamiento | 5636 en verde; 1 rojo conocido de PG16 (`credencial-r1a.adv.spec.ts`, MERGE ... RETURNING) |
| typecheck / lint | 24/24 y 14/14 |

Inventarios de pruebas actualizados (sin cambiar su intención; ningún cambio de producción): ruta `PUT` nueva (`revisar.int`, `hu40-api.int`,
`roles.permisos.int`), `lecturaBuzon` en la ficha (`clientes.int`, `clientes-crud.int`), permiso 26.º (`permisos.int`, `roles.asignacion.int`,
`roles.crud.int`, `test/soporte-roles.ts`). Prueba nueva: `W/revisar-buzon-075.int.spec.ts`.

500 al guardar credenciales: es de entorno. Sin `KEY_PROVIDER` en el proceso, `credenciales.int.spec.ts` da 17 fallos (500); con
`KEY_PROVIDER=mock`, 47/47. Con `mock` la llave sale de `packages/crypto/fixtures/mock-kek`, así que `KEK_*_PATH` y `secrets/` no intervienen
(solo con `KEY_PROVIDER=local`).

## Queda para la prueba manual del usuario (SUNAT real, con un cliente autorizado)
Antes: `pnpm db:migrate` (0118 y 0119), build, y `SOL_PORTAL=playwright` igual en backend y worker (en desarrollo, el RUC en `SOL_RUCS_PERMITIDOS`).

1. Casilla apagada: abrir un no leído responde «no leído» y en SOL sigue no leído.
2. Activar la casilla (ver el texto de confirmación, «Activado por X el ...» y la auditoría) y revisar el buzón: como mucho 10 mensajes, los
   más recientes, con contenido; en SOL quedan leídos; un solo ingreso y un solo «Salir».
3. Segunda revisión: trae los siguientes. Los críticos siguen avisando.
4. «Abrir en SUNAT» de un no leído funciona; las constancias ya guardadas se ven como texto.
5. Desactivar: vuelve la regla anterior.

Sin comprobar contra SUNAT real: varias aperturas seguidas en una sesión, la duración de la revisión frente a sus límites de tiempo y el
valor de `updateLeido`. Un mensaje cuya apertura automática falle no se reintenta solo hasta pasadas 24 h.
