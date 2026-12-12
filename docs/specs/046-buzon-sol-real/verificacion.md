# 046 · Verificación de criterios de aceptación (T12)

Rol tester, 2026-12-09, rama `spec/046-buzon-sol-real` (HEAD `80717c03`). Sin cambios de producción ni pruebas nuevas: la evidencia existente alcanza para cada CA. Entorno: PostgreSQL 16 y Redis locales (db:migrate ×2 y seed), apagados al terminar.

## Resultado por criterio

| CA | Evidencia | Estado |
|---|---|---|
| CA-1 selección y puerta | `apps/worker/src/adaptadores/adaptadores-046.spec.ts:75` (playwright fuera de producción: `PlaywrightSolPortal` sobre el pool, `SolAuth` real), `:97` y `:106` (producción con puerta válida; sin ella o inválida: `SolPortalNoDisponible`, buzón `no_disponible`, `SolAuth` real, `crearAdaptadores` no lanza, un aviso que nombra la variable sin su valor), `:170` (mock por omisión). 621: `adaptadores-045.spec.ts:112`; emitidos: `trabajos/iniciar-045.spec.ts:261`. Suites de 023, 024 y 045 verdes (worker 871, backend 1 741, db 2 703, `sunat` 1 023). | cumplido |
| CA-2 fuente JSON | `packages/sunat-sol/src/buzon-listado.spec.ts:44` (metadatos del JSON, orden descendente, nada del DOM), `:74`, `:85`, `:93`, `:102` | cumplido |
| CA-3 no marca (RF-126) | `buzon-listado.spec.ts:229` (10 capturas con paginación completa: 0 detalles, `gendoc`, `bajarArchivo`, alertas y POST; no leídos intactos); `buzon-guardas.spec.ts:59/75/102` (lista blanca del visor); `buzon-p1*.adv.spec.ts` (29 ataques, incluida la ronda 2). Contrato contra el SOL falso (`listar`): `marcadosLeido 0`, `postsVisor 0`, `rutasInesperadas 0`. | cumplido |
| CA-4 paginación y tope | `buzon-listado.spec.ts:147` (450 en tres llamadas), `:157` (≤ 200), `:166`, `:174` (tope de páginas), `:188`, `:200` y `:216` (llegadas a mitad, solapamiento), `:85` (vacío, `siguiente = null`); `buzon-cursor.spec.ts:47/64/82/114` | cumplido |
| CA-5 idempotencia | `buzon-listado.spec.ts:122/138` (portal); `apps/worker/src/trabajos/procesadores/revisar-buzon.int.spec.ts:384` (repetir la captura no duplica: solo cambian leído en SUNAT y última captura) y `:337` (450 mensajes en tres capturas, con BD); «Atendido» no se toca: `packages/db/src/buzon/escritura.ts:48` inserta con `on conflict … do nothing` y el estado propio vive aparte (024) | cumplido |
| CA-6 JSON hostil | `buzon-json.spec.ts:68/98/110/120` (`formato` sin reintento, `__proto__`, tipos, código fuera de patrón, nada guardado), `:134` (fecha ilegible, U-1 de 023); `buzon-p1-r2.adv.spec.ts` R3 (código no canónico) | cumplido |
| CA-7 sesión | `buzon-sesion.spec.ts:108` (4 páginas = un login y un «Salir»), `:124/133/148/156/167`, `:176` (dos clientes sin sesión compartida); `revisar-buzon-046.spec.ts:95-190` y `abrir-mensaje-046.spec.ts:79-151` (`cerrarSesion` en `finally`, también con fallo) | cumplido |
| CA-8 `obtenerMensaje` (P-1 b) | `buzon-obtener.spec.ts:67/90/109/125/140` (leído: texto, adjuntos con topes, `marcaLeido = false`), `:152/170` (permiso de una vez por `codMensaje`), `:185/206/221/231` (no leído → `no_leido` sin ningún pedido); `buzon-p1*.adv.spec.ts` (H1–H4, R2-H1/H2); backend `solicitud-no-leido.spec.ts` (409 `no_leido`) | cumplido |
| CA-9 errores | `buzon-sesion.spec.ts:214` (`perfil_insuficiente`), `:235` (`pantalla_desconocida`), `:258` (visor sin respuesta, `ErrorTransitorio`), `:273` (O-5, intermedia a 500/1 500/3 000 ms, sin alerta falsa) | cumplido |
| CA-10 ventana | `packages/domain/src/buzon/programacion.ventana.spec.ts:93/105/185/203` (1 000 clientes en [00:00, 06:00), repartidos, cambio en caliente, rangos); `tests/aislamiento/buzon-ventana.spec.ts:28/59/92/132` (CHECK de la BD rechaza fuera de rango; cambio en BD sin reiniciar); `apps/worker/.../programar-buzon.int.spec.ts:189` (CA-1 de 023 adaptado) | cumplido |
| CA-11 número de documento | `packages/domain/src/buzon/numero-documento.spec.ts:16` (tabla común de asuntos); `tests/aislamiento/buzon-numero-documento.spec.ts:160` (SQL = dominio) y `...-r2.adv.spec.ts` (20 000 asuntos); `packages/db/src/buzon/numero-documento.int.spec.ts:107/171/198`; backend `bandeja-numero.spec.ts` y `bandeja-numero.int.spec.ts:74-154` (filtro, alcance de 024, otro estudio); frontend `lib/buzon-046.spec.ts` y `components/buzon/lista-mensajes.spec.tsx` | cumplido |
| CA-12 secretos | `buzon-json.spec.ts:149`, `buzon-obtener.spec.ts:274`, `secretos*.spec.ts` de `sunat-sol`; worker `revisar-buzon-046.spec.ts:164/185`, `adaptadores-046.spec.ts:106`, `programar-buzon.int.spec.ts:545`. Contrato contra el SOL falso con canarios (RUC, usuario, clave, asunto, contenido), modos `listar` y `leer`: 0 apariciones en la salida (solo conteos, formas y tiempos). No hay `console.*` en `packages/sunat-sol/src` fuera de pruebas. Lo único no ejecutable aquí es el canario del backend (`r1.adv.int.spec.ts`, sin KEK; ver ajenos): esa ruta no la toca 046. | cumplido |
| CA-13 deuda | O-2: `iniciar-046.spec.ts:148`; O-4: `adaptadores-046-ventana.spec.ts:29` (`headless: false`); O-5: `buzon-sesion.spec.ts:273`; O-7: cabecera de `sol.contrato.spec.ts:8-11`; O-6: sin cambio de código por decisión de T2/T5 (no observable por el puerto; lo cubre `boton_cambiado` de 045, `diagnostico.spec.ts:180`; `pantallas.ts:215` conserva `click({ timeout: 1 })`); O-3, R2-1, `maxContextos` y P-6 de 045 diferidos en «Fuera de alcance» | cumplido con observación (O-6) |
| CA-14 contrato (usuario) | Corre el usuario con SOL real (T13). Verificado solo contra el SOL falso. | pendiente del usuario (T13) |
| CA-15 suites, typecheck, lint, migrar | Ver «Corridas». | cumplido |

