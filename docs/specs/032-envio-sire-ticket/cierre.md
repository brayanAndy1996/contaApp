# Cierre 032 · Enviar a SUNAT y seguir el ticket

Cerrada el 2026-12-15, con pendientes a confirmar en uso real. Nivel A · RF-104 · HU-27. Base: 041 (token, ticket, descarga), 012b (archivo generado), 017 (auditoría y avisos), 008 (reintentos y credenciales). Merge: pendiente; la rama `spec/032-envio-sire-ticket` está en origin, sin PR.

## Resumen

El contador envía desde ContApp el archivo de reemplazo ya generado en 012b y sigue el ticket hasta «Procesado» o «Procesado con errores», sin entrar al portal. Incluye doble confirmación verificada en el servidor, envío incierto sin reintento automático, interruptor doble apagado por defecto, auditoría y aviso al terminar.

- **Piloto real** (usuario, 2026-12-12/13, Windows): los intentos 1 y 2 quedaron `rechazado` porque el periodo ya estaba presentado (correcto). El intento 3, con periodo abierto, pasó por `incierto`, «Verificar en SUNAT», `en_proceso` y `sin_errores`, con código final 04 unos 10 min después de confirmar. El aviso de la campana llegó bien.
- **Después del piloto**: T22b (forma del 422 en log y lector ampliado), T22c (decodificación de cuerpos JSON) y T22d (interruptor «Envío a SUNAT» en `/admin` y migración 0111).
- **Revisión final T23** (arquitecto, 2026-12-15): aprobada con pendientes, sin hallazgos medios ni altos. Base: CI en verde sobre `6972562` (run 49069120327, 7/7 jobs con E2E).

## Criterios de aceptación

Evidencia base: tabla de CA de T21 (`resultados.md`), piloto de T22 y revisión de T23.

| CA | Estado | Nota |
|---|---|---|
| CA-1 | cumplido | — |
| CA-2 | cumplido | — |
| CA-3 | cumplido | Interruptor apagado en cualquiera de los dos niveles (T23 e) |
| CA-4 | parcial: se confirma en uso real | Metadatos de P-2 y flujo TUS confirmados en el piloto. Falta el origen del ticket en el `PATCH` (P-4): en el intento 3 `ticket_origen` quedó «ninguno»; T22c corrige la decodificación, pero aún no hay un envío posterior que lo confirme |
| CA-5 | cumplido | Piloto: `incierto` → «Verificar en SUNAT» → `en_proceso` al emparejar por nombre (P-9) |
| CA-6 | parcial: se confirma en uso real | Seguimiento hasta el código final 04 confirmado en el piloto (R-6). Falta el reporte del ticket `03` (P-8): el piloto no tuvo errores |
| CA-7 | cumplido | — |
| CA-8 | cumplido | — |
| CA-9 | parcial: se confirma en uso real | Cubierto con mock y servidor falso. Las rutas reales de aceptar y registrar preliminar no se probaron en el piloto |
| CA-10 | cumplido | — |
| CA-11 | cumplido | Canarios en verde (T23 c) |
| CA-12 | cumplido | RLS `ENABLE + FORCE` en las tres tablas; funciones registradas en `escalada.adv.spec.ts` (T23 b) |
| CA-13 | cumplido | `.env.example` con `off`; `mock` no arranca con `NODE_ENV=production` (T23 e) |
| CA-14 | cumplido | E2E con mock (T19) |

Casos reales aplicables: ninguno nuevo. 032 envía los bytes que genera 012b, que ya se prueban allí. La casilla correspondiente de `spec.md` sigue sin marcar.

## Decisiones del usuario

Cada decisión con su fecha. Texto completo en `spec.md`, «Preguntas abiertas».

