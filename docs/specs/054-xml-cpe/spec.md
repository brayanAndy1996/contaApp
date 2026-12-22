# Spec 054 · XML real por la API de consulta de comprobantes (CPE)

Estado: borrador, **bloqueada por la puerta T0** (prueba en Postman con credenciales reales del usuario)
Nivel de riesgo: **A** — (1) sí: el XML alimenta R-MIX, R-ISC, R-ICB y R-GP; (2) sí: usa la clave SOL del cliente y guarda sus comprobantes; (3) sí: un XML ajeno no se nota; (4) sí: tipos, formatos de respuesta, límites y cortes.
Cubre: RF-171, RF-172 (nuevos) y RF-097 con fuente real · Origen: contador, REQ-XML (§1.4 y §6 de `docs/requerimientos/2026-12-contador.md`) · Investigación: `docs/investigacion/descarga-xml-cpe.md`

## Objetivo
Que tras traer la propuesta, ContApp baje solo el XML de cada compra y la lupa lo muestre, sin entrar al portal ni subirlo a mano.

## Qué existe y qué falta
- **Existe (016, 027, 041):** puerto `XmlProvider`, cola `xml` y trabajo `xml.obtener` tras cada descarga (primero las filas con hallazgos), parser seguro, comprobación de identidad, almacenamiento, lupa, «Obtener» y «Subir XML».
- **Falta:** el adaptador real, un token con otro `scope`, el ritmo por credencial y guardar PDF y CDR.

## Reglas (las marcadas ⚠ las confirma T0)
- **R-1 · Contrato ⚠:** `GET https://api-cpe.sunat.gob.pe/v1/contribuyente/consultacpe/comprobantes/{ruc}-{tipo}-{serie}-{numero}-2/{01|02|03}` (PDF, XML, CDR). SUNAT **no lo documenta**: puede cambiar sin aviso. Solo `GET` y solo ese prefijo de ruta: en ese host hay otras operaciones que **escriben**.
- **R-2 · Token ⚠:** `clientessol`, `grant_type=password`, `scope` de CPE. La caché de tokens se separa por `scope`; un 401 renueva una sola vez.
- **R-3 · Servicio no habilitado ⚠ (422):** el lote manda **un comprobante primero**; si SUNAT niega el servicio, se corta, el cliente queda «descarga de XML no habilitada» y no se insiste hasta que alguien reintente o cambie la credencial. **No** marca inválida la credencial SIRE.
- **R-4 · Ritmo ⚠:** tope configurable de llamadas por minuto y por RUC (inicial: 4), con una llamada a la vez por RUC. El tamaño del lote se ajusta para que un trabajo no exceda su arriendo: con 4/min, 100 comprobantes son 25 min.
- **R-5 · Tipos ⚠:** se piden 01, 03, 07 y 08 (las notas, con el código F7/B7/F8/B8 según la serie). Serie física u otro tipo (p. ej. 30) → `no_disponible` **sin llamar**, salvo que T0 muestre que el 30 baja.
- **R-6 · Contenido:** ZIP, base64 o binario ⚠, con los topes del ZIP seguro de `sire-archivo`. Todo XML pasa por `leerUbl` y `compararIdentidad`; uno ajeno o inválido no se guarda.
- **R-7 · Idempotencia:** lo guardado no se vuelve a pedir, salvo «Volver a descargar». Un XML **simulado** no cuenta como guardado cuando el proveedor es real.
- **R-8 · PDF y CDR:** el CDR se guarda si viene en el ZIP; el PDF se baja **a pedido** desde la lupa. En bloque triplicaría las llamadas.
- **R-9 · Nunca frena:** sin XML, la fila sigue editable, la lupa muestra los datos del SIRE y ofrece «Subir XML».
- **R-10 · Configuración:** `XML_PROVIDER=mock|sunat|ninguno`. `ninguno` = solo subir. En producción, `mock` exige el permiso explícito de hoy.
- **R-11 · Sin secretos:** ni token, clave, contenido, RUC ni montos en logs, errores o `resultado` (solo conteos).

## Fuera de alcance
- Subida de varios XML o ZIP (055), validez de comprobantes (056), correo de compras (057), detracciones (065).
- XML de **ventas** (la consulta de emitidos usa otro indicador, sin confirmar) y conexión con OSE/PSE o servicios de terceros: exigirían dar la clave SOL.
- Robot en el portal SOL.

## Criterios de aceptación
- [ ] CA-1: con el servidor falso, una propuesta de 21 compras deja los XML guardados, la lupa los abre y las reglas se re-evalúan.
- [ ] CA-2: 422 en el primero → una sola llamada, estado visible en el cliente, credencial SIRE intacta y «Reintentar» disponible.
- [ ] CA-3: 401 renueva una vez; 429 y 5xx reintentan con espera; 404 → «no disponible en SUNAT» y sigue con el resto.
- [ ] CA-4: nunca más de N llamadas por minuto por RUC, con dos trabajos y dos workers a la vez.
- [ ] CA-5: XML de otro emisor, receptor o número, ZIP bomba, base64 roto y HTML con estado 200 → no se guarda nada y queda el motivo.
- [ ] CA-6: volver a correr el lote no repite llamadas de lo guardado; un corte a mitad conserva lo bajado.
- [ ] CA-7: tipo 30 o serie física → `no_disponible` sin llamar.
- [ ] CA-8: PDF a pedido y CDR: se ven y descargan con permiso y cliente visible; otro estudio recibe 404 (RLS y rutas de almacenamiento).
- [ ] CA-9: canarios de secretos ausentes en logs, errores, eventos, auditoría y `resultado`.
- [ ] CA-10: la purga de un cliente (037) borra también PDF y CDR.
- [ ] CA-11: prueba de contrato manual `CPE_CONTRATO=1` (solo `GET`, solo formas), corrida por el usuario.
- [ ] Casos reales aplicables: San Juan ISC, mixta 21.48/1.61 y zapatilla, con XML del servidor falso.

## Dependencias
- Specs: 007b, 008, 016, 037, 041. Migraciones desde la **0113**.
- Externas: **T0**. Si SUNAT no habilita el servicio, esta spec se detiene y 055 y 057 pasan a ser la vía principal.

## Preguntas abiertas (recomendación entre corchetes)
- **P-1 · Credencial:** ¿sirve la aplicación del SIRE de cada cliente o hace falta otra? [Lo responde T0. Si es otra: tipo de credencial nuevo `cpe_api`, con su «Verificar» y sus columnas en la plantilla de importación.]
- **P-2 · Activación:** [bandera por estudio, apagada por defecto, como el envío de la 032.]
- **P-3 · PDF:** [a pedido (R-8).]
- **P-4 · Auditoría:** [una entrada `xml.descargado` por trabajo, solo con conteos; el detalle por comprobante queda en su estado de obtención.]
