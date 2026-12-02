# 22 · Correo y cuenta segura: avisos, verificación en dos pasos y sesiones

> Módulo anterior: [21-prorrata-y-gastos-no-deducibles.md](21-prorrata-y-gastos-no-deducibles.md) · Siguiente: [23-roles-auditoria-y-plataforma.md](23-roles-auditoria-y-plataforma.md) · Índice: [00-indice.md](00-indice.md)
>
> Cubre las specs **028** (avisos por correo y resumen diario, RF-161 y RF-162) y **029** (cuenta segura: TOTP y sesiones, RF-012, RF-014, RF-015). Conviene haber leído [07](07-seguridad-cifrado-y-sesiones.md) (cifrado, Argon2id y sesiones) y [14](14-auditoria-y-notificaciones.md) (notificaciones).

## Lo que aprenderás

- Qué es el **puerto `Correo`** de `@contapp/correo`, sus adaptadores y para qué sirve **Mailpit** en desarrollo.
- Qué puede decir un correo de ContApp y qué nunca.
- Cómo un aviso del buzón llega a tu correo: ventana de 10 minutos, tope diario y baja de un clic.
- Cómo funciona **TOTP** (RFC 6238) y cómo se cifra su secreto con `TOTP_CLAVE`.
- Cómo el login en dos pasos usa una sesión **pendiente** y cómo se frena la fuerza bruta.
- Quién está obligado a tener el factor, cómo se revocan sesiones y qué hace `pnpm db:totp-restablecer`.

---

## 1. El problema: avisar sin filtrar, proteger sin molestar

ContApp sabe cuándo pasa algo grave: llega una coactiva al buzón SOL, una clave SOL deja de funcionar, el estudio llega al límite de su plan. Hasta la spec 028 solo lo decía dentro de la aplicación. Si nadie abre la campana, nadie se entera.

Es como una secretaria que deja un papel en tu escritorio. Para lo urgente, llama por teléfono. Pero al teléfono no se le dicen RUC, montos ni claves: cualquiera puede escuchar. Por eso 028 manda correos **cortos y sin secretos**, con un enlace para entrar a la aplicación, donde sí hay sesión y permisos.

La segunda mitad es la cuenta. Una contraseña filtrada no debería bastar para entrar a un estudio ni al panel del super-admin. 029 agrega una segunda llave: un código de seis dígitos que cambia cada 30 segundos.

## 2. El puerto `Correo` y sus adaptadores

Hasta 028, el envío vivía dentro del backend. Ahora lo usan el backend, el worker y un comando de consola, así que está en `packages/correo`. El contrato es una interfaz de una sola función. `packages/correo/src/puerto.ts` (recortado):

```ts
export interface MensajeCorreo {
  para: string;
  asunto: string;
  texto: string;
  html?: string;               // versión HTML (multiparte con `texto`)
  baja?: { url: string };      // agrega las cabeceras de RFC 8058; la URL lleva un token: nunca se registra
  idMensaje?: string;          // da el `Message-ID` estable para los reintentos
}

export interface Correo {
  enviar(m: MensajeCorreo): Promise<void>;
}
```

Es el patrón de «puerto y adaptador» del módulo 01: el negocio pide un `Correo` y no sabe si detrás hay un servidor real, la terminal o una lista en memoria.

| Adaptador | Para qué | Qué hace |
|---|---|---|
| `CorreoConsola` | Desarrollo por defecto (`CORREO_PROVIDER=consola`) | Imprime para, asunto y texto en la terminal. |
| `CorreoSmtp` | Mailpit en local, servidor real en producción | Envía con `nodemailer`. |
| `CorreoMemoria` | Solo pruebas | Guarda el mensaje completo en un arreglo. |

La fábrica `crearCorreo` (`fabrica.ts`) elige entre `consola` y `smtp`. `CorreoMemoria` nunca se elige por entorno: solo se inyecta desde una prueba. Con `smtp` incompleto, el error nombra la variable que falta, jamás su valor: una `SMTP_URL` puede llevar la clave del servidor.

**Mailpit** es un servidor SMTP de juguete: acepta cualquier correo y lo muestra en una página web, sin enviarlo a nadie. Está en `docker-compose.yml` (imagen `axllent/mailpit:v1.33.0`). Con `CORREO_PROVIDER=smtp` y `SMTP_URL=smtp://localhost:1025`, los correos llegan ahí y los ves en `http://localhost:8025`. Las pruebas E2E también leen de Mailpit (`tests/e2e/soporte/correo.ts`).

