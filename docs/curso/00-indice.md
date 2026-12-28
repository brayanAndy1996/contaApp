# Curso ContApp: entender la tecnología por dentro

Bienvenido. Este curso explica, con el código real de este repositorio, **qué hace cada pieza de ContApp, por qué se eligió y qué pasaría si no estuviera**. Está pensado para ti, dueño del proyecto: sabes programar algo, pero PostgreSQL, RLS, Redis, BullMQ, NestJS o SSE todavía te suenan a cajas negras.

No necesitas leerlo todo de una vez. Cada módulo se sostiene solo y enlaza a los demás cuando hace falta.

## Lo que aprenderás

- Cómo se reparte el trabajo entre el frontend, el backend y el worker, y por qué están separados.
- Cómo PostgreSQL guarda los datos de cada estudio contable sin que se mezclen con los de otro.
- Cómo se ejecutan los trabajos pesados (descargas SIRE, buzones SOL) sin bloquear la pantalla del usuario.
- Cómo se protegen las claves SOL y las sesiones de los usuarios.
- Cómo se manejan los montos y cómo se prueba que todo lo anterior funciona.
- Cómo se prevalida un periodo y se genera el archivo SIRE (TXT y ZIP) con versiones inmutables.
- Cómo funcionan las pantallas de ventas y compras y la lupa del comprobante con su XML.
- Cómo queda registrada cada acción (auditoría), cómo llegan las notificaciones y cómo se prueba la aplicación completa de punta a punta.
- Cómo la app aprende la clasificación de cada proveedor, cómo se encuentra y se quita lo que crece con el volumen, y cómo se rediseñó sin romper nada.
- Cómo se revisan los buzones SOL sin marcar nada como leído, cómo se aprende del historial de un cliente nuevo y cómo se calculan la prorrata del IGV y los gastos no deducibles.
- Cómo se protege una cuenta con verificación en dos pasos, cómo funcionan los roles propios, los correos y la consulta de auditoría.
- Cómo se arma un catálogo compartido sin exponer a ningún estudio, cómo habla ContApp con el SIRE real y cómo se borra un cliente de verdad sin romper la auditoría.
- Qué APIs ofrece SUNAT, cuál usaría cada puerto simulado y qué riesgos tiene automatizar el portal SOL.

## Versión web interactiva

El mismo curso, con índice, buscador, avance y simuladores, está en `docs/curso/web/index.html`: ábrelo con doble clic en tu navegador (no necesita servidor). Los módulos 03, 08 y 11 traen un simulador.

Los `.md` siguen siendo la fuente. Si cambias uno, reconstruye la versión web:

```bash
pnpm curso:web
```

## Cómo usar este curso

1. **Lee el módulo en orden de arriba abajo.** Primero la idea con una analogía contable, luego el código real, luego el impacto.
2. **Ejecuta los ejemplos.** Las consultas SQL son de solo lectura: no modifican nada. Si un comando te da un error, revisa la sección "Errores comunes" del módulo.
3. **Haz los ejercicios.** Las soluciones están escondidas en un bloque desplegable; intenta primero sin mirar.
4. **Sigue las rutas de archivo.** Cada fragmento de código indica de dónde sale, por ejemplo `packages/db/src/with-tenant.ts:182`. Ábrelo en tu editor para ver el contexto completo. Cuando un fragmento está recortado, el módulo lo dice.

> Las rutas y números de línea de los módulos 01 a 09 corresponden al estado del repositorio con la spec 008 terminada; los módulos 10 a 13, a las specs 012 a 016 terminadas; los módulos 14 y 15, a la Release 1 completa (specs 017, 018 y 020); los módulos 16 a 18, a las specs 021, 022 y 038 terminadas (con la migración 0053); los módulos 19 a 26, a las specs 023 a 041 terminadas (con la migración 0097, diciembre de 2026); el módulo 27, a la investigación de conexiones de diciembre de 2026. Si el código cambia, busca el nombre de la función con `Ctrl+Shift+F` en tu editor.