| ID | Decisión | Fecha | Estado al cierre |
|---|---|---|---|
| P-1 | Formato oficial de importación: lo resuelve la 043 (RCE y RVIE oficiales, validados con el PVSIRE) | 2026-12-07 | Resuelta |
| P-2 | Metadatos de la subida con los valores de las tablas del manual (compras 61, ventas 3, `codOrigenEnvio` 2, `codLibro` 080000/140000) | 2026-11-24 | Confirmada en el piloto (metadatos aceptados; nombre con 080400) |
| P-3 | Cliente TUS propio sobre `fetch` (opción b): creación, un `PATCH` y `HEAD` | 2026-11-24 | Confirmada en el piloto (flujo TUS) |
| P-4 | Primer envío real: piloto supervisado con el estudio y periodo del usuario | 2026-11-24 | Ejecutada 2026-12-12/13; falta el origen del ticket en el `PATCH` |
| P-5 | Permiso `sire.enviar` por defecto en Dueño y Administrador (la recomendación era solo Dueño); asignable a roles propios | 2026-12-08 | Decidida |
| P-6 | Interruptor doble: `SIRE_ESCRITURA` en el worker (`off`, `mock` o `http`; por defecto `off`) y bandera por estudio en BD (por defecto apagada, solo super-admin). Ambos encendidos | 2026-11-24 | Decidida |
| P-7 | «Aceptar propuesta» y «Registrar preliminar» entran en 032, como acciones separadas con su propia confirmación | 2026-11-24 | Decidida; rutas sin probar (CA-9) |
| P-8 | Reporte del ticket `03`: descarga con 041, adjunto guardado y hasta 200 errores si se puede leer | 2026-11-24 | Pendiente de uso real |
| P-9 | Envío incierto: nunca reintento automático; «Verificar en SUNAT» empareja por `nomArchivoImportacion` | 2026-11-24 | Confirmada en el piloto |
| P-10 | Con ticket sin errores el periodo queda `enviado`; reabrirlo pide confirmación | 2026-11-24 | Decidida |
| P-11 | Estados no finales y «Reenviar» desde `incierto` solo tras «Verificar» sin coincidencia; el `incierto` pasa a `cancelado` en la misma transacción | 2026-12-08 | Decidida |
| P-12 | Corte tras el POST de aceptar o preliminar: `incierto`; sin coincidencia inequívoca cuenta como «sin coincidencia» | 2026-12-08 | Pendiente de uso real (rutas y código 1136) |
| U-1 | No se reenvía tras `sin_errores`: se reabre y se regenera | 2026-12-08 | Decidida |
| U-2 | Tras `requiere_no_domiciliados` se repite solo «Registrar preliminar», con nueva confirmación | 2026-12-08 | Decidida |
| U-3 | Reabrir un periodo `enviado` exige confirmar el aviso «SUNAT ya tiene esa versión» | 2026-12-08 | Decidida |
| U-4 | Verificación ambigua queda `incierto` y se revisa en el portal | 2026-12-08 | Decidida |
| U-5 | `sin_errores` de aceptar también deja el periodo `enviado` | 2026-12-08 | Decidida (aplicada en T8b) |

Decisión de ejecución (no del usuario): en T11 el orquestador resolvió que un `incierto`, verificado o no, bloquea reabrir y generar; solo lo libera `confirmar` del reenvío. Interpreta P-11 (desvío de T11 en `tasks.md`).

## Migraciones

Rango usado: 0106 a 0111, seis archivos en `packages/db/migrations/`. Siguiente número libre: **0112**.

- `0106_envio_sire.sql`: tablas de envío con RLS `ENABLE + FORCE` por estudio y bandera `tenant.escritura_sire` (por defecto `false`).
- `0107_envio_sire_aceptar_enviado.sql`
- `0108_envio_sire_consulta_y_aviso.sql`
- `0109_envio_sire_trabajo_terminado.sql`
- `0110_envio_sire_sin_trabajo.sql`: trigger de estados sin trabajo (`pendiente` → `cancelado`; `subiendo` → `incierto`; `en_proceso` y `estado_desconocido` sin consulta viva → `sin_respuesta`).
- `0111_estudios_listar_escritura.sql`: `GET /plataforma/estudios` expone `escrituraSire`.

## Pendientes

### Confirmar en uso real (CA parciales)

- **P-4 · origen del ticket (CA-4)**: en el próximo envío real, la línea `envio_forma_http` del worker debe mostrar `ticket_origen: cuerpo` o `cabecera`, y el envío debe pasar a `en_proceso` sin «Verificar». Si dice «ninguno», aplicar H-T23-1 antes de seguir.
- **P-8 · reporte de errores (CA-6)**: con el primer ticket `03` real, comprobar que el reporte se descarga, se guarda y la pantalla lista los errores (o muestra «no se pudo leer» con el adjunto). Anotar solo la forma: columnas y codificación.
- **CA-9 · aceptar y registrar preliminar**: `http_aceptar` y `http_preliminar` deben responder 2xx con `ticket_origen: cuerpo`. Un 404 o 405 indica ruta equivocada: el envío queda `incierto` sin daño y se corrige `endpoints.ts`. Confirmar también el código 1136 («debe completar no domiciliados») y P-12.