### Qué valida `CorreoSmtp` antes de enviar

`CorreoSmtp.enviar` (`packages/correo/src/smtp.ts:48`) rechaza el mensaje si el destinatario o el asunto traen caracteres de control. Serían una **inyección de cabeceras**: un `Bcc:` escondido. También rechaza una URL de baja que no sea `https:` (`smtp.ts:31`).

Con enlace de baja agrega `List-Unsubscribe` y `List-Unsubscribe-Post: List-Unsubscribe=One-Click`, el estándar **RFC 8058**. Gmail y Outlook muestran entonces «Cancelar suscripción» y hacen un `POST` sin abrir ninguna página.

> **El error nunca arrastra la causa.** `catch { throw new CorreoNoEnviadoError(); }`. El fallo del transporte puede contener `SMTP_URL`, es decir, una contraseña. Se descarta a propósito (módulo 07, sección 7). `CorreoConsola` también imprime `[baja]` en lugar de la URL de baja (hallazgo D-T24-1): en la terminal, ese enlace es una llave.

## 3. Del hecho al buzón: plantillas, ventana, tope y baja

### Plantillas en el dominio, contenido en lista blanca

Armar asunto, texto y HTML es lógica pura, así que vive en `packages/domain/src/correo/` (sin IO ni reloj, módulo 08): `armarCorreoAviso`, `armarCorreoResumen` y `armarCorreoPendientes`. El HTML es una tabla simple, sin imágenes ni scripts.

La spec fija qué puede decir un correo (R-6): nombre del estudio, razón social, tipo y categoría del aviso, fecha en hora de Lima, conteos y enlaces. **Nunca** RUC, contenido de los mensajes del buzón, montos, claves SOL ni tokens.

La razón social la escribe un humano. `escaparHtml` y `limpiarLinea` (`texto.ts`) neutralizan HTML, controles y marcas invisibles. Un tercer paso, `lineaUsuario`, evita que un cliente de correo vuelva enlace un texto como `www.algo.pe`: lo deja como `www[.]algo[.]pe`.

### El hecho crea el aviso en la misma transacción

El punto de entrada es la función de BD `interno.notificar` de 017 (módulo 14). 028 la amplía: si el tipo es uno de los tres de la spec y el destinatario tiene activa su preferencia, registra el aviso en `correo_envio_aviso` y lo une a un envío. Si el hecho se revierte, no hay correo. Y como **todos** los avisos pasan por ahí, ningún proceso nuevo puede olvidar el correo.

Dos reglas controlan el volumen (R-14):

1. **Ventana de 10 minutos.** El primer aviso de un tipo sale en el siguiente ciclo (menos de 1 minuto). Los siguientes, dentro de los 10 minutos posteriores, se juntan en un solo correo de hasta 20 líneas más «y N avisos más».
2. **Tope de 30 correos inmediatos por día** y por usuario. Lo que lo pasa queda *diferido* y sale en el resumen.

Es como el cartero del edificio: no toca el timbre por cada carta.

### El worker es el único que envía

El backend solo guarda preferencias y aplica la baja. El procesador `correo.programar` corre cada 60 segundos, toma un **candado** en `correo_programacion` (como `programar-buzon.ts`) y encola un `notificacion.enviar` por cada envío vencido. `enviar-correo.ts` lo ejecuta en tres tiempos:

1. **Transacción 1.** Revalida todo (membresía, preferencia, plan del estudio, cliente visible para ese usuario), lee el contenido y arma el correo. Si no queda nada, cierra el envío como `omitido`.
2. **Sin transacción.** `Correo.enviar(mensaje)` con `idMensaje = envioId`. No se mantiene una transacción abierta esperando a un servidor externo.
3. **Transacción 2.** Marca el envío `enviado`.

Si el transporte falla, lanza `CorreoNoEnviadoError` y la cola (módulo 05) reintenta. Tras el tercer intento, el envío queda `fallido` con motivo `transporte`, sin guardar el texto del error. La garantía es **al menos una vez**: si el worker muere tras entregar y antes de marcar, el reintento repite el correo con el mismo `Message-ID`.