## Mapa de módulos

| # | Módulo | En una línea |
|---|---|---|
| 00 | [Índice y glosario](00-indice.md) | Este archivo: cómo usar el curso y diccionario de términos. |
| 01 | [Arquitectura general](01-arquitectura-general.md) | El monorepo, las tres apps, los paquetes compartidos y el recorrido de una petición de punta a punta. |
| 02 | [PostgreSQL](02-postgresql.md) | Tablas, claves, índices, transacciones, roles, migraciones y colación ICU con ejemplos de ContApp. |
| 03 | [RLS y withTenant](03-rls-y-withtenant.md) | Cómo la base de datos separa a un estudio de otro y cómo el código fija "quién está consultando". |
| 04 | [Redis](04-redis.md) | La memoria rápida compartida: locks, arriendos, TTL, cupos y mensajes en tiempo real. |
| 05 | [BullMQ y la cola](05-bullmq-y-la-cola.md) | Cómo se encolan, reparten, reintentan y cancelan los trabajos; el patrón outbox. |
| 06 | [Backend NestJS y SSE](06-backend-nestjs-sse.md) | Controladores, servicios, guards y el canal de eventos que actualiza la pantalla sola. |
| 07 | [Seguridad, cifrado y sesiones](07-seguridad-cifrado-y-sesiones.md) | KEK/DEK para las claves SOL, Argon2id para contraseñas, cookies de sesión y CSRF. |
| 08 | [Dinero y dominio](08-dinero-y-dominio.md) | `Money`, `decimal.js`, redondeo, IGV y por qué nunca se usa `number` para soles. |
| 09 | [Pruebas y calidad](09-pruebas-y-calidad.md) | TDD, pruebas adversariales, cobertura, lint y CI. |
| 10 | [Prevalidación y archivo SIRE](10-prevalidacion-y-archivo-sire.md) | Qué bloquea un periodo, formatos TXT versionados, ZIP con SHA-256, el trabajo `archivo.generar` y la descarga de versiones. |
| 11 | [Ventas y correlatividad](11-ventas-y-correlatividad.md) | Propuesta común del SIRE, ventas inmutables y sus correcciones por versiones, importación TXT/Excel, grilla y correlatividad (la boleta 291). |
| 12 | [Compras](12-compras.md) | Versiones por fila, clasificación, sugerencias, deshacer/rehacer, estados del periodo y la grilla tipo Excel. |
| 13 | [Lupa XML](13-lupa-xml.md) | XML UBL del comprobante: parser seguro, obtención en la cola, re-evaluación de reglas y la lupa en pantalla. |
| 14 | [Auditoría y notificaciones](14-auditoria-y-notificaciones.md) | Registro inmutable de cada acción escrito por triggers, quién hizo qué, y notificaciones en la app que llegan exactamente una vez. |
| 15 | [Pruebas E2E](15-pruebas-e2e.md) | Playwright recorriendo la app completa como un usuario, la pila propia de pruebas, la CI y los errores que solo aparecen entre piezas. |
| 16 | [Reglas aprendidas](16-reglas-aprendidas.md) | «Recordar para este proveedor», la versión «Según historial» que la descarga aplica sola y se revierte, y el conteo anónimo para el catálogo. |
| 17 | [Rendimiento](17-rendimiento.md) | Medir antes de optimizar: N+1, planes de consulta con `EXPLAIN`, `ANALYZE`, índices parciales y el despachador por tramos. |
| 18 | [Diseño visual](18-diseno-visual.md) | Tokens de Tailwind 4, componentes de shadcn/ui, fuentes propias, accesibilidad y un rediseño que no rompió ningún E2E. |
| 19 | [Buzones SOL](19-buzones-sol.md) | El puerto `SolPortal`, la captura sin marcar como leído, la deduplicación, los mensajes críticos y la bandeja con su atención. |
| 20 | [Aprendizaje inicial](20-aprendizaje-inicial.md) | Importar el historial del SIRE de un cliente nuevo, candidatas por proveedor y el modo estándar R-STD de la Amazonía. |
| 21 | [Prorrata y gastos no deducibles](21-prorrata-y-gastos-no-deducibles.md) | El coeficiente de prorrata con el PDT 621, el IGV estimado y el puntaje por señales de los gastos no deducibles. |
| 22 | [Correo y cuenta segura](22-correo-y-cuenta-segura.md) | Avisos por correo con Mailpit, TOTP (RFC 6238), códigos de recuperación, login en dos pasos y sesiones. |
| 23 | [Roles, auditoría y plataforma](23-roles-auditoria-y-plataforma.md) | Roles propios sin escalada, consulta de auditoría con cursor y la vista de estudios del super-admin. |
| 24 | [Catálogo, lupa de ventas y cruce con SOL](24-catalogo-lupa-ventas-y-cruce-sol.md) | Un catálogo global sin tenant con señales anónimas (k = 3), la regla R-ICB, la lupa de ventas y el cruce con los emitidos. |
| 25 | [SIRE real](25-sire-real.md) | El primer adaptador HTTP: token, ticket, descarga, ZIP seguro, lectura por encabezado y la prueba de contrato. |
| 26 | [Eliminar un cliente](26-eliminar-cliente.md) | Gracia de 7 días, rol purgador, purga en BD y almacenamiento, auditoría anonimizada y el barrido de 30 días. |
| 27 | [APIs de SUNAT](27-apis-sunat.md) | Las ventanillas de SUNAT (API del SIRE, Consulta Integrada, padrón, portal SOL), qué puerto usaría cada una y lo que encontró la investigación de conexiones reales. |