### Hallazgos bajos abiertos de T23

Ninguno de severidad media o alta. No bloquean el cierre.

- **H-T23-1 (baja) · ticket del `PATCH`.** Si SUNAT entrega `numTicket` como número, anidado o en otra cabecera, el envío queda `incierto` (seguro por R-3; se recupera con «Verificar»). La línea de éxito no registra la forma del cuerpo 2xx. Recomendado antes del uso general: aceptar un `numTicket` numérico entero seguro y registrar esa forma. `packages/sunat/src/http/sire-escritura.http.ts:167-172, 431-440`.
- **H-T23-2 (baja) · mock en producción en el backend.** El backend acepta `SIRE_ESCRITURA=mock` con `NODE_ENV=production`. El worker no arranca así, pero el botón aparecería con un worker mal configurado. `apps/backend/src/config/entorno.ts:137-141`.
- **H-T23-3 (baja) · segundo factor en la BD.** `auth.estudio_escritura_sire_fijar` acepta sesiones `sin_factor`; el segundo factor lo exige solo el guard `@SoloPlataforma`. Defensa en profundidad. `packages/db/migrations/0106_envio_sire.sql:755`.
- **H-T23-4 (baja) · dato de prueba real.** Un identificador de contribuyente de una empresa real se usa como dato de prueba válido (convención previa de `main`); 032 suma una prueba nueva con él. Tarea aparte: sustituirlo por datos sintéticos. `packages/queue/src/catalogo-032.spec.ts:116`.

## Riesgos

- **Sin entorno de pruebas de SUNAT**: toda escritura afecta datos reales (spec, Nivel A). Mitigación: interruptor doble apagado por defecto, doble confirmación y como máximo una vez (R-3).
- **R-CI-1 · intermitente, ajena a 032**: `apps/frontend/components/prorrata/t22a.spec.tsx` falló una vez («no encontró `role="alert"`») y pasó al repetir. Probable carrera de render bajo carga del runner.
- **R-CI-2 · intermitente, ajena a 032**: `tests/aislamiento/compras-existentes-022.spec.ts` (CA-7) falló una vez por el tope de tiempo relativo. En local pasa.
- Si alguna reaparece en un PR de 032: repetir el job una vez; si persiste, abrir tarea aparte antes de culpar a los envíos.

## Notas de despliegue

Derivadas de T23 (a), (b), (e) y (f) en `resultados.md`.

1. Migraciones 0106 a 0111 en orden. Siguiente número libre: 0112.
2. `SIRE_ESCRITURA` ausente equivale a `off` en worker y backend; `.env.example` trae `off`. Con `NODE_ENV=production`, `mock` no arranca el worker, y `http` exige `SIRE_CLIENT=http`.
3. La bandera `tenant.escritura_sire` nace en `false`. Solo la cambia el super-admin con `auth.estudio_escritura_sire_fijar`, detrás de `@SoloPlataforma` y del segundo factor. Un estudio envía solo si ambos interruptores están encendidos.
4. Las funciones de 0106 a 0111 son `SECURITY DEFINER` con `search_path = pg_catalog, pg_temp` y `REVOKE … FROM PUBLIC`. Están registradas en `tests/aislamiento/escalada.adv.spec.ts` (`FUNCIONES_032`).
5. Si el worker muere con un envío en `subiendo` (corte, OOM o despliegue), el trigger 0110 lo deja `incierto`. No se reintenta; se resuelve con «Verificar en SUNAT».

## Observaciones

- **Desvíos sin revisión registrada**: `tasks.md` pedía revisar los desvíos de T8, T10/T10b, T11 y T12 en T13 o T23. En `resultados.md` no hay registro de esa revisión; solo H-032-1-4 (T13) cita un desvío de T10b. Su estado no se verificó al cerrar; revisar antes del merge.
- **«Ambiguo» en la UI (U-4)**: se deduce en la vista, sin campo propio (desvío de T12). Una consulta ajena que termine justo después de «Verificar» podría confundirse.
- **P-12 en la cabecera de `spec.md`**: la cabecera (2026-12-08) dice «queda abierta»; el bullet de P-12 la registra decidida ese mismo día con la recomendación. Este cierre toma el bullet.