> **¿Por qué revalidar?** Entre el aviso y el correo pasan minutos. El usuario pudo apagar la preferencia o perder su asignación al cliente. Un correo con permisos de hace diez minutos es una fuga.

### Preferencias y baja de un clic

En «Mi cuenta → Correo» (`/cuenta/correo`) eliges cuatro interruptores, con estos textos exactos (`apps/frontend/lib/correo.ts`): «Coactivas y avisos críticos del buzón», «Clave SOL inválida», «Límite del plan» y «Resumen diario a las 7:00, de lunes a viernes». Hay un quinto, «Incluir todos los clientes del estudio», que solo ofrece el servidor a Dueño y Administrador sin clientes asignados. Sin fila guardada, la preferencia efectiva es la inicial (R-15): no hay que sembrar nada al crear usuarios.

La **baja** funciona sin sesión. Cada correo trae un token de 32 bytes aleatorios; en la BD solo se guarda su hash SHA-256 (`enviar-correo.ts:274-278`), como las sesiones del módulo 07. `/baja` lee el token, lo borra de la barra de direcciones y **no hace ninguna petición** hasta que pulses «Darme de baja». Los filtros antispam abren los enlaces; un `GET` que apagara avisos los apagaría sin que nadie lo decida. Tras pulsar, siempre dice «Listo. Si el enlace era válido, ya no recibirás este tipo de correo», para no revelar qué tokens existen.

## 4. TOTP: un código que cambia cada 30 segundos

### El algoritmo

Piensa en una caja fuerte con dos llaves. La primera es tu contraseña. La segunda es un reloj compartido: tu teléfono y el servidor guardan el mismo secreto y, cada 30 segundos, calculan el mismo código de 6 dígitos a partir de él y de la hora. Eso es **TOTP** (RFC 6238, sobre HOTP de RFC 4226): un HMAC-SHA-1 del número de «paso» (segundos desde 1970 entre 30).

`apps/backend/src/modules/auth/totp/rfc6238.ts:21-33`:

```ts
export function codigoTotp(secreto: Buffer, paso: number): string {
  const contador = Buffer.alloc(8);
  contador.writeBigUInt64BE(BigInt(paso));
  const h = createHmac("sha1", secreto).update(contador).digest();
  const o = h[h.length - 1]! & 0x0f;
  const n = ((h[o]! & 0x7f) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!;
  return String(n % 10 ** DIGITOS).padStart(DIGITOS, "0");
}
```

El «truncado dinámico» usa los últimos 4 bits como posición, lee 4 bytes y se queda con el resto de dividir entre un millón. `padStart` conserva los ceros: `005924` es válido. SHA-1 es seguro dentro de un HMAC y es lo que aceptan todas las aplicaciones de autenticación.

`verificarTotp` (`rfc6238.ts:56`) acepta el paso actual y sus vecinos (±30 segundos), porque el reloj del teléfono no coincide al segundo. Evalúa **siempre los tres** con `timingSafeEqual`, sin cortar, para que el tiempo no revele cuál coincidió. Y rechaza todo paso menor o igual a `ultimoPaso`: defensa contra el **replay**.

La BD es el árbitro final. Consumir el paso es una sola sentencia: `UPDATE auth.totp SET ultimo_paso = p_paso … AND ultimo_paso < p_paso` (`0078_cuenta_segura.sql:376`, D3). Con dos peticiones simultáneas y el mismo código, solo una encuentra `ultimo_paso < p_paso`; la otra recibe 401.

### El secreto se cifra con `TOTP_CLAVE`

Quien tenga el secreto puede generar tus códigos para siempre, así que se cifra con **AES-256-GCM**, como en el módulo 07, con una clave propia del backend: `TOTP_CLAVE`, de formato `<versión>:<base64 de 32 bytes>`. Sin ella el backend **no arranca**, y en producción rechaza el valor de ejemplo del `.env.example`. No es la KEK de las credenciales SOL: son llaves distintas, y solo el backend tiene esta.

`cifrado.ts:51-65` (recortado):

```ts
export function cifrarSecreto(o: { secreto: Buffer; usuarioId: string; clave: ClaveTotp }) {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", o.clave.clave, iv);
  cipher.setAAD(Buffer.from(o.usuarioId, "utf8"));   // el secreto queda atado a su dueño
  const texto = Buffer.concat([cipher.update(o.secreto), cipher.final()]);
  return { cifrado: Buffer.concat([iv, texto, cipher.getAuthTag()]), version: o.clave.version };
}
```