## Orden recomendado

```text
00 → 01 → 02 → 03 ─┬─► 04 → 05 → 06
                   └─► 07 → 08 → 09 → 10 → 11 → 12 → 13 → 14 → 15 → 16 → 17 → 18
                                                                     └─► 19 → 20 → 21 → 22 → 23 → 24 → 25 → 26 → 27
```

- **Ruta mínima (2–3 horas):** 01, 02 y 03. Con eso entiendes dónde vive cada dato y quién puede verlo.
- **Ruta de trabajos en segundo plano:** 04, 05 y 06, en ese orden (Redis es la base de BullMQ y del SSE).
- **Ruta de seguridad y negocio:** 07, 08 y 09. Se pueden leer en cualquier orden después de 03.
- **Ruta del negocio SIRE:** 10 a 13, después de 05 (cola) y 08 (dinero). El 10 usa datos de ventas y compras: si algo no se entiende, sigue con 11 y 12 y vuelve.
- **Ruta de cierre de R1:** 14 (después de 03 y 06) y 15 (después de 09).
- **Ruta después de R1:** 16 (después de 12 y 14), 17 (después de 02 y 05) y 18 (después de 15).
- **Ruta de las specs 023 a 041:** 19 y 20 (después de 05 y 16), 21 (después de 08 y 12), 22 y 23 (después de 07 y 14), 24 (después de 11, 13 y 16), 25 (después de 05 y 09) y 26 (después de 03 y 14).
- **Ruta de conexiones con SUNAT:** 27, después de 25 (o de 01, 05 y 07 si quieres solo la vista de conjunto).

## Cómo correr los ejemplos

### Lo que necesitas instalado

| Herramienta | Versión | Para qué | Notas para Windows |
|---|---|---|---|
| Node.js | 24.x (`>=24.1.0 <25`) | Correr las apps y las pruebas | Instalador oficial de nodejs.org. |
| pnpm | 10.x (`>=10.12.1 <11`) | Gestor de paquetes del monorepo | `corepack enable` y luego `corepack prepare pnpm@10.12.1 --activate`. |
| PostgreSQL | 17 | Base de datos | Instalador oficial (EDB). Incluye `psql` y viene compilado con ICU, que el proyecto necesita. |
| Redis | 7 | Colas, locks y eventos | **No hay versión nativa oficial para Windows.** Usa WSL (Ubuntu + `sudo apt install redis-server`), Memurai (compatible con Redis) o la máquina en la nube del proyecto. |

