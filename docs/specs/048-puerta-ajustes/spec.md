# Spec 048 · Prueba `puerta`: condición real de riesgo, contador de Notificaciones y mensajes faltantes

Estado: hecha (aprobada 2026-12-21); la `puerta` real espera un mensaje nuevo
Nivel de riesgo: A — define cuándo se abre la puerta de producción del buzón SOL real (`SOL_PUERTA_BUZON`); un error
dejaría marcar como leído un mensaje de SUNAT (no se puede deshacer).
Cubre: CA-14 (b) de 046 · RF-126 · Hallazgos de la `puerta` del 2026-12-19 (21:05, franja día)

## Objetivo
La prueba `puerta` de 046 no puede terminar FAVORABLE con el buzón real del usuario, aunque hoy sí se puede probar el
riesgo: (1) exige que el mensaje más reciente de TODO el buzón esté no leído, cuando lo que el visor intenta abrir solo es
el primero de cada listado; (2) el contador de «Buzón Notificaciones» siempre sale `no_visto`, así que el resultado queda
INCONCLUSA. Además, (3) SOL declaró 19 en «Buzón Mensajes» y entregó 16 (74/77): hay que saber por qué.

## Evidencia (2026-12-19, sin datos del contribuyente)
- 4 listados (Notificaciones págs. 1–3, Mensajes pág. 1) y 4 pedidos de lectura del visor abortados (`motivo=lectura`):
  uno por listado. `lecturas_del_visor` 0/0/0. Contador Mensajes 5 al entrar y al salir.
- 6 no leídos (5 en Mensajes, 1 en Notificaciones); el más reciente del buzón estaba leído → la prueba paró sin 2.ª captura.
- `bandeja=1 filas_vistas=16 total_registros=19 total_paginas=1` (`endPage=19`, 16 filas en el JSON crudo).
  La `listar` de madrugada (00:17, antes del cierre de 046) vio 77.

## Alcance
1. **Objetivo de la prueba = lo que el visor intenta abrir.** Durante cada captura, la guarda guarda en memoria (nunca
   en logs) el `codigoMensaje` de cada pedido de lectura abortado. `puerta`:
   - Requisito tras la captura 1: al menos uno de esos mensajes «intentados» está no leído según el listado
     (`indEstado`). Si ninguno lo está, falla como hoy, antes de la captura 2.
   - FAVORABLE si: captura 2 completa; `lecturas_del_visor` 0 en ambas; **todos** los intentados no leídos de la
     captura 1 siguen no leídos en la 2; el conjunto total de no leídos es igual (perdidos=0; `nuevos>0` se informa y
     no cambia el veredicto si perdidos=0); y los contadores del visor que se vean en ambas capturas son iguales.
   - Se imprime solo conteos: `puerta intentados=N intentados_no_leidos=M siguen_no_leidos=M`.
2. **Contador de Notificaciones.** Diagnosticar por qué `span.count-noti` no se lee: una línea `diag contador
   bandeja=2 presente=si|no texto_forma=…` (forma enmascarada, dígitos → 9, sin texto). Corregir el selector si la
   forma lo permite. Si no se puede ver, el contador de esa bandeja no cuenta para el veredicto (la evidencia
   principal es `indEstado` del JSON de SUNAT), siempre que se vea al menos uno de los dos contadores.
3. **Mensajes faltantes (16 de 19).** Imprimir, solo con conteos, lo que explique la diferencia: `codEtiqueta`,
   `fecVigencia` vencida o no, `indTipmsj`, y si la página trae `records` mayor que las filas con `total=1`. Si SOL los
   oculta por vigencia u otra regla propia, se documenta y `coherente=no` pasa a ser aviso; si es un error nuestro
   (paginación o filtro), se corrige en el adaptador del worker (la misma lógica de listado).
4. La 046 `resultados.md` registra la `puerta` del 2026-12-19 como «no concluyente, sin lecturas».

## Fuera de alcance
- Abrir mensajes no leídos; descargar adjuntos; cambiar `leer` o `listar` (salvo las líneas de diagnóstico).
- Cambiar el worker más allá de lo que pida el punto 3.
- Fijar `SOL_PUERTA_BUZON`: lo hace el usuario tras una `puerta` FAVORABLE con la nueva regla.

## Criterios de aceptación
- [x] CA-1: Con el SOL falso, un buzón cuyo más reciente está leído pero el primero de un listado está no leído:
  `puerta` hace las dos capturas y termina FAVORABLE si nada cambia.
- [x] CA-2: Con el SOL falso en modo «la guarda falla» (el visor marca leído el intentado): NO FAVORABLE, con
  `siguen_no_leidos` < `intentados_no_leidos`.
- [x] CA-3: Si ningún intentado está no leído: falla antes de la captura 2 (sin segunda sesión).
- [x] CA-4: Ningún `codigoMensaje`, asunto, RUC ni texto del visor sale en la salida (prueba con valores centinela).
- [x] CA-5: Contador no visible en una bandeja y visible en la otra: no impide FAVORABLE; no visible en ninguna:
  INCONCLUSA.
- [x] CA-6: Línea `diag contador` con la forma enmascarada (prueba con el SOL falso en ambas formas).
- [x] CA-7: Línea(s) de conteo que expliquen `filas_vistas` vs `total_registros` por bandeja; decisión del punto 3
  documentada en `cierre.md` (con la corrección y su prueba si es nuestra).
- [x] CA-8: Revisión adversarial (nivel A) de la nueva regla de veredicto antes de cerrar.
- [ ] Casos reales aplicables: ninguno de la lista; la prueba real la corre el usuario (manual, una vez).

## Dependencias
- Specs: 046 (prueba de contrato, guardas, SOL falso).
- Externas: el usuario corre `puerta` y `listar` contra SOL real con autorización escrita del titular.

## Preguntas abiertas
Resueltas por el usuario (2026-12-21): P-1 sí (contador secundario; evidencia principal `indEstado`). P-2 sí, con el
ajuste de la revisión adversarial: con llegadas solo es FAVORABLE si se ven los dos contadores y suben exactamente los
nuevos; si no, INCONCLUSA.