- **IV aleatorio.** El mismo secreto cifrado dos veces da dos resultados de 48 bytes (12 + 20 + 16).
- **AAD = `usuario_id`.** La etiqueta GCM cubre ese dato. Si alguien copia el cifrado del usuario A a la fila del usuario B, el descifrado falla.
- **Versión.** Para rotar, sube la versión de `TOTP_CLAVE` y deja la anterior en `TOTP_CLAVE_ANTERIOR`, que solo descifra.

### Activar y recuperar

Activar son dos pasos (`totp.service.ts:105` y `:125`). `POST /auth/totp/enrolar`, con tu contraseña actual, guarda un secreto **pendiente** (caduca a los 10 minutos) y devuelve **una sola vez** el URI `otpauth://…`, que el navegador dibuja como QR. `POST /auth/totp/confirmar` activa el factor solo con un primer código correcto. Así nadie se queda fuera por escanear mal.

Al confirmar nacen 10 **códigos de recuperación** (`XXXX-XXXX-XXXX`, 60 bits cada uno). Se muestran una vez («Ya guardé mis códigos»). En la BD solo está su **HMAC-SHA-256** con una subclave HKDF de `TOTP_CLAVE` (`recuperacion.ts:32`): un volcado no sirve para probar códigos. Cada uno vale una vez (`UPDATE … WHERE usado_en IS NULL`) y se pueden regenerar con contraseña y código.

## 5. Login en dos pasos: la sesión «pendiente»

Con TOTP activo, el login tiene dos mitades. Si no hay sesión entre ambas, no hay dónde recordar que la contraseña fue correcta. Si hay una sesión normal, esa persona ya está dentro sin código. 029 crea un tercer tipo: `auth.sesion.factor`.

| `factor` | Significa | Puede hacer |
|---|---|---|
| `pendiente` | Contraseña correcta, falta el código. Dura 5 minutos, sin estudio. | Solo verificar el código o salir. |
| `verificado` | Pasó el segundo factor. | Lo que su rol permita. |
| `sin_factor` | Sesión sin TOTP o anterior al despliegue. | Todo, salvo lo que exija el factor (sección 6). |

El guard de sesión solo deja pasar una `pendiente` a rutas marcadas `@PermitirPendiente()` (`sesion.guard.ts:37`): verificar y salir. Incluso `GET /auth/sesion` responde 401. Al verificar, la sesión **rota**: la pendiente se revoca y nace una `verificado` de 12 horas con token nuevo. La pantalla es `/login`, con el título «Verificación en dos pasos», el campo «Código de verificación» y el enlace «Usar un código de recuperación».

### Reservar el intento antes de evaluarlo

Un código de 6 dígitos tiene un millón de posibilidades. El freno es el contador de 004 (al 5.º fallo, 15 minutos de bloqueo). Pero si el servidor primero evalúa y luego cuenta, 20 peticiones simultáneas se evalúan antes de que alguna registre su fallo.

029 invierte el orden. `TotpService.verificar` (`totp.service.ts:57`) llama primero a `reservar` (`:184`), que ejecuta `auth.totp_intento_reservar` (`0078_cuenta_segura.sql:323`):

```sql
  f.fallos := f.fallos + 1;
  IF f.fallos >= 5 THEN
    f.bloqueado_hasta := now() + interval '15 minutes';
    IF s.factor = 'pendiente' THEN
      UPDATE auth.sesion x SET revocada_en = now(), motivo = 'totp' WHERE x.id = s.id;
    END IF;
  END IF;
```

La función suma el intento **antes** de mirar el código y serializa con `FOR UPDATE`. El quinto bloquea la cuenta, revoca la sesión pendiente y **no se evalúa**, aunque fuera correcto. El éxito reinicia el contador. Resultado medido (CA-3): 20 intentos concurrentes no dan más de 5 evaluaciones. El costo aceptado: quien conoce tu contraseña puede bloquearte 15 minutos, igual que en 004.

Y todo fallo es el mismo fallo. `evaluar` (`totp.service.ts:194`) responde `codigo_invalido` ante sin secreto, pendiente vencido, clave desconocida o código equivocado. Quien prueba no distingue.