Las versiones exactas de Node y pnpm están en el `package.json` de la raíz (campo `engines`).

### Primeros comandos

Desde la raíz del repo (en PowerShell o en la terminal de tu editor):

```bash
pnpm install          # instala dependencias de todas las apps y paquetes
pnpm build            # compila packages/* (turbo respeta el orden de dependencias)
pnpm db:migrate       # aplica todas las migraciones (0000…0053) a la base de datos
pnpm db:seed          # carga datos de ejemplo (estudios, usuarios, clientes)
```

`pnpm db:migrate` y `pnpm db:seed` leen la conexión desde el archivo `.env` de la raíz (tómalo de `.env.example`). **Nunca compartas tu `.env`**: tiene contraseñas. En este curso, donde haga falta una, verás `<contraseña>`.

### Conectarte a la base de datos con psql

```bash
psql -h localhost -U postgres -d contapp
```

Te pedirá `<contraseña>` (la del usuario `postgres` que elegiste al instalar). Ya dentro, prueba:

```sql
\dt                      -- lista las tablas del esquema public
\d job_registro          -- describe una tabla: columnas, índices, CHECK, FK
SELECT current_user;     -- con qué rol estás conectado
\q                       -- salir
```

> En Windows, si `psql` no se reconoce, agrega `C:\Program Files\PostgreSQL\17\bin` a la variable `PATH` o usa "SQL Shell (psql)" del menú Inicio.

### Correr pruebas de un solo paquete

```bash
pnpm --filter @contapp/domain test      # dominio puro: no necesita BD ni Redis
pnpm --filter @contapp/db test          # algunas pruebas necesitan PostgreSQL
pnpm --filter @contapp/queue test       # las *.int.spec.ts necesitan PostgreSQL y Redis
```

La regla del proyecto (CLAUDE.md) es correr solo las pruebas del paquete que tocas mientras trabajas; la batería completa la corre la integración continua.

### Redis en Windows: tres caminos

El backend y el worker necesitan Redis (variable `REDIS_URL` del `.env`). Elige uno:

| Opción | Cómo | Ventaja | Desventaja |
|---|---|---|---|
| **WSL** (recomendada) | En PowerShell: `wsl --install -d Ubuntu`. Dentro de Ubuntu: `sudo apt install redis-server` y `sudo service redis-server start` | Es Redis oficial, igual que en producción | Hay que arrancarlo cada vez que reinicias WSL |
| **Memurai** | Instalador para Windows, corre como servicio | Arranca solo con Windows | Es compatible con Redis, no idéntico |
| **Máquina en la nube** | Trabajar en la máquina remota del proyecto, que ya tiene todo | Nada que instalar | Necesitas conexión |

Para comprobar que responde:

```bash
redis-cli ping        # debe responder PONG (en WSL o en la máquina en la nube)
```

> Sin Redis igual puedes seguir los módulos 01, 02, 03, 08 y la mayor parte del 09: solo necesitan PostgreSQL o nada.

### Arrancar la aplicación completa

Cada app tiene su script `dev`. Con turbo puedes levantarlas todas juntas:

```bash
pnpm dev                                  # frontend :3000, backend :4000 y worker, en paralelo
pnpm --filter @contapp/backend dev        # solo el backend
```

Abre `http://localhost:3000` en el navegador. Todos los adaptadores externos (SUNAT, SOL, XML, correo) están en modo `mock`: nada sale a internet.

### Lista de comprobación

Antes de empezar el módulo 02, verifica:

