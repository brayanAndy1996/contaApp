# 01 · Preparar tu entorno de prueba

> Anterior: [00 · Índice](00-indice.md) · Siguiente: [02 · Entrar a ContApp](02-entrar-a-contapp.md) · Índice: [00-indice.md](00-indice.md)

Al terminar este módulo tendrás ContApp funcionando en tu computadora, con dos estudios de prueba, sus usuarios y un super-admin. Sabrás dónde leer los correos que envía el sistema (confirmaciones, invitaciones, recuperación de contraseña), cómo apagarlo y cómo empezar de cero.

## Para qué sirve

Antes de usar ContApp con tu equipo necesitas un lugar seguro donde probarlo: tu propia computadora. Es como armar un «estudio de práctica» con clientes ficticios, donde puedes equivocarte sin consecuencias.

El entorno de prueba tiene dos partes:

- **Servicios** que corren en Docker: la base de datos (PostgreSQL 17), Redis 7 (la cola de trabajos) y Mailpit (un buzón de correo de mentira).
- **Las tres aplicaciones** de ContApp, que corren con `pnpm`: la web (lo que ves en el navegador), el backend (las reglas y la seguridad) y el worker (las tareas en segundo plano).

Lo que se conecta con SUNAT está **simulado por defecto**: nada sale a internet. Solo la descarga del SIRE, la entrada a SOL y el envío a SUNAT pueden conectarse de verdad, y únicamente si tú lo enciendes con una variable (`SIRE_CLIENT=http`, `SOL_PORTAL=playwright`, `SIRE_ESCRITURA=http`; [módulo 19](19-sire-real.md)). Lo explica el [índice](00-indice.md#antes-de-empezar-lee-esto).

## Quién puede usarlo

Este módulo no depende de un rol dentro de ContApp: lo hace la persona que instala el sistema en su computadora.

| Quién | Qué hace en este módulo |
|---|---|
| Quien instala (tú) | Instala las herramientas, levanta los servicios, carga los datos de prueba y arranca ContApp. Necesita permiso de administrador en su computadora para instalar Docker. |
| Super-admin de plataforma | Lo crea el seed (o el comando `pnpm db:plataforma-alta`). Gestiona planes y estudios; lo verás en el [módulo 04](04-planes-y-limites.md). |
| Usuarios de los estudios de prueba | Los crea el seed con su rol. Los usarás en los módulos siguientes. |

## Antes de empezar

Necesitas instalado:

| Herramienta | Versión | Para qué | Cómo comprobarla |
|---|---|---|---|
| Node.js | 24.x (`>=24.1.0 <25`) | Correr las aplicaciones | `node -v` muestra `v24.…` |
| pnpm | 10.x (`>=10.12.1 <11`; el proyecto fija `pnpm@10.12.1`) | Instalar y arrancar el proyecto | `pnpm -v` muestra `10.…` |
| Docker con Compose v2 | Docker Desktop actual (la spec 019 se probó con Docker 29) | Levantar PostgreSQL, Redis y Mailpit | `docker compose version` |
| Git | cualquiera reciente | Descargar el código | `git --version` |
| Navegador | Chrome, Edge o Firefox | Usar ContApp | — |

Las versiones exactas de Node y pnpm están en el campo `engines` del `package.json` de la raíz. Para instalar pnpm en Windows: `corepack enable` y luego `corepack prepare pnpm@10.12.1 --activate` (ver el [curso técnico](../curso/00-indice.md#lo-que-necesitas-instalado)).

Ten a mano el código del proyecto: clónalo desde el repositorio que te compartió el equipo y abre una terminal en su carpeta raíz (la que tiene `package.json` y `docker-compose.yml`).

## Paso a paso

### Crear tu archivo de configuración `.env`

1. En la raíz del proyecto, copia el archivo de ejemplo:
   - En Linux, macOS o Git Bash: `cp .env.example .env`
   - En PowerShell: `Copy-Item .env.example .env`
2. Abre el `.env` y cambia **solo estas dos líneas**, para que los archivos generados y los XML se guarden en una carpeta de tu disco:
   ```
   STORAGE=local
   STORAGE_DIR=/ruta/completa/a/contaApp/storage
   ```
   Usa la ruta **completa** de la carpeta del proyecto más `/storage` (en Windows, por ejemplo, `C:/Users/tu-usuario/contaApp/storage`). La carpeta `storage/` ya está ignorada por git.
3. Deja todo lo demás como está. Los valores de ejemplo ya apuntan a los servicios de Docker, dejan los adaptadores de SUNAT en `mock` y traen una clave de desarrollo para el segundo factor (`TOTP_CLAVE`). La tabla «Variables del `.env`» (más abajo, en «Qué ves en pantalla») explica cada una.

> **Por qué cambiar `STORAGE`.** Con el valor de ejemplo (`STORAGE=mock`) cada programa guarda los archivos en su propia memoria: el worker guarda el ZIP generado y los XML, y el backend, que es quien te los entrega, no los encuentra. El resultado es que «Descargar» una versión del archivo falla (`archivo_alterado`) y «Descargar XML» en la lupa también puede fallar. Lo comprobamos en una prueba real. Con `STORAGE=local` y una ruta completa, los dos programas usan la misma carpeta. La ruta tiene que ser completa porque el backend y el worker arrancan cada uno desde su propia carpeta: con `./storage` cada uno usaría una distinta.

> **`TOTP_CLAVE` es obligatoria.** Con ella ContApp cifra el secreto de la verificación en dos pasos ([módulo 17](17-seguridad-de-tu-cuenta.md)). Sin esa línea, el backend no arranca y dice `Entorno inválido: TOTP_CLAVE`. El valor de `.env.example` sirve solo para tu computadora: es público, y en producción ContApp lo rechaza. Para una propia: `echo "1:$(openssl rand -base64 32)"`. Si cambias la clave después de activar la verificación de alguien, esa persona tendrá que activarla de nuevo.

**Resultado esperado:** existe un archivo `.env` en la raíz. Ese archivo no se sube al repositorio (está en `.gitignore`) y **no se comparte**: tiene contraseñas, aunque sean de desarrollo.

### Instalar las dependencias

1. Ejecuta `pnpm install`.
2. Espera a que termine. La primera vez descarga muchos paquetes y puede tardar varios minutos.

**Resultado esperado:** termina sin errores y aparece la carpeta `node_modules`.

### Levantar los servicios (PostgreSQL, Redis y Mailpit)

1. Abre Docker Desktop y espera a que diga que está en ejecución.
2. Ejecuta `pnpm servicios:up` (equivale a `docker compose up -d --wait`).

**Resultado esperado:** el comando espera a que los tres servicios estén sanos y devuelve el control. En Docker Desktop verás el proyecto `contapp` con `postgres`, `redis` y `mailpit` en marcha.

### Compilar y preparar la base de datos

1. Ejecuta `pnpm build`. Compila todos los paquetes; los comandos de base de datos usan lo compilado (`dist/`), así que este paso es obligatorio la primera vez y cada vez que actualices el código.
2. Ejecuta `pnpm db:migrate`. Crea las tablas, las reglas de seguridad y los planes. Puedes repetirlo sin riesgo.
3. Ejecuta `pnpm db:seed`. Carga los estudios, usuarios y clientes de prueba. También se puede repetir: no duplica nada.

**Resultado esperado:** los tres comandos terminan sin mensajes de error. `db:migrate` y `db:seed` leen el `.env` por su cuenta.

### Arrancar ContApp

El backend y el worker **no leen el archivo `.env` por sí solos**: necesitan que sus variables estén cargadas en la terminal desde la que los arrancas. Además, Turbo (lo que hay detrás de `pnpm dev`) por defecto no pasa esas variables a las aplicaciones; por eso se agrega `--env-mode=loose`.

El frontend se arranca **en otra terminal, sin cargar el `.env`**. El `.env` trae `PORT=4000`, que es el puerto del backend; si el frontend lo hereda, intenta usar el mismo puerto y el backend falla con `EADDRINUSE: address already in use :::4000`. Sin el `.env`, el frontend usa el puerto 3000 y busca el backend en `http://localhost:4000`, que es justo lo que necesitas.

**Terminal 1: backend y worker**

1. Carga el `.env` en la terminal:
   - En Linux, macOS o Git Bash:
     ```bash
     set -a; . ./.env; set +a
     ```
   - En PowerShell (copia la línea completa):
     ```powershell
     Get-Content .env | Where-Object { $_ -match '^[A-Za-z_][A-Za-z0-9_]*=' } | ForEach-Object { $n, $v = $_ -split '=', 2; [Environment]::SetEnvironmentVariable($n, $v, 'Process') }
     ```
2. En **esa misma terminal**, arranca solo el backend y el worker:
   ```bash
   pnpm dev --env-mode=loose --filter=@contapp/backend --filter=@contapp/worker
   ```
3. Espera a ver las líneas `Nest application successfully started` (backend) y `Worker iniciado` (worker).

**Terminal 2: frontend**

1. Abre una terminal nueva en la carpeta del proyecto. **No** cargues el `.env` en ella.
2. Ejecuta:
   ```bash
   pnpm --filter @contapp/frontend dev
   ```
3. Cuando diga `Ready`, abre `http://localhost:3000` en el navegador. Usa siempre `localhost`, no `127.0.0.1` (ver «Problemas frecuentes»).

**Resultado esperado:** el navegador te lleva a la pantalla «Ingresar a ContApp». Deja las dos terminales abiertas mientras usas ContApp: ahí aparecen los errores y, con `CORREO_PROVIDER=consola`, los correos (en la terminal 1).

> Esta forma de arranque la probamos de punta a punta con PostgreSQL, Redis y los datos del seed.

### Entrar con un usuario de prueba

1. En «Ingresar a ContApp», escribe el correo `ua@seed.contapp.test`.
2. En «Contraseña» escribe `desarrollo-contapp-2026` (es la contraseña de desarrollo del seed; solo sirve en tu entorno local).
3. Haz clic en «Ingresar».

**Resultado esperado:** entras con la contraseña al «Estudio A (seed)», porque ese usuario pertenece a un solo estudio. El inicio muestra «Plan Corporativo», «RUCs: 3 de 600» y «Usuarios: 2 de ilimitado».

> **Dueños, Administradores y super-admin deben activar la verificación en dos pasos.** `ua@seed.contapp.test` es Dueño: ContApp lo lleva a «Seguridad» con el aviso «Tu cuenta exige la verificación en dos pasos. Actívala para continuar.» hasta que la actives con una aplicación autenticadora. Hazlo una vez ([módulo 17](17-seguridad-de-tu-cuenta.md)); desde entonces cada ingreso pide el código. `uab@seed.contapp.test` (Contador) no la necesita.
### Crear otro super-admin (opcional)

El seed ya trae un super-admin (`plataforma@seed.contapp.test`). Si quieres otro con tu propio correo y contraseña:

1. Elige una contraseña de prueba de 12 a 128 caracteres que no sea común.
2. Ejecuta, según tu terminal:
   - Linux, macOS o Git Bash:
     ```bash
     CONTAPP_PLATAFORMA_CONTRASENA='mi-clave-de-prueba-2026' pnpm db:plataforma-alta --correo admin@prueba.test --nombre "Admin de prueba"
     ```
   - PowerShell:
     ```powershell
     $env:CONTAPP_PLATAFORMA_CONTRASENA = 'mi-clave-de-prueba-2026'
     pnpm db:plataforma-alta --correo admin@prueba.test --nombre "Admin de prueba"
     Remove-Item Env:CONTAPP_PLATAFORMA_CONTRASENA
     ```

**Resultado esperado:** el comando responde `super-admin creado`. Si el correo ya era de un usuario, responde `super-admin agregado` y no toca su contraseña. Si lo repites, responde `sin cambios`. El comando nunca muestra la contraseña.

El super-admin también debe activar la verificación en dos pasos al primer ingreso: sin ella, el panel de plataforma le responde que no tiene permiso. Si pierdes el teléfono de prueba, el operador puede borrarla con `pnpm db:totp-restablecer --correo <correo>` (revoca las sesiones de esa cuenta y deja un evento). Lo mismo vale si cambias de `TOTP_CLAVE` y quieres reenrolar.

### Ver los correos que envía ContApp

ContApp envía correos para confirmar el registro, invitar, recuperar la contraseña y avisar de un bloqueo o de un cambio de contraseña. También envía avisos de hechos críticos (por ejemplo un mensaje crítico del buzón SOL o una credencial rechazada) y un resumen diario; cada persona elige cuáles recibe en «Correo» dentro de su cuenta. Esos avisos los envía el worker. Dónde los ves depende de `CORREO_PROVIDER` en el `.env`:

| `CORREO_PROVIDER` | Dónde aparece el correo | Cómo se ve |
|---|---|---|
| `consola` (el valor de `.env.example`) | En la terminal 1 (backend y worker), dentro de la salida del backend | Un bloque que empieza con `[correo:consola]`, seguido de `para:`, `asunto:` y el texto con el enlace |
| `smtp` | En Mailpit: abre `http://localhost:8025` | Una bandeja de entrada como la de cualquier correo web |

Para usar Mailpit:

1. Edita el `.env` y deja estas tres líneas así:
   ```text
   CORREO_PROVIDER=smtp
   CORREO_REMITENTE=contapp@prueba.test
   SMTP_URL=smtp://localhost:1025
   ```
2. Detén la terminal 1 (Ctrl+C), vuelve a cargar el `.env` y arranca otra vez el backend y el worker.

**Resultado esperado:** al pedir, por ejemplo, la recuperación de contraseña, el correo «ContApp: restablece tu contraseña» aparece en Mailpit. Con `smtp`, `CORREO_REMITENTE` es obligatorio: si lo dejas vacío, el backend no arranca.

### Apagar ContApp

1. En las dos terminales (backend y worker, y frontend), presiona Ctrl+C.
2. Ejecuta `pnpm servicios:down`.

**Resultado esperado:** los contenedores se detienen. **Los datos se conservan**: la próxima vez basta con `pnpm servicios:up` y arrancar las dos terminales como en «Arrancar ContApp».

### Actualizar ContApp a la última versión

El equipo sigue agregando funciones a ContApp (por ejemplo buzones SOL, reglas aprendidas o el diseño nuevo). Cada vez que se fusiona una spec en `main`, tu copia local queda atrás. Sigue estos pasos para ponerla al día **sin perder tus datos de prueba**: clientes, correcciones y versiones generadas se conservan.

1. **Detén ContApp.** En las dos terminales (backend y worker, y frontend), presiona Ctrl+C. Deja los servicios de Docker como estén.
2. **Revisa si cambiaste archivos del proyecto.** En la carpeta del proyecto:
   ```bash
   git status
   ```
   - Si dice `nothing to commit, working tree clean`, sigue al paso 3. Tu `.env` no aparece porque git lo ignora: no se toca al actualizar.
   - Si lista archivos modificados que quieres conservar, guárdalos aparte con `git stash`. Al terminar los recuperas con `git stash pop`. Si no los necesitas, descártalos con `git restore .`.
3. **Baja la última versión.**
   ```bash
   git checkout main
   ```
   ```bash
   git pull origin main
   ```
4. **Compara tu `.env` con el de ejemplo.** Si una versión nueva agrega variables, `.env.example` las trae y tu `.env` no. Lista las que te faltan:
   - En PowerShell:
     ```powershell
     Compare-Object (Get-Content .env.example | Select-String '^[A-Z0-9_]+=' | ForEach-Object { ($_ -split '=')[0] }) (Get-Content .env | Select-String '^[A-Z0-9_]+=' | ForEach-Object { ($_ -split '=')[0] }) | Where-Object SideIndicator -eq '<='
     ```
   - En Git Bash, Linux o macOS:
     ```bash
     comm -23 <(grep -oE '^[A-Z0-9_]+' .env.example | sort -u) <(grep -oE '^[A-Z0-9_]+' .env | sort -u)
     ```
   Si sale alguna, copia esa línea de `.env.example` a tu `.env`. Un caso típico es `TOTP_CLAVE` (spec 029): **agrégala a tu `.env`**, porque sin ella el backend no arranca. En `.env.example` ya viene con un valor solo de desarrollo; cópialo tal cual. Las líneas que empiezan con `#` son opcionales y no aparecen en la lista. **No reemplaces tu `.env` entero**: perderías tus ajustes, como `STORAGE=local`, `STORAGE_DIR` o un puerto distinto de PostgreSQL.
5. **Instala las dependencias nuevas.**
   ```bash
   pnpm install
   ```
6. **Levanta los servicios** (si ya están arriba, no pasa nada).
   ```bash
   pnpm servicios:up
   ```
7. **Compila los paquetes.** Los comandos de base de datos usan el código compilado, así que este paso va antes de migrar.
   ```bash
   pnpm build
   ```
8. **Aplica las migraciones nuevas.** Solo agrega lo que falta (tablas y columnas de las specs nuevas); tus datos se quedan.
   ```bash
   pnpm db:migrate
   ```
   No hace falta volver a ejecutar `pnpm db:seed`.

   **Si los RUC de tus clientes del seed no coinciden con la tabla «Estudios y clientes del seed»**, tu base es anterior al cambio de RUC de prueba: `pnpm db:seed` no actualiza las filas que ya existen. Cámbialos una sola vez, sin perder datos (si cambiaste `POSTGRES_USER`, ponlo en `-U`):
   ```bash
   docker compose exec -T postgres psql -U postgres -d contapp -c "update cliente c set ruc = n.ruc from (values ('3a1','20701000260'),('3a2','20701000138'),('3a3','20701000545'),('3b1','20701000260'),('3b2','20701000464')) n(s, ruc) where c.id = ('01920000-0000-7000-8000-000000000' || n.s)::uuid;"
   ```
   Debe responder `UPDATE 5` (menos si eliminaste alguno). La otra opción es «Empezar de cero».
9. **Arranca ContApp** como en «Arrancar ContApp»: terminal 1 con el `.env` cargado para el backend y el worker, terminal 2 sin `.env` para el frontend.
10. **Recarga el navegador sin caché** con Ctrl+Shift+R (en macOS, Cmd+Shift+R), para no ver pantallas de la versión anterior.

**Resultado esperado:** `pnpm db:migrate` termina con `migrar: OK`, el backend muestra `Nest application successfully started`, el worker `Worker iniciado`, y al entrar ves las funciones nuevas con tus datos de antes.

**Para saber qué trajo la actualización:**
- El tablero `docs/specs/ESTADO.md` lista cada spec con su estado («hecha», «pendiente») y un resumen de lo que entregó.
- `git log --oneline -20` muestra los últimos cambios; los que dicen `Merge spec/…` son specs completas.
- El índice de esta guía ([00](00-indice.md)) indica qué módulos cubren cada función.

**Si algo falla al actualizar:**

| Síntoma | Causa | Solución |
|---|---|---|
| `git pull` dice `Your local changes … would be overwritten by merge` | Modificaste archivos del proyecto. | Paso 2: `git stash`, vuelve a hacer `git pull` y luego `git stash pop`. |
| `pnpm db:migrate` falla con `connect ECONNREFUSED` | PostgreSQL no está arriba o tu `.env` apunta a otro puerto. | `pnpm servicios:up` y revisa que el puerto de `MIGRATIONS_DATABASE_URL` sea el de `POSTGRES_PORT`. |
| `pnpm db:migrate` falla con `Cannot find module …/dist/cli/migrar.js` | Saltaste el paso 7. | `pnpm build` y vuelve a migrar. |
| El backend se cae con un error de una columna o tabla que no existe | No aplicaste las migraciones nuevas. | Detén la terminal 1, `pnpm db:migrate` y arráncala de nuevo. |
| El backend o el worker se caen con `Entorno inválido: …` | La versión nueva pide una variable que tu `.env` no tiene. | Paso 4: copia esa variable de `.env.example`. |
| El navegador muestra el diseño anterior o errores sueltos | Caché del navegador o de Next.js. | Ctrl+Shift+R. Si sigue, detén la terminal 2, borra la carpeta `apps/frontend/.next` y arráncala de nuevo. |
| Quieres probar todo desde cero con la versión nueva | Tus datos viejos ya no te sirven. | Sigue «Empezar de cero» (abajo), después de actualizar. |

### Empezar de cero

Si quieres borrar todo lo que hiciste (clientes, correcciones, estudios registrados, correos de Mailpit) y volver al seed:

1. Detén las dos terminales (Ctrl+C).
2. Ejecuta `docker compose down -v`. La opción `-v` **borra** los volúmenes de PostgreSQL, Redis y Mailpit.
3. Ejecuta `pnpm servicios:up`, `pnpm db:migrate` y `pnpm db:seed`.
4. Arranca como en «Arrancar ContApp»: terminal 1 con el `.env` cargado para el backend y el worker, terminal 2 sin `.env` para el frontend.

**Resultado esperado:** ContApp vuelve a tener solo los datos del seed.

## Qué ves en pantalla

### Servicios y puertos

Todos los puertos se abren solo en tu computadora (`127.0.0.1`): nadie de tu red puede entrar.

| Servicio | Dónde | Puerto (variable del `.env`) |
|---|---|---|
| Web de ContApp (frontend) | `http://localhost:3000` | 3000 |
| Backend (API) | `http://localhost:4000` (no lo abras: la web lo usa por ti) | 4000 (`PORT`) |
| Worker | no abre puerto | — |
| PostgreSQL 17 | — | 5432 (`POSTGRES_PORT`) |
| Redis 7 | — | 6379 (`REDIS_PORT`) |
| Mailpit: buzón web | `http://localhost:8025` | 8025 (`MAILPIT_UI_PORT`) |
| Mailpit: SMTP | — | 1025 (`MAILPIT_SMTP_PORT`) |

### Usuarios del seed

Todos usan la contraseña de desarrollo `desarrollo-contapp-2026`, guardada en el repositorio **solo para pruebas locales**.

> **Dueños, Administradores y super-admin necesitan verificación en dos pasos.** Ten a mano una aplicación autenticadora en tu celular (Google Authenticator, Microsoft Authenticator u otra). Al entrar con `ua@seed.contapp.test` (Dueño), ContApp te lleva a «Seguridad» con «Tu cuenta exige la verificación en dos pasos. Actívala para continuar.» y no te deja usar nada más hasta activarla. Pulsa «Activar la verificación en dos pasos», escribe tu «Contraseña actual» y pulsa «Continuar». Escanea el QR, escribe el «Código de verificación» y pulsa «Confirmar». Guarda los 10 códigos de recuperación y pulsa «Ya guardé mis códigos». En los ingresos siguientes verás «Verificación en dos pasos»: escribe el «Código de verificación» y pulsa «Verificar», o usa «Usar un código de recuperación». Detalle en el [módulo 17](17-seguridad-de-tu-cuenta.md).

| Correo | Nombre | Estudio y rol | Qué verás al entrar |
|---|---|---|---|
| `ua@seed.contapp.test` | Usuario A | Estudio A (seed): Dueño | Entra directo al Estudio A |
| `ub@seed.contapp.test` | Usuario B | Estudio B (seed): Dueño | Entra directo al Estudio B |
| `uab@seed.contapp.test` | Usuario AB | Estudio A y Estudio B: Contador en ambos | «Elige tu estudio» con los dos |
| `usin@seed.contapp.test` | Usuario sin estudio | ninguno | «No perteneces a ningún estudio activo…» |
| `plataforma@seed.contapp.test` | Administrador de plataforma | ninguno (es super-admin) | «Elige tu estudio» con el enlace «Administración de plataforma» |

### Estudios y clientes del seed

| Estudio | Plan | Clientes (RUC · razón social) | Asignaciones |
|---|---|---|---|
| Estudio A (seed) | Corporativo, activa | `20701000260` · Cliente compartido (A) · `20701000138` · Cliente A dos · `20701000545` · Cliente A tres | Usuario AB es responsable de «Cliente compartido (A)» |
| Estudio B (seed) | Corporativo, activa | `20701000260` · Cliente compartido (B) · `20701000464` · Cliente B dos · `20601234567` · Cliente B tres | Usuario AB es responsable de «Cliente compartido (B)» |

El RUC `20701000260` está a propósito en los dos estudios: sirve para comprobar que un estudio nunca ve los datos del otro.

### Variables del `.env`

Las que importan para empezar; el resto del `.env.example` (puertos, contraseñas de desarrollo, `ARGON2_*`) puedes dejarlo igual. Si una línea de `.env.example` no está en tu `.env`, cópiala ([«Actualizar ContApp»](#actualizar-contapp-a-la-última-versión), paso 4).

| Variable | Valor de `.env.example` | Para qué sirve |
|---|---|---|
| `STORAGE`, `STORAGE_DIR` | `mock`, `./storage` | Dónde se guardan los ZIP generados y los XML. Cámbialos a `local` y a una ruta completa (ver arriba). |
| `TOTP_CLAVE` | una clave de desarrollo | **Obligatoria.** Cifra el secreto de la verificación en dos pasos. Sin ella el backend no arranca. |
| `TOTP_CLAVE_ANTERIOR` | comentada | Solo al rotar `TOTP_CLAVE`: la anterior (de otra versión) solo sirve para leer. Déjala comentada. |
| `CORREO_PROVIDER`, `CORREO_REMITENTE`, `SMTP_URL` | `consola`, vacío, `smtp://localhost:1025` | Dónde salen los correos (ver «Ver los correos»). `smtp` exige remitente y URL. |
| `APP_ORIGIN`, `BACKEND_URL`, `PORT` | `http://localhost:3000`, `http://localhost:4000`, `4000` | Direcciones de la web y del backend. No los cambies si usas `localhost`. |
| `SIRE_CLIENT` | `mock` | Fuente de las descargas del SIRE: `mock` (datos de prueba) o `http` (el SIRE real de SUNAT, solo lectura). Con `http`, lee antes el [módulo 19](19-sire-real.md). |
| `SIRE_ESCRITURA` | `off` | Envío del archivo a SUNAT (spec 032). `off` (por defecto) no envía; `mock` simula, solo para desarrollo; `http` escribe en SUNAT real. Déjala en `off`. Lee antes el [módulo 19](19-sire-real.md). |
| `SOL_PORTAL` | `mock` | Portal SOL: `mock` (simulado) o `playwright` (un navegador real en el worker: verifica la clave SOL y lee el buzón). Con `playwright`, ponla **igual en el backend y en el worker**. Lee antes el [módulo 19](19-sire-real.md). Declaraciones PDT 621 y emitidos siguen simulados. |
| `SOL_RUCS_PERMITIDOS` | comentada | Obligatoria en desarrollo con `SOL_PORTAL=playwright`: los RUC (11 dígitos, separados por comas) con los que el worker puede entrar a SOL. Con cualquier otro RUC no abre el navegador. |
| `SOL_NAVEGADOR`, `SOL_NAVEGADOR_CANAL` | comentadas | Con `playwright`: `con_ventana` (por omisión) o `sin_ventana`, porque SOL corta el navegador sin ventana; y, opcional, `msedge` o `chrome` en vez del Chromium de Playwright. En Linux, la ventana exige pantalla (`DISPLAY`, por ejemplo con Xvfb). |
| `SOL_PUERTA_BUZON` | comentada | La «puerta de producción» del buzón real: fecha `AAAA-MM-DD` del acta de la prueba autorizada. **No la fijes** sin esa acta; sin ella, en producción el buzón real no revisa ([módulo 14](14-buzones-sol.md)). |
| `WORKER_COLAS` | comentada | Qué colas consume este worker (`sire`, `sol`, `xml`, `archivos`, `programados`, `notificaciones`). Ausente = todas. El navegador solo se abre si consume `sol` y `SOL_PORTAL=playwright`. Un nombre desconocido impide arrancar. |
| `RUC_CLIENT`, `XML_PROVIDER` | `mock` | Consulta RUC y XML. Solo existe `mock`: otro valor impide arrancar el worker. |
| `KEY_PROVIDER`, `KEK_ID`, `KEK_PUBLIC_KEY_PATH`, `KEK_PRIVATE_KEY_PATH` | `mock`, `mock`, `./secrets/…` | Llave que protege las credenciales. Con `mock`, la llave privada está en el repositorio: **solo claves inventadas**. Para claves reales, `local` ([módulo 19](19-sire-real.md)). |
| `XML_SIMULADO_EN_REGLAS` | `1` | Hace que el XML simulado cuente en las reglas R-MIX y R-ISC (para ver los casos de prueba). |
| `PERMITIR_ADAPTADORES_MOCK` | comentada | Solo importa con `NODE_ENV=production`: sin ella, el worker no arranca si algún adaptador sigue en `mock`. |
| `XML_FIXTURES_DIR`, `XML_MOCK_LATENCIA_MS` | comentadas | Carpeta de XML de prueba y espera simulada por llamada, en milisegundos. |
| `SIRE_CONTRATO`, `SIRE_CONTRATO_*` | `0` y vacías | Prueba manual de la conexión con el SIRE ([módulo 19](19-sire-real.md)). Déjalas así: las claves reales van en tu terminal, **nunca** en este archivo. |

### Datos de prueba de SUNAT (`fixtures/`)

El seed **no** trae al contribuyente con propuestas. Lo crearás en el [módulo 05](05-clientes.md). Estos datos los usan los simuladores (`SIRE_CLIENT=mock`); con la conexión real del [módulo 19](19-sire-real.md) no se usan:

| Dato | Valor |
|---|---|
| Contribuyente de prueba | RUC `20700000002`, «PRUEBA CONTRIBUYENTE S.A.C.» |
| Periodo con propuestas | `202610` (octubre de 2026), compras y ventas |
| Proveedores de los casos | `20700000011` (San Juan, ISC), `20700000045` (mixta), `20700000053` (ICBPER), `20700000061` (USD), `20700000070` (zapatilla), `20700000096` (genérico) |
| Dónde están | `fixtures/rucs-prueba.json`, `fixtures/sire/` y `fixtures/xml/` (léelo en `fixtures/LEEME.md`) |

Ningún RUC ni número de comprobante de los fixtures termina en 7, 8 ni 9. Esas terminaciones están reservadas para que los simuladores devuelvan **errores a propósito**; los módulos siguientes las usan para probar los casos de error.

## Reglas y límites

| Mensaje que ves | Por qué | Qué hacer |
|---|---|---|
| `el seed de desarrollo no se ejecuta con NODE_ENV=production` | El seed trae una contraseña publicada en el repositorio; nunca se carga en producción. | Quita `NODE_ENV=production` de tu terminal o de tu `.env`. |
| `falta MIGRATIONS_DATABASE_URL` | Corriste `db:migrate`, `db:seed` o `db:plataforma-alta` sin `.env`. | Crea el `.env` desde `.env.example`. |
| `Falta DATABASE_URL para createDb` (al arrancar el backend) | El backend no recibió las variables del `.env`. | Carga el `.env` en la terminal 1 y arranca con `--env-mode=loose` (ver «Arrancar ContApp»). |
| «Descargar» una versión del archivo da error, o «Descargar XML» en la lupa (`archivo_alterado`) | `STORAGE=mock` en el `.env`: cada programa guarda los archivos en su propia memoria. | Pon `STORAGE=local` y `STORAGE_DIR` con la ruta completa (ver «Crear tu archivo de configuración `.env`») y reinicia la terminal 1. Los archivos generados antes del cambio se perdieron: reabre el periodo y genera de nuevo. |
| `EADDRINUSE: address already in use :::4000` | El frontend heredó `PORT=4000` del `.env` y ocupó el puerto del backend. | Arranca el frontend en una terminal sin el `.env` cargado (terminal 2). |
| `Entorno inválido: CORREO_REMITENTE` o `Entorno inválido: SMTP_URL` | Pusiste `CORREO_PROVIDER=smtp` sin remitente o sin URL. | Completa las dos líneas, o vuelve a `consola`. |
| `Entorno inválido: TOTP_CLAVE` (al arrancar el backend) | Falta la línea `TOTP_CLAVE` en tu `.env` o no tiene el formato `<versión>:<base64 de 32 bytes>`. | Copia la línea de `.env.example`, o genera una con `echo "1:$(openssl rand -base64 32)"`. |
| El worker no arranca y el error nombra `SIRE_CLIENT`, `SOL_PORTAL`, `RUC_CLIENT` o `XML_PROVIDER` | Esa variable tiene un valor que no existe. `SIRE_CLIENT` admite `mock` y `http`; `SOL_PORTAL`, `mock` y `playwright`; `RUC_CLIENT` y `XML_PROVIDER`, solo `mock`. | Corrige el valor y reinicia. |
| El worker no arranca y el error nombra `SOL_RUCS_PERMITIDOS`, `WORKER_COLAS` o `DISPLAY` | Con `SOL_PORTAL=playwright` en desarrollo falta `SOL_RUCS_PERMITIDOS` o tiene un RUC mal escrito; `WORKER_COLAS` lleva un nombre de cola desconocido; o en Linux falta pantalla (`DISPLAY`) para el navegador con ventana. | Corrige la variable. Si no necesitas SOL real, vuelve a `SOL_PORTAL=mock`. |
| `contraseña inválida: debe tener entre 12 y 128 caracteres` / `…es una contraseña demasiado común` | `db:plataforma-alta` aplica la misma política que la pantalla. | Elige otra contraseña. |

Otras reglas que conviene saber:

- **No ingreses claves SOL ni credenciales SIRE reales con `KEY_PROVIDER=mock`.** En ese modo se cifran con una llave de pruebas cuya parte privada está en el repositorio. Para usar claves reales hay que cambiar antes a una llave propia: lee el [módulo 19](19-sire-real.md).
- **`POSTGRES_PASSWORD` solo se aplica al crear la base.** Si la cambias en el `.env` después, no cambia en PostgreSQL: tienes que empezar de cero (`docker compose down -v`).
- **Si cambias un puerto en el `.env`, cambia también su URL** (`DATABASE_URL`, `MIGRATIONS_DATABASE_URL`, `REDIS_URL`).

## Pruébalo con los datos de prueba

1. Entra con `ua@seed.contapp.test` (si ContApp te lleva a «Seguridad», activa la verificación en dos pasos, [módulo 17](17-seguridad-de-tu-cuenta.md)). En una pantalla de escritorio, el menú lateral de la izquierda muestra arriba el selector «Estudio» con «Estudio A (seed)» y, debajo, «Clientes», «Buzones», «Trabajos», «Notificaciones», «Usuarios», «Auditoría» y «Reglas del motor»; al pie, «Cambiar contraseña» y «Cerrar sesión». En un celular, la barra inferior trae «Clientes», «Buzones», «Trabajos», «Notificaciones» y «Más»; el resto está dentro de «Más».
2. Haz clic en «Clientes». Debes ver los tres clientes del Estudio A y, en «Responsable», «Usuario AB» para «Cliente compartido (A)» y «Sin responsable» para los otros dos.
3. Haz clic en «Cerrar sesión» (al pie del menú lateral) y entra con `uab@seed.contapp.test`. Debes ver «Elige tu estudio» con «Estudio A (seed)» y «Estudio B (seed)». Elige el B: en «Clientes» solo aparece «Cliente compartido (B)», porque un Contador ve solo sus clientes asignados.
4. Cierra sesión y, en «Olvidé mi contraseña», pide el enlace para `ua@seed.contapp.test`. Busca el correo «ContApp: restablece tu contraseña» en la terminal (con `consola`) o en `http://localhost:8025` (con Mailpit). No hace falta que la cambies: basta con ver que llegó.
5. Entra con `plataforma@seed.contapp.test`. Si aún no activaste su verificación en dos pasos, ContApp te lleva a «Seguridad» ([módulo 17](17-seguridad-de-tu-cuenta.md)): actívala. Luego haz clic en «Administración de plataforma». Debes ver la tabla «Estudios» con los dos estudios del seed en «Corporativo».

## Problemas frecuentes

| Síntoma | Causa | Solución |
|---|---|---|
| `pnpm servicios:up` dice que no puede conectar con Docker | Docker Desktop no está abierto o aún está arrancando. | Ábrelo y espera a que diga que está en ejecución. Vuelve a intentarlo. |
| `pnpm servicios:up` falla con «port is already allocated» o «address already in use» | Otro programa usa 5432, 6379, 1025 u 8025 (por ejemplo, un PostgreSQL instalado antes). | Detén ese programa o cambia el puerto en el `.env` (y la URL correspondiente). |
| `pnpm servicios:up` falla con «ports are not available … bind: An attempt was made to access a socket in a way forbidden by its access permissions» | En Windows: o un PostgreSQL instalado ya usa el puerto, o Windows lo **reservó** para Hyper-V/WSL (rango excluido). Después, `pnpm db:migrate` falla con `ERR_PNPM_RECURSIVE_RUN_FIRST_FAIL` porque no hay base de datos. | En PowerShell, `netstat -ano \| findstr :5432` (¿hay un `LISTENING`?) y `netsh interface ipv4 show excludedportrange protocol=tcp` (¿un rango incluye 5432?). Elige un puerto libre, por ejemplo `15432`, y en el `.env` pon `POSTGRES_PORT=15432` y ese puerto en `MIGRATIONS_DATABASE_URL` y `DATABASE_URL`. Luego `pnpm servicios:down`, `pnpm servicios:up`, `pnpm db:migrate` y `pnpm db:seed`. Si pasa con Redis o Mailpit, cambia `REDIS_PORT` (y `REDIS_URL`) o `MAILPIT_SMTP_PORT`/`MAILPIT_UI_PORT`. |
| `pnpm db:migrate` falla con «Cannot find module …/dist/cli/migrar.js» | No compilaste. | Ejecuta `pnpm build` y repite. |
| `pnpm db:migrate` falla con «password authentication failed» | Cambiaste `POSTGRES_PASSWORD` después de crear la base. | Vuelve a la contraseña anterior o empieza de cero. |
| El backend se cae al arrancar con `Falta DATABASE_URL para createDb` | No cargaste el `.env` o arrancaste sin `--env-mode=loose`. | Carga el `.env` en esa terminal y usa `pnpm dev --env-mode=loose`. |
| Al ingresar sale «No se pudo iniciar sesión. Inténtalo de nuevo.» | Abriste `http://127.0.0.1:3000`, o el frontend arrancó en otro puerto (3001) porque el 3000 estaba ocupado: el backend solo acepta peticiones de `APP_ORIGIN` (`http://localhost:3000`). | Usa `http://localhost:3000` y libera el puerto 3000. |
| Ingresas pero vuelves a la pantalla de login | El navegador no guardó la cookie de sesión. | Usa Chrome, Edge o Firefox y entra por `localhost`. |
| No llegan los correos a Mailpit | `CORREO_PROVIDER` sigue en `consola`. | Mira la terminal, o cambia a `smtp` como se explica arriba y reinicia. |
| Los trabajos se quedan en cola | El worker no arrancó (por ejemplo, Redis apagado). | Revisa en la terminal la línea `Worker iniciado` y que `pnpm servicios:up` haya terminado bien. |

### Problemas típicos en Windows

| Síntoma | Causa | Solución |
|---|---|---|
| Docker Desktop pide WSL 2 o no arranca | Docker Desktop en Windows usa WSL 2. | En PowerShell como administrador: `wsl --install`, reinicia la PC y abre Docker Desktop otra vez. |
| «Virtualization must be enabled» | La virtualización está desactivada en la BIOS/UEFI. | Actívala (Intel VT-x o AMD-V) en la configuración de arranque del equipo. |
| El puerto 5432 está ocupado | Instalaste PostgreSQL para Windows y su servicio está activo. | Detén el servicio «postgresql-x64-17» en «Servicios», o usa `POSTGRES_PORT=5433` y cambia el puerto en `DATABASE_URL` y `MIGRATIONS_DATABASE_URL`. |
| No sabes qué programa ocupa un puerto | — | `netstat -ano \| findstr :3000` muestra el número de proceso (PID); búscalo en el Administrador de tareas. |
| `corepack enable` da «acceso denegado» | Corepack escribe en la carpeta de Node. | Abre PowerShell como administrador para ese comando. |
| `set -a` no se reconoce | Ese comando es de bash, no de PowerShell. | Usa la línea de PowerShell de «Arrancar ContApp». |
| Las variables «desaparecen» | Abriste otra ventana de terminal: cada ventana tiene sus propias variables. | Carga el `.env` en la misma ventana donde corres `pnpm dev`. |
| PowerShell no deja ejecutar `pnpm` («la ejecución de scripts está deshabilitada») | Política de ejecución de PowerShell. | `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` y abre una terminal nueva. |

## Comprueba lo aprendido

1. Ya tienes todo instalado y ayer apagaste ContApp con `pnpm servicios:down`. ¿Qué comandos ejecutas hoy para volver a usarlo?
2. Arrancas con `pnpm dev` y el backend se cae con `Falta DATABASE_URL para createDb`. ¿Qué pasó y cómo lo arreglas?
3. Quieres ver el correo de invitación en una bandeja de entrada, no en la terminal. ¿Qué cambias?
4. Hiciste muchas pruebas y quieres volver a los datos iniciales. ¿Qué comandos usas y qué se pierde?
5. ¿Con qué usuario del seed compruebas que un Contador solo ve sus clientes asignados, y cuántos clientes debe ver en el Estudio A?
6. Se fusionó una spec nueva en `main` y quieres probarla sin perder tus clientes de prueba. ¿Qué comandos ejecutas y en qué orden?

<details>
<summary>Soluciones</summary>

1. `pnpm servicios:up`; luego, en la terminal 1, cargar el `.env` y `pnpm dev --env-mode=loose --filter=@contapp/backend --filter=@contapp/worker`, y en la terminal 2 (sin `.env`) `pnpm --filter @contapp/frontend dev`. No hace falta migrar ni sembrar de nuevo: los datos se conservaron.
2. El backend no recibió las variables del `.env`: no las cargaste en la terminal, o Turbo las filtró. Carga el `.env` (bash: `set -a; . ./.env; set +a`; PowerShell: la línea del paso a paso) y arranca con `pnpm dev --env-mode=loose --filter=@contapp/backend --filter=@contapp/worker`.
3. En el `.env`: `CORREO_PROVIDER=smtp`, un `CORREO_REMITENTE` cualquiera y `SMTP_URL=smtp://localhost:1025`. Reinicias la terminal 1 con el `.env` recargado y abres `http://localhost:8025`.
4. `docker compose down -v`, `pnpm servicios:up`, `pnpm db:migrate` y `pnpm db:seed`. Se pierde todo lo que hiciste: clientes, correcciones, estudios registrados, trabajos y correos de Mailpit.
5. Con `uab@seed.contapp.test` (Contador). En el Estudio A ve un solo cliente: «Cliente compartido (A)», del que es responsable.
6. Detener las dos terminales; `git status` (y `git stash` si cambiaste algo); `git checkout main` y `git pull origin main`; comparar el `.env` con `.env.example`; `pnpm install`, `pnpm servicios:up`, `pnpm build` y `pnpm db:migrate`; arrancar las dos terminales y recargar con Ctrl+Shift+R. No se ejecuta `pnpm db:seed` ni `docker compose down -v`, que borraría los datos.

</details>

## Para saber más

- Curso técnico: [00 · Índice (instalación y primeros comandos)](../curso/00-indice.md) · [01 · Arquitectura general](../curso/01-arquitectura-general.md)
- Spec: [`docs/specs/019-docker-local/spec.md`](../specs/019-docker-local/spec.md) (entorno local con Docker) · [`docs/specs/009-adaptadores-mock/spec.md`](../specs/009-adaptadores-mock/spec.md) (simuladores y fixtures)
- Datos de prueba: [`fixtures/LEEME.md`](../../fixtures/LEEME.md)
- Requisitos: RNF-081 (entorno local con Docker).