## 6. Exigencia del factor, sesiones y operador

### ¿Quién está obligado?

`packages/shared/src/auth/seguridad.ts:107`:

```ts
export function factorExigido(o: { plataforma: boolean; rolSistema: Rol | null; permisos: readonly Permiso[] }): boolean {
  if (o.plataforma) return true;
  if (o.rolSistema !== null) return ROLES_EXIGEN.includes(o.rolSistema);
  return o.permisos.some((p) => PERMISOS_EXIGEN.includes(p));
}
```

Se exige al super-admin, al Dueño y al Administrador. En un rol propio (módulo 23), si tiene `usuarios.gestionar`, `roles.gestionar`, `plan.gestionar` o `credenciales.editar`. Con la spec 030 se evalúan los permisos **efectivos** (`exigencia.ts:20`): si un rol gana un permiso sensible, sus miembros quedan exigidos en la siguiente petición.

La regla existe **dos veces**: en TypeScript y en SQL (`auth.totp_desactivar` impide desactivar el factor a quien lo tiene exigido). Para que no diverjan, ambas se prueban con la misma tabla, `CASOS_FACTOR_EXIGIDO`.

Si falta el factor, el backend responde **403 `segundo_factor_requerido`** en toda ruta de plataforma y en todo estudio cuyo rol lo exige. Solo quedan abiertas: ver la sesión, elegir estudio, enrolar, confirmar y salir. No hay plazo de gracia. La pantalla dice: «Tu cuenta exige la verificación en dos pasos. Actívala para continuar.».

### Sesiones y dispositivos

«Mi cuenta → Seguridad» (`/cuenta/seguridad`) tiene la tarjeta «Verificación en dos pasos» (botones «Activar la verificación en dos pasos», «Desactivar la verificación en dos pasos» y «Generar códigos de recuperación nuevos») y la tarjeta «Sesiones activas». Cada sesión muestra dispositivo, red, «Último uso» y, si es la tuya, «Esta sesión». Tiene «Revocar», y hay un «Revocar las demás sesiones».

Lo guardado es mínimo a propósito (U6). `dispositivo.ts` reduce el *user agent* a «Chrome en Windows» o «Safari en iOS» desde una **lista cerrada**; lo demás es «Otro». La IP se trunca **antes** de guardarse: `203.0.113.45` queda `203.0.113.0/24`. Revocar un id ajeno, inexistente o ya revocado responde igual (204).

### Cuando pierdes el teléfono

Si pierdes el teléfono **y** los 10 códigos, la web no te deja entrar. Es intencional: un botón de «olvidé mi segundo factor» sería la puerta del atacante. Queda una salida humana para el operador (U5):

```bash
pnpm db:totp-restablecer --correo contador@ejemplo.pe
```

El comando (`packages/db/src/cli/totp-restablecer.ts`) usa la conexión de migraciones y llama a `auth.totp_restablecer` (`0078_cuenta_segura.sql:592`), que **solo** ejecuta `contapp_migrator`. En una transacción borra el TOTP y los códigos, revoca todas las sesiones, deja el evento `totp_restablecido` en `auth.cuenta_evento` y avisa por correo. No toca la contraseña. La salida es una línea fija, exista o no el correo: el comando tampoco sirve para averiguar quién está registrado.

Los eventos de cuenta van a su propia tabla porque la auditoría de 017 es por estudio y un super-admin no pertenece a ninguno. Cada hecho (activar, desactivar, usar un código de recuperación, restablecer) manda un aviso desde `packages/correo/src/seguridad.ts`: texto plano, **sin códigos, secretos ni enlaces de acción**. Un «confirma tu cuenta» falsificado sería phishing perfecto.

## 7. Lo que enseñaron los hallazgos

**H-028-2-6 · una URL en la razón social.** «PAGUE SU COACTIVA EN https://sunat-pagos.example/pagar» salía tal cual y el cliente de correo la volvía enlace dentro de un aviso legítimo. Corrección: `lineaUsuario` la neutraliza. *Lección:* el nombre de un cliente también es entrada no confiable.

**H-028-2-5 · el asunto contaba mal.** Con 500 críticos de 40 clientes, el asunto contaba solo los de las 20 líneas mostradas. Ahora cuenta los clientes de **todos** los avisos.