- [ ] `node -v` muestra `v24.x`.
- [ ] `pnpm -v` muestra `10.x`.
- [ ] `psql -h localhost -U postgres -d contapp -c "select version();"` muestra PostgreSQL 17.
- [ ] `psql -h localhost -U postgres -d contapp -c "select count(*) from drizzle.__drizzle_migrations;"` devuelve 54 (las migraciones 0000 a 0053).
- [ ] (Para 04–06) `redis-cli ping` responde `PONG`.

## Cómo está escrito cada módulo

Todos los módulos siguen la misma estructura, para que sepas dónde buscar:

| Sección | Para qué |
|---|---|
| **Lo que aprenderás** | Los objetivos, en 3 a 5 puntos. |
| **Explicación** | La idea, con analogías del estudio contable cuando ayudan. |
| **Código real** | Fragmentos copiados del repo con su ruta y línea. Si se recortó algo, dice "fragmento" o "simplificado". |
| **Pruébalo** | Comandos y consultas de solo lectura que puedes ejecutar. |
| **Impacto en ContApp** | Qué pasaría sin esta pieza y qué riesgos evita. |
| **Errores comunes** | Las confusiones típicas y cómo salir de ellas. |
| **Ejercicios** | 3 a 5 preguntas, con soluciones escondidas. |
| **Para profundizar** | Documentación oficial. |

### Cómo leer los comentarios del código

El código de ContApp tiene muchos comentarios con siglas. Así se interpretan:

| Sigla | Significa | Dónde buscarla |
|---|---|---|
| `CA-4` | Criterio de aceptación 4 de la spec | `docs/specs/NNN-*/spec.md` |
| `D2` | Decisión 2 del plan | `docs/specs/NNN-*/plan.md` |
| `T14` | Tarea 14 | `docs/specs/NNN-*/tasks.md` |
| `H-008-2a-1` | Hallazgo adversarial de la spec 008, ronda 2a | `tasks.md` de esa spec y `docs/specs/ESTADO.md` |
| `RF-082`, `HU-24` | Requerimiento funcional, historia de usuario | `docs/02-requerimientos.md` |

## Preguntas frecuentes

**¿Puedo romper algo ejecutando los ejemplos?**
No, si sigues las consultas tal como están: todas son `SELECT` o comandos `\d`. Nunca ejecutes `UPDATE`, `DELETE` o `DROP` en una base que te importe.

**¿Por qué con `psql` veo datos de todos los estudios si existe RLS?**
Porque te conectas como `postgres`, que es superusuario y se salta RLS. La app se conecta con otro rol. Lo explican los módulos [02](02-postgresql.md) y [03](03-rls-y-withtenant.md).

**¿Tengo que entender todo el código que aparece?**
No. Basta con entender la idea y saber dónde vive. Los detalles (por ejemplo, la limpieza de sesión de `withTenant`) están ahí para cuando los necesites.

**¿El curso se actualiza solo?**
No. Si una ruta o un número de línea ya no coincide, busca el nombre de la función; la idea seguirá siendo la misma mientras no cambie la spec.

## Glosario

Ordenado alfabéticamente. La columna "Módulo" indica dónde se explica a fondo.

