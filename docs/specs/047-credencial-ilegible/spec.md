# Spec 047 · Credencial ilegible: sin reintentos y con mensaje claro

Estado: borrador
Nivel de riesgo: B — toca la ruta de error del descifrado de credenciales (sin cambiar el cifrado ni exponer secretos); agrega un motivo de trabajo (CHECK de la BD y textos).
Cubre: RF-042, RF-044 (por analogía) · Hallazgo de la prueba local de 046 (2026-12-11)

## Objetivo
Si el worker no puede descifrar una credencial guardada (por ejemplo, se cifró con otra llave maestra), hoy el trabajo
reintenta 3 veces y termina como «SUNAT no responde». Es falso y hace perder tiempo. El contador debe ver de inmediato
que la credencial guardada no se puede leer y que la solución es volver a guardarla.

## Causa (código actual)
- `descifrarCredencial` lanza un `CryptoError` (`kek_desconocida`, `sobre_invalido`, `contexto_invalido`, integridad…).
- `clasificarError` (`packages/sunat/src/errores.ts`) solo reconoce `ErrorSunat`; todo lo demás cuenta como
  `transitorio` / `sunat_no_responde`, y `decidirTrasError` (`packages/queue`) lo reintenta hasta el tope.

## Alcance
- Nuevo motivo de trabajo `credencial_ilegible` en `MOTIVOS_TRABAJO` (`packages/shared`) y en el CHECK
  `job_registro_motivo_valido` (migración **0105**).
- Nueva clase de error `ilegible` que termina **sin reintento** con motivo `credencial_ilegible`.
- El ejecutor del worker clasifica como `ilegible` los errores de descifrado de credencial de **esa** credencial:
  `kek_desconocida`, `sobre_invalido`, `contexto_invalido` e integridad.
- Los errores de configuración del worker (`key_provider`, `configuracion`: el worker arrancó sin llave) terminan sin
  reintento como `error_interno` y dejan un log `credencial_no_descifrada` con su código (sin valores).
- Un fallo de BD al leer la credencial (`PersistenciaCredencialError`) sigue siendo transitorio (reintenta).
- Texto en el frontend (Trabajos y notificación de trabajo terminado):
  «No se pudo leer la credencial guardada. Vuelve a ingresarla en el cliente.»
- El log `trabajo_error` sale con código `credencial_ilegible` (ya no `trabajo_reintento … sunat_no_responde`).

## Fuera de alcance
- Re-cifrar automáticamente credenciales viejas o conservar llaves retiradas (eso es rotación, spec 003/007).
- Cambiar el estado visible de la credencial del cliente a «inválida»: no se marca (la clave puede ser correcta;
  lo que falla es la llave). Ver pregunta P-1.
- Cualquier cambio en SUNAT, SOL o SIRE.

## Criterios de aceptación
- [ ] CA-1: Dado un trabajo que usa credencial y cuyo descifrado falla con `kek_desconocida`, cuando el worker lo
  procesa, entonces termina en `error` con motivo `credencial_ilegible` al **primer** intento (0 reintentos).
- [ ] CA-2: Igual que CA-1 para `sobre_invalido`, `contexto_invalido` e integridad.
- [ ] CA-3: Con `key_provider` o `configuracion`, el trabajo termina en `error` / `error_interno` sin reintento.
- [ ] CA-4: Con `PersistenciaCredencialError` el comportamiento no cambia (reintenta como transitorio).
- [ ] CA-5: Un `ErrorTransitorio` real de SUNAT sigue reintentando y terminando en `sunat_no_responde` (sin regresión).
- [ ] CA-6: La credencial del cliente **no** se marca inválida ni se envía la notificación `credencial_invalida`.
- [ ] CA-7: La migración 0105 acepta `credencial_ilegible` en `job_registro.motivo` y sigue rechazando valores
  desconocidos; `MOTIVOS_TRABAJO` y el CHECK coinciden (prueba existente de paridad, si la hay).
- [ ] CA-8: Trabajos y la notificación muestran el texto de Alcance para `credencial_ilegible`.
- [ ] CA-9: Ningún log, respuesta ni vista incluye el sobre, la llave, el secreto ni el mensaje original del error.
- [ ] Casos reales aplicables: ninguno (reproducido en local: credencial guardada con `kek_id=mock` y worker con
  `KEY_PROVIDER=local`).

## Dependencias
- Specs: 003 (cifrado), 007b (descifrado en worker), 008 (ejecutor y reintentos), 046 (última migración 0104).
- Externas: ninguna.

## Preguntas abiertas
- P-1: ¿Basta con el error del trabajo, o además quieres que la credencial del cliente se vea como «ilegible» en su
  ficha (más cambios: estado nuevo de credencial y filtro)? Propuesta: **solo el error del trabajo** (más corto).
- P-2: ¿Además del texto en Trabajos, se avisa al responsable por notificación/correo? Propuesta: usar la notificación
  de «trabajo terminado con error» que ya existe; sin tipo nuevo.