**H-028-1-5 · el enlace de baja se reusaba.** Un correo reenviado, o un escáner que hace el `POST` de RFC 8058, apagaba otra vez un aviso ya reactivado. Decisión del usuario: token de un solo uso, que además caduca si cambias esa preferencia en la app.

**H-028-1-7 · CSRF en la baja.** La exención de origen cubría toda la ruta `POST /correo/baja`. Ahora solo el cuerpo exacto `List-Unsubscribe=One-Click`, sin `Origin`, queda exento; el botón exige el origen propio.

**H-028-1-1 y H-028-2-2 · el candado del ciclo.** Un worker apagado a mitad de un ciclo dejaba el candado unos 5 minutos, y R-14 promete el primer aviso en menos de 1. Ahora dura 90 s, se renueva tras cada estudio y se suelta al cerrar el proceso.

**H-029-1a-1 · rutas fuera de la lista cerrada.** Una sesión `sin_factor` de un Dueño usaba `GET /auth/sesiones` y `POST /auth/contrasena`. *Lección:* una lista cerrada se prueba contra **todas** las rutas, no contra las que uno recuerda.

**H-029-1b-1, H-029-2-1 y H-029-2-2 · el bloqueo se levantaba solo.** `recuperacion_consumir` y `contrasena_cambiar` reiniciaban el contador de intentos de 004, y con él el bloqueo de 5 códigos erróneos. Corregido en las migraciones 0080 y 0081.

Dos riesgos bajos quedaron **aceptados** por el usuario: funciones anteriores a 029 que aceptan una sesión `pendiente` (el guard HTTP responde 401 antes) e `intento_acierto` sin reserva (`it.fails`: una prueba que debe fallar y avisa si algún día pasa).

## Práctica

**A. Verificar el algoritmo con los vectores del RFC 6238** (solo `node`):

```bash
node -e '
const c = require("node:crypto");
function cod(s, p) { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(p));
  const h = c.createHmac("sha1", s).update(b).digest(); const o = h[19] & 15;
  const n = ((h[o] & 0x7f) << 24) | (h[o+1] << 16) | (h[o+2] << 8) | h[o+3];
  return String(n % 1e6).padStart(6, "0"); }
const s = Buffer.from("12345678901234567890");
console.log(cod(s, Math.floor(59/30)), cod(s, Math.floor(1111111109/30)), cod(s, Math.floor(1234567890/30)));'
# 287082 081804 005924
```

Los dos primeros son los últimos 6 dígitos de los vectores `94287082` y `07081804` del apéndice B del RFC, los que usa `rfc6238.spec.ts`.

**B. Correr las pruebas puras** (sin PostgreSQL ni Redis):

```bash
pnpm --filter @contapp/backend exec vitest run src/modules/auth/totp/rfc6238.spec.ts src/modules/auth/totp/cifrado.spec.ts src/modules/auth/totp/recuperacion.spec.ts
#       Tests  99 passed (99)
pnpm --filter @contapp/correo exec vitest run
#       Tests  118 passed (118)
pnpm --filter @contapp/domain exec vitest run src/correo
#       Tests  282 passed (282)
```

**C. Generar una `TOTP_CLAVE` propia**: `echo "1:$(openssl rand -base64 32)"`. Nunca uses en producción la del `.env.example`.

**D. Ver los envíos de correo** (con la app levantada, `psql` como `postgres`; solo lectura, **no se ejecutó al escribir este módulo**):

```sql
SELECT origen, tipo, estado, motivo, count(*) AS envios
FROM correo_envio GROUP BY origen, tipo, estado, motivo ORDER BY envios DESC;
```

Deberías ver sobre todo `enviado`, y `omitido` con motivos como `preferencia_apagada` o `sin_plan`. Un `fallido` con motivo `transporte` indica tres intentos rechazados por el SMTP.

**E. Ver el estado del TOTP sin ver secretos** (misma advertencia):

```sql
SELECT u.email, (t.activo_cifrado IS NOT NULL) AS activo,
       (SELECT count(*) FROM auth.totp_recuperacion r WHERE r.usuario_id = u.id AND r.usado_en IS NULL) AS codigos_sin_usar
FROM public.usuario u LEFT JOIN auth.totp t ON t.usuario_id = u.id ORDER BY u.email;
```