## Corridas

| Comando | Resultado |
|---|---|
| `sunat-sol` test, 2 corridas | 28 archivos, 421/421 en ambas |
| `sunat`, `domain`, `db`, `shared` test | 1 023 · 4 170 (+3 todo) · 2 703 · 4 716, todas verdes |
| `apps/worker` unidad, `apps/backend` unidad, `apps/frontend` | 871 · 1 741 · 2 146, verdes |
| `db:migrate` ×2 y `db:seed` (PostgreSQL 16) | OK; la segunda sin cambios |
| `packages/db` `--mode int src/buzon` | 14 archivos, 253/253 |
| `tests/aislamiento` (13 archivos `buzon-*`) | 276/276 |
| `apps/worker` `test:int` completo | 768/770; ver ajenos |
| `apps/backend` `--mode int src/modules/buzon` + `clientes/indicador-buzon` | 399/400; ver ajenos |
| build, typecheck y lint de `sunat-sol`, `sunat`, `domain`, `db`, `shared`, `worker`, `backend` | 21/21 en verde |
| `frontend` typecheck y lint; `pnpm lint` en la raíz | verdes (14 tareas) |
| Contrato `SOL_CONTRATO_BUZON=listar` y `leer` contra el SOL falso | OK; `marcadosLeido 0`, `postsVisor 0`, 0 canarios |

## Revisiones estáticas

- `apps/backend` y `apps/frontend` no importan `sunat-sol` ni `playwright`: ni en `package.json` ni en código. La única mención es la cadena `"playwright"` de `SOL_PORTAL` en `apps/backend/src/modules/buzon/solicitud.service.ts:31`.
- `packages/sunat-sol/src`: cero `console.*` fuera de pruebas.
- Diff contra `origin/spec/045-sol-base` (101 archivos): solo `.ts`, `.sql`, `.json`, `.md` y `.example`; sin capturas, HTML real ni datos de contribuyentes. Los números de 11 dígitos son canarios evidentes (`20111111111`, `20222222222`, `20700000002`, `20999999991`, `20123456789`) y `20260011234`, un número de documento sintético de una prueba.

## Fallos ajenos a 046 (no se arreglan aquí)

| Prueba | Causa |
|---|---|
| `apps/backend` `r1.adv.int.spec.ts` (CA-10 de 023, canarios) | `PUT /credenciales/sol` responde 500: el sandbox no tiene KEK |
| `apps/backend` `credenciales.int.spec.ts` (módulo `credenciales`, 20 fallos) | Mismo motivo (sin KEK) |
| `credencial-r1a.adv` | Requiere PostgreSQL 17 (no corrida: el sandbox tiene 16) |
| `apps/worker` `generar-archivo.int.spec.ts` (CA-13/D11, 20 000 filas de compras en ≤ 3,5 s) | Rendimiento del sandbox (mediana 4,5 s); archivo no tocado por 046 |
| `apps/worker` `obtener-declaraciones.int.spec.ts` (CA-7, 008 D6) | Falló una vez bajo la carga de la suite completa; aislado, pasa 100 % |

## Pendiente

- CA-14 (a), (b) y (c): del usuario, T13. La puerta (`SOL_PUERTA_BUZON`) sigue cerrada hasta el acta de (b).
- Observación O-6: la spec pide «prueba o cambio»; se dejó con la prueba preexistente de 045 y sin cambio de código. El arquitecto decide en T14 si basta.