| Término | Qué significa en ContApp | Módulo |
|---|---|---|
| **Adaptador** | Implementación concreta de un puerto (por ejemplo, el mock del SIRE). Se cambia por configuración (`SIRE_CLIENT=mock`) sin tocar la lógica. | 01 |
| **Adaptador HTTP** | Implementación real de un puerto que habla con SUNAT por internet (hoy solo el SIRE, `SIRE_CLIENT=http`); el resto sigue con su adaptador `mock`. | [25](25-sire-real.md) |
| **ANALYZE** | Comando de PostgreSQL que calcula las estadísticas de una tabla (cuántas filas, cómo se reparten). Sin estadísticas recientes, el planificador puede elegir un plan malo. | 17 |
| **Argon2id** | Algoritmo para guardar contraseñas de forma que sea muy caro adivinarlas aunque roben la base. Se guarda el *hash*, nunca la contraseña. | 07 |
| **Arriendo (lease)** | Permiso temporal con fecha de vencimiento: "este worker es el único que ejecuta este trabajo durante los próximos N segundos". Si el worker muere, el arriendo vence solo. | 04 |
| **Barrido de seguridad** | Revisión diaria, durante 30 días después de purgar un cliente, que comprueba que no reaparezcan sus archivos. | [26](26-eliminar-cliente.md) |
| **BullMQ** | Librería de Node.js que implementa colas de trabajos sobre Redis. En ContApp solo transporta `{ jobId, tenantId, tipo }`; el estado real vive en `job_registro`. | 05 |
| **CHECK** | Regla que PostgreSQL verifica en cada fila (por ejemplo, que el RUC tenga 11 dígitos). Si no se cumple, la fila no entra. | 02 |
| **CI (integración continua)** | Servidor que, en cada cambio, compila, corre lint y pruebas, y avisa si algo se rompió. | 09 |
| **Clave foránea (FK)** | Columna que apunta a la fila de otra tabla y garantiza que exista. En ContApp suelen ser compuestas: `(tenant_id, cliente_id)`. | 02 |
| **Clave primaria (PK)** | Identificador único de cada fila. En ContApp es un `uuid` v7. | 02 |
| **Cobertura** | Porcentaje de líneas o ramas del código que las pruebas ejecutan. Mide qué se probó, no si se probó bien. | 09 |
| **Coeficiente de prorrata** | Porcentaje de ventas gravadas y exportaciones sobre el total de los últimos 12 meses; fija cuánto IGV de compras DGNG se usa como crédito. | [21](21-prorrata-y-gastos-no-deducibles.md) |
| **Cola** | Lista ordenada de trabajos pendientes. ContApp tiene colas por tipo de trabajo: `sire`, `sol`, `xml`, etc. | 05 |
| **Colación ICU** | Reglas para comparar y ordenar texto según el idioma. `und-x-icu` da el mismo resultado en cualquier servidor, con tildes y ñ. | 02 |
| **Credenciales de API** | `client_id` y `client_secret` que el contribuyente genera en Menú SOL para **una** API de SUNAT (SIRE, Consulta Integrada…). Con ellas se pide el token. | 27 |
| **CSRF** | Ataque en el que otra web hace que tu navegador envíe una petición con tu sesión. Se evita validando el origen de la petición. | 07 |
| **DEK** | *Data Encryption Key*: llave que cifra una credencial concreta (clave SOL). Va guardada cifrada con la KEK. | 07 |
| **Drizzle** | ORM y generador de migraciones de TypeScript que usa ContApp para definir tablas y aplicar migraciones. | 02 |
| **Estudio (tenant)** | Cada estudio contable cliente de ContApp. Es la unidad de aislamiento: sus datos nunca se ven desde otro estudio. | 03 |
| **Formato TXT versionado** | Definición, como dato, de la estructura del archivo SIRE (campos, separador, codificación, nombre), con `vigenteDesde` y `oficial`. Hoy solo hay formatos provisionales. | 10 |
| **Guard** | Pieza de NestJS que decide, antes de ejecutar un endpoint, si la petición pasa (sesión válida, permiso, cliente visible). | 06 |
| **Huella** | SHA-256 del contenido canónico de las filas de un periodo. Garantiza que se genera exactamente lo que se vio en el previo. | 10 |
| **Idempotente** | Operación que puede repetirse sin cambiar el resultado. Clave para reintentos: descargar dos veces el mismo periodo no debe duplicar nada. | 05 |
| **Índice** | Estructura que permite a PostgreSQL encontrar filas rápido, como el índice alfabético de un archivador. Un índice único además impide duplicados. | 02 |
| **Índice parcial** | Índice que solo incluye las filas que cumplen una condición (`WHERE …`). Sirve para la unicidad entre filas vivas o para que el planificador no lo use donde no corresponde. | 16, 17 |
| **Job (trabajo)** | Una tarea en segundo plano: descargar una propuesta SIRE, revisar un buzón SOL. Se registra en la tabla `job_registro`. | 05 |
| **k-anonimato (k = 3)** | Una señal del catálogo global solo se muestra si viene de al menos 3 estudios distintos, para que no se pueda saber quién la dio. | [24](24-catalogo-lupa-ventas-y-cruce-sol.md) |
| **KEK** | *Key Encryption Key*: llave maestra que cifra las DEK. Solo el worker tiene la parte privada para descifrar. | 07 |
| **Lock (bloqueo)** | Marca que impide que dos procesos hagan lo mismo a la vez (por ejemplo, dos consultas a SUNAT con el mismo RUC). | 04 |
| **Migración** | Archivo SQL numerado que cambia el esquema de la base. Se aplican en orden y nunca se editan después de aplicadas. | 02 |
| **Money** | Clase de `packages/domain` que representa un monto en soles o dólares con precisión exacta (sobre `decimal.js`). | 08 |
| **Monorepo** | Un solo repositorio con varias apps y paquetes que se versionan juntos. | 01 |
| **N+1** | Traer una lista con una consulta y luego hacer una consulta más por cada elemento. Con N grande son miles de viajes; se arregla con una sola consulta o por lotes. | 17 |
| **NestJS** | Framework de Node.js para servidores, organizado en módulos, controladores y servicios. Lo usan el backend y el worker. | 06 |
| **Next.js** | Framework de React para el frontend. Además reenvía `/api/*` al backend. | 01 |
| **NUMERIC(14,2)** | Tipo de PostgreSQL para montos exactos: hasta 14 dígitos, 2 decimales. Nunca `float`. | 02, 08 |
| **OAuth (token)** | Protocolo con el que una API entrega un token temporal a cambio de credenciales. El del SIRE dura ~1 h y va en `Authorization: Bearer`. | 25, 27 |
| **Outbox** | Patrón: primero se guarda el trabajo en la BD (commit) y solo después se avisa a Redis. Si Redis falla, nada se pierde: un reconciliador repone. | 05 |
| **Padrón reducido** | ZIP público de SUNAT con razón social, estado y condición de todos los RUC. No trae CIIU. Propuesto para `ConsultaRuc`. | 27 |
| **Plan de consulta** | Estrategia que elige PostgreSQL para ejecutar una consulta (qué índice, en qué orden unir). Se ve con `EXPLAIN`. | 17 |
| **pnpm** | Gestor de paquetes de Node.js, rápido y estricto con las dependencias. Maneja los *workspaces* del monorepo. | 01 |
| **Prevalidación** | Revisión del periodo completo antes de generar el archivo: decide si es apto y lista los errores (bloquean) y los avisos (no bloquean). | 10 |
| **Prueba adversarial** | Prueba escrita por alguien que intenta romper el sistema (fugas entre estudios, carreras, entradas maliciosas). Archivos `*.adv.spec.ts`. | 09 |
| **Puerto** | Interfaz que describe qué necesita el sistema de afuera (por ejemplo, `SireAuth.obtenerToken`), sin decir cómo se hace. | 01 |
| **Purga** | Borrado físico de un cliente y sus datos al vencer los 7 días de gracia, hecho por el rol `contapp_purgador`. | [26](26-eliminar-cliente.md) |
| **R-HIS** | Regla del historial: aplica sola, en la descarga, el destino que el contador «recordó» para un proveedor de un cliente. La fila queda «Según historial» y se puede revertir. | 16 |
| **Redis** | Base de datos en memoria, muy rápida, usada para colas, locks, cupos y mensajes en tiempo real. | 04 |
| **RLS (Row Level Security)** | Función de PostgreSQL que filtra filas automáticamente según una política; en ContApp, según el estudio activo. | 03 |
| **Rol de base de datos** | "Usuario" de PostgreSQL con permisos concretos: `contapp_backend`, `contapp_worker`, etc. | 02 |
| **Rol propio** | Rol que crea el estudio eligiendo permisos; no puede dar más de lo que tiene quien lo crea. | [23](23-roles-auditoria-y-plataforma.md) |
| **SECURITY DEFINER** | Función SQL que se ejecuta con los permisos de su dueño, no de quien la llama. Sirve para dar acceso controlado a algo puntual. | 02 |
| **SHA-256** | Huella digital de un archivo: si cambia un byte, cambia toda. Se guarda la del TXT y la del ZIP de cada versión. | 10 |
| **shadcn/ui** | Catálogo de componentes de React que se copian al repo (no se instalan) y se adaptan a los tokens. Usa Radix para el comportamiento accesible. | 18 |
| **SOL (portal)** | SUNAT Operaciones en Línea: el sitio web donde el contribuyente entra con RUC, usuario y clave SOL. Buzón, declaraciones y comprobantes no tienen API. | 19, 27 |
| **SSE (Server-Sent Events)** | Canal HTTP abierto por el que el servidor empuja eventos al navegador (por ejemplo, "tu trabajo terminó"). | 06 |
| **TDD** | *Test-Driven Development*: primero se escribe la prueba que falla y luego el código que la hace pasar. | 09 |
| **Ticket (SIRE)** | Número que la API del SIRE entrega al pedir un archivo grande. Se consulta hasta que está listo y luego se descarga el ZIP. | 25, 27 |
| **Token de diseño** | Nombre para una decisión visual (`primario`, `tinta-suave`). Vive en `globals.css` con `@theme` y genera las clases de Tailwind. | 18 |
| **TOTP** | Código de 6 dígitos que cambia cada 30 segundos (RFC 6238); es el segundo paso del inicio de sesión. | [22](22-correo-y-cuenta-segura.md) |
| **Transacción** | Grupo de operaciones que se aplican todas o ninguna, como un asiento contable que debe cuadrar completo. | 02 |
| **TTL** | *Time To Live*: tiempo tras el cual Redis borra una clave sola. Así un lock olvidado no queda para siempre. | 04 |
| **turbo** | Herramienta que ejecuta tareas (`build`, `test`) en todos los paquetes del monorepo respetando el orden de dependencias y con caché. | 01 |
| **withTenant** | Función de `packages/db` que abre una transacción "a nombre de un estudio": fija rol y estudio para que RLS filtre. | 03 |
| **Worker** | Proceso que toma trabajos de la cola y los ejecuta (llama a SUNAT, descifra credenciales). En ContApp es `apps/worker`. | 05 |
| **zod** | Librería para validar datos en tiempo de ejecución con esquemas (por ejemplo, los parámetros de un trabajo). Vive en `packages/shared`. | 06 |