`ua@seed.contapp.test` y `uab@seed.contapp.test` salen con `activo = false` hasta que alguien enrole el factor.

**F. Probar con Mailpit.** Corre `docker compose up mailpit`, pon `CORREO_PROVIDER=smtp`, un `CORREO_REMITENTE` y `SMTP_URL=smtp://localhost:1025`, y activa el factor en «Mi cuenta → Seguridad». En `http://localhost:8025` debería aparecer «Activaste la verificación en dos pasos en ContApp». <!-- VERIFICAR: valor de CORREO_REMITENTE aceptado en local y comportamiento de Mailpit al levantarlo desde cero -->

## Impacto en ContApp

- Una contraseña filtrada ya no abre el panel del super-admin ni un estudio con rol sensible.
- El contador se entera de una coactiva en minutos, sin que el correo exponga RUC ni montos.
- Un volcado de la base no permite generar códigos TOTP ni probar los de recuperación: faltan `TOTP_CLAVE` y la KEK.
- Preferencias, envíos y tope son por (usuario, estudio) y están bajo RLS (módulo 03).
- El backend sigue sin enviar avisos ni descifrar claves SOL.

## Errores comunes

- **«No me llega el aviso.»** Revisa la preferencia en `/cuenta/correo`, que el estudio tenga plan o prueba, que el cliente esté visible para ti y que no pasaste el tope de 30.
- **«El código TOTP sale siempre incorrecto.»** Casi siempre es el reloj del teléfono desfasado más de 30 segundos.
- **«Cambié `TOTP_CLAVE` y nadie entra.»** Subiste la versión sin dejar la anterior en `TOTP_CLAVE_ANTERIOR`.
- **«El backend no arranca.»** Falta `TOTP_CLAVE` o, en producción, es la del ejemplo.
- **«Quiero un botón “activar mi cuenta” en el correo.»** No: los avisos de seguridad no llevan enlaces de acción. Solo el de baja actúa sin sesión.

## Ejercicios

1. ¿Por qué `CorreoSmtp.enviar` lanza un `CorreoNoEnviadoError` sin la causa original?
2. Alguien con tu contraseña lanza 20 peticiones simultáneas al paso de código. ¿Cuántos códigos se evalúan como máximo y por qué?
3. ¿Qué pasa si copias el `activo_cifrado` de un usuario a la fila de otro?
4. Tu estudio pasó el tope de 30 correos inmediatos. ¿Se pierde el aviso 31?
5. ¿Por qué `/baja` no hace ninguna petición al cargar y espera el botón «Darme de baja»?

<details><summary>Solución</summary>

1. Porque el error del transporte puede contener `SMTP_URL`, que puede llevar la contraseña del servidor de correo. Solo queda un mensaje fijo (R-8, CA-6).
2. Como máximo 5. `totp_intento_reservar` suma el intento **antes** de evaluar y serializa con `FOR UPDATE`. El quinto bloquea la cuenta y revoca la sesión pendiente (CA-3).
3. El descifrado falla: la etiqueta GCM cubre el AAD, que es el `usuario_id`, y con otro id no coincide. Hacia fuera sale como `codigo_invalido`.
4. No. Queda diferido y sale en el resumen diario, o en «Avisos pendientes» si apagas el resumen (R-14, H-028-1-4).
5. Porque los filtros de correo abren enlaces. Un `GET` que diera de baja apagaría avisos sin que el usuario lo decida (D-4). La página responde igual con un token válido o inválido.

</details>

## Para profundizar

- Specs: [028](../specs/028-correo-avisos/spec.md) (con `plan.md`, contratos y tablas 0073, y `cierre.md`) y [029](../specs/029-cuenta-segura/spec.md) (con `plan.md` y `resultados.md`).
- Código: `packages/correo/src/`, `packages/domain/src/correo/`, `apps/worker/src/trabajos/procesadores/{programar-correo,enviar-correo}.ts`, `apps/backend/src/modules/auth/totp/` y las migraciones `0073`, `0078` a `0081`.
- `docs/specs/HALLAZGOS.md` (filas de 029); los hallazgos de 028 están en `docs/specs/028-correo-avisos/tasks.md`.
- Módulo [07](07-seguridad-cifrado-y-sesiones.md) para AES-GCM y sesiones; módulo [23](23-roles-auditoria-y-plataforma.md) para los roles propios que activan la exigencia del factor.