## Ejercicios de calentamiento

1. Usando el glosario, explica con tus palabras la diferencia entre **KEK** y **DEK**.
2. ¿Qué módulo leerías primero si quieres entender por qué un estudio no puede ver los clientes de otro?
3. Ejecuta la lista de comprobación. ¿Cuántas migraciones tiene aplicadas tu base?

<details>
<summary>Soluciones</summary>

1. La DEK cifra una credencial concreta; la KEK es la llave maestra que cifra las DEK. Así, cambiar la KEK no obliga a volver a cifrar cada clave SOL, solo a "re-envolver" sus DEK (módulo 07).
2. El [03 · RLS y withTenant](03-rls-y-withtenant.md), después de repasar roles en el [02](02-postgresql.md).
3. 54 (de `0000_roles` a `0053_compra_version_operacion_parcial`), si corriste `pnpm db:migrate` con el repo al día.

</details>

## Para profundizar

- Documentos del propio proyecto: [01-definiciones-base](../01-definiciones-base.md), [02-requerimientos](../02-requerimientos.md), [03-arquitectura](../03-arquitectura.md) y [04-metodologia](../04-metodologia.md).
- Documentación oficial de PostgreSQL 17 (en inglés): <https://www.postgresql.org/docs/17/>
- Documentación de pnpm workspaces: <https://pnpm.io/workspaces>
