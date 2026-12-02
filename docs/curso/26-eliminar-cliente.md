# 26 · Eliminar un cliente: borrar de verdad sin romper la auditoría

> Módulo anterior: [25-sire-real.md](25-sire-real.md) · Siguiente: [27-apis-sunat.md](27-apis-sunat.md) · Índice: [00-indice.md](00-indice.md)
>
> Cubre la spec **037** (eliminar cliente y retención de auditoría, RF-038, RNF-020 y RNF-021). Conviene haber leído [02](02-postgresql.md), [03](03-rls-y-withtenant.md), [05](05-bullmq-y-la-cola.md), [14](14-auditoria-y-notificaciones.md) y [16](16-reglas-aprendidas.md).

## Lo que aprenderás

- Por qué «archivar» no basta y qué añade «Eliminar definitivamente»: una solicitud con **7 días de gracia** que el Dueño puede cancelar.
- Cómo se borra una tabla que está protegida para que **nadie** pueda borrarla: un rol especial, triggers de solo inserción con una única excepción y funciones `SECURITY DEFINER`.
- Qué hace cada día el worker: purga en la BD, borra los archivos **después** del commit, anonimiza la auditoría, aplica la retención de 5 años y barre de nuevo durante 30 días.
- Cómo se evitan las carreras entre cancelar, purgar y un trabajo en vuelo.
- Qué enseñaron los hallazgos H-1 a H-7 y por qué H-5 se aceptó como límite con un requisito de despliegue.
- Cómo se relaciona todo con la Ley 29733, sin que esto sea asesoría legal.

---

## 1. El problema: la clave del cajón y el libro de actas

Un cliente se va del estudio y pide que borren sus datos. Archivarlo (spec 007) no sirve: el archivado conserva todo, solo en lectura.

Piensa en el archivo físico de un estudio contable. Tiene dos cosas distintas: las carpetas del cliente y el libro de actas donde se anota quién hizo qué. Cuando el cliente se va, se destruyen las carpetas. El libro de actas **no se arranca**: se tacha el contenido sensible de las líneas que lo mencionan, pero queda escrito que «el día X el socio Y destruyó la carpeta».

Eso es la spec 037:

1. El **Dueño** solicita la eliminación de un cliente ya archivado, escribiendo su RUC.
2. Hay **7 días de gracia** para cancelar. En ese tiempo el cliente queda congelado.
3. Pasado el plazo, un trabajo diario del worker borra todo: filas de la BD y archivos del almacenamiento.
4. La auditoría conserva el hecho (acción, actor, fecha) pero **sin datos personales**.

La dificultad: ContApp se diseñó para que casi nada se pueda borrar. Trece tablas son de solo inserción (migraciones 0065–0093) y `auditoria` rechaza todo `UPDATE` y `DELETE` (0041). Esta spec abre una puerta mínima en esas paredes, y todo el diseño consiste en que esa puerta no sirva para nada más.

> **Nivel A.** La spec marca riesgo A por tres razones (`docs/specs/037-eliminar-cliente/spec.md`): un borrado mal acotado toca datos de otro cliente; pueden quedar restos invisibles (filas, objetos, credenciales); y hay carreras entre cancelar, purgar y trabajos en vuelo. Por eso llevó TDD y dos rondas adversariales.

## 2. La solicitud: quién, cuándo y con qué confirmación

Solo el **Dueño activo** puede solicitar o cancelar (CA-1). Un Administrador, un asistente, un rol propio con todos los permisos o el super-admin reciben 403. Un cliente ajeno o no asignado da 404, igual que uno inexistente.

El cliente debe estar **archivado** (si no: 409 `cliente_no_archivado`) y el RUC escrito debe coincidir (si no: 422 `ruc_no_coincide`). Es la misma idea que pedir al cliente que firme dos veces antes de destruir su carpeta.

### Dónde se decide quién es Dueño

El plan pedía comprobarlo en la API (`rolSistema === "dueno"`). Se hizo más estricto: lo exige la **función SQL** (D-10). Si la persona no es Dueño activo, la función lanza `42501` y la API lo traduce a 403. `apps/backend/src/modules/clientes/eliminacion.controller.ts:17-18` lo dice en su comentario: el guard pide `clientes.archivar`, y «que además sea Dueño activo lo exige la función SQL».

`packages/db/migrations/0095_cliente_eliminacion.sql:728-800` (función `cliente_eliminacion_solicitar`, recortado):

```sql
  PERFORM 1 FROM public.membresia m
   WHERE m.tenant_id = v_tenant AND m.usuario_id = v_usuario AND m.rol = 'dueno' AND m.desactivada_en IS NULL
   FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'cliente_eliminacion: solo un Dueño activo del estudio';
  END IF;
  -- … cliente archivado (P0001 cliente_no_archivado) y RUC igual (22023 ruc_no_coincide) …
  v_sol := date_trunc('milliseconds', clock_timestamp());
  v_pur := v_sol + interval '7 days';
```

Dos detalles de diseño:

- **`FOR SHARE` sobre la membresía.** Si alguien desactiva al Dueño al mismo tiempo, esa transacción espera. No hay una ventana donde un Dueño ya desactivado solicite el borrado.
- **El plazo vive en SQL** (`7 days`), nunca llega como parámetro. Ni un backend comprometido puede pedir «purga en 1 minuto». Lo mismo vale para los 5 años de la retención.

Repetir la solicitud no crea otra: devuelve la misma fecha (CA-2). Lo garantiza un índice único parcial, `cliente_eliminacion_pendiente_unique` sobre `(tenant_id, cliente_id) WHERE cancelada_en IS NULL` (`0095:61`).

### La tabla `cliente_eliminacion`

`0095_cliente_eliminacion.sql:38-49` (recortado):

```sql
CREATE TABLE IF NOT EXISTS "cliente_eliminacion" (
	"id" uuid PRIMARY KEY DEFAULT uuid_v7() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"cliente_id" uuid NOT NULL,
	"solicitada_en" timestamp with time zone DEFAULT date_trunc('milliseconds', clock_timestamp()) NOT NULL,
	"solicitada_por" uuid NOT NULL,
	"purga_en" timestamp with time zone NOT NULL,
	"cancelada_en" timestamp with time zone,
	"cancelada_por" uuid,
	"purgada_en" timestamp with time zone,
	"archivos_purgados_en" timestamp with time zone
);
```

Observa lo que **no** tiene:

- **Sin FK a `cliente`.** La fila sobrevive al borrado del cliente: es la constancia de que se eliminó.
- **Sin RUC ni razón social.** Si la constancia guardara el RUC, el dato personal seguiría vivo en otra tabla. Por eso la tabla identifica al cliente solo por su `cliente_id` (un uuid que ya no apunta a nada).

Tiene dos marcas separadas: `purgada_en` (la BD ya está limpia) y `archivos_purgados_en` (el almacenamiento también). Un CHECK impide marcar archivos sin haber purgado la BD (`cliente_eliminacion_archivos_tras_purga`). Esa separación explica toda la sección 5.

### Mientras dura la gracia: el cliente queda congelado

En plazo, estas acciones responden **409 `cliente_en_eliminacion`**: reactivar, editar, asignar, guardar o verificar credenciales y encolar trabajos. Dos piezas lo logran:

- Un trigger `cliente_reactivar_en_eliminacion` (BEFORE UPDATE OF `archivado_at` en `cliente`) lanza `P0001` si hay una eliminación pendiente (`0095:150-168`).
- Un interceptor global del backend, `apps/backend/src/comun/en-eliminacion.interceptor.ts`, que traduce el `cliente_archivado` de cualquier módulo a `cliente_en_eliminacion` **solo si la BD confirma** que hay una eliminación pendiente. Un cliente archivado sin solicitud conserva su error de siempre.

El despacho de trabajos ya cancelaba los de un cliente archivado (`revalidarEncolado`, `archivado_at is null`), así que 037 no cambió esa parte: solo añadió una prueba.

### Lo que ve el Dueño en pantalla

Textos reales de `apps/frontend/lib/clientes.ts:84-99` (`MENSAJES_ELIMINACION`):

| Elemento | Texto |
|---|---|
| Botón (solo en un archivado, solo el Dueño) | «Eliminar definitivamente» |
| Título del modal | «¿Eliminar definitivamente este cliente?» |
| Aviso | «Se borrarán los datos del cliente de forma permanente. Tienes 7 días para cancelar la eliminación; pasado ese plazo ya no se podrá deshacer.» |
| Campo | «Escribe el RUC del cliente para confirmar» |
| Botón de confirmar | «Confirmar eliminación» |
| Banner (título) | «Eliminación programada» |
| Banner (cuerpo) | «Este cliente se eliminará definitivamente el … salvo que se cancele.» |
| Botón del banner | «Cancelar eliminación» |

El modal solo habilita «Confirmar eliminación» cuando lo escrito es **idéntico** al RUC (`apps/frontend/components/clientes/eliminar-cliente.tsx`: `disabled={ocupado || ruc !== cliente.ruc}`), sin recortar espacios. El frontend es una cortesía: el servidor vuelve a validar todo. La página decide quién ve el botón con `puedeEliminar = esDueno && puedeArchivar === true` (`apps/frontend/app/(app)/clientes/[clienteId]/page.tsx:277`).

Los errores se traducen a frases propias: «El RUC no coincide con el del cliente.», «Solo se puede eliminar un cliente archivado.», «El plazo de 7 días ya venció: la eliminación ya no se puede cancelar.» y «Esta eliminación ya no está programada.».

## 3. El problema de fondo: borrar donde nadie puede borrar

Esta es la parte difícil. Antes de 037, un `DELETE` sobre `venta` (o `prorrata_*`, `buzon_atencion`, etc.) lo rechazaba un **trigger de solo inserción**. Era a propósito: un contador que importa una venta no debería poder reescribir la historia.

Para borrar al cliente hay que atravesar esas paredes. El diseño tiene cuatro piezas.

### 3.1. El rol `contapp_purgador`

Un rol de base de datos (D-1) con estas propiedades (`0095:85-90`): `NOLOGIN` (nadie puede conectarse con él), `NOINHERIT`, **sin `BYPASSRLS`** y sin miembros. Es como un llavero que no tiene dueño: solo existe para que una función concreta «se ponga» esos guantes por un momento.

Es dueño de solo dos funciones, `interno.cliente_purgar(uuid)` e `interno.auditoria_retener()`. Tiene permisos `SELECT` y `DELETE` únicamente donde hacen falta; en `auditoria`, además `UPDATE(datos)`.

Que **no** tenga `BYPASSRLS` es decisivo. El módulo [03](03-rls-y-withtenant.md) explicó que RLS filtra por `app.tenant_id`. Aquí el purgador sigue sometido a esa regla: tiene políticas `FOR DELETE TO contapp_purgador` por `tenant_id`. Aunque la función se equivocara, nunca podría tocar otro estudio.

### 3.2. Triggers de solo inserción con una excepción

Cada trigger de solo inserción se reescribió (`CREATE OR REPLACE`, misma firma) con una excepción. `packages/db/migrations/0095_cliente_eliminacion.sql:318-346` (`venta_inmutable`, recortado):

```sql
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'venta: las filas no se modifican';
  END IF;
  IF current_user = 'contapp_purgador' THEN
    IF OLD.tenant_id::text = lower(nullif(current_setting('app.tenant_id', true), ''))
       AND OLD.cliente_id::text = lower(nullif(current_setting('app.cliente_purga', true), '')) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'venta: solo se purgan las filas del cliente en eliminacion';
  END IF;
```

Léelo con calma, porque contiene tres candados:

1. **`current_user = 'contapp_purgador'`**: el usuario efectivo debe ser el rol especial. Dentro de una función `SECURITY DEFINER`, `current_user` es el dueño de la función. Ni el backend ni el worker ni el migrator pasan por aquí: ellos siguen recibiendo `42501`.
2. **El estudio de la fila debe ser `app.tenant_id`**, la variable de sesión del estudio actual.
3. **El cliente de la fila debe ser `app.cliente_purga`**, una variable `LOCAL` (vive solo dentro de la transacción) que la propia función fija.

Las hijas sin `cliente_id` propio (por ejemplo las versiones de una compra) se protegen por su padre. Y `UPDATE` sigue rechazado siempre: la excepción es solo para `DELETE` por fila. `TRUNCATE` también: se añadieron triggers `BEFORE TRUNCATE` por sentencia donde faltaban (`0095:201-210` y siguientes).

La auditoría tiene una regla más fina (`0095:436-470`, `auditoria_inmutable`):

- **Anonimizar**: `UPDATE` permitido solo con `app.purga_modo = 'cliente'`, solo en filas del cliente (por `cliente_id` o `entidad_id`), solo si el nuevo `datos` es exactamente `{"anonimizado": true}` y **ninguna otra columna cambia** (la comparación `ROW(...) IS NOT DISTINCT FROM ROW(...)`).
- **Retener**: `DELETE` permitido solo con `app.purga_modo = 'retencion'` y solo si `ocurrida_en < now() - interval '5 years'`.

### 3.3. Funciones `SECURITY DEFINER`

Una función `SECURITY DEFINER` se ejecuta con los permisos de su dueño, no de quien la llama. Es peligrosa si se descuida, así que las 7 funciones de 037 siguen las mismas reglas (`revision.md`, «Comprobado»):

| Función | Dueño | Quién ejecuta |
|---|---|---|
| `cliente_eliminacion_solicitar(uuid, text)` | `contapp_migrator` | backend |
| `cliente_eliminacion_cancelar(uuid)` | `contapp_migrator` | backend |
| `cliente_eliminacion_purgar(uuid)` | `contapp_migrator` | worker |
| `cliente_eliminacion_archivos_purgados(uuid)` | `contapp_migrator` | worker |
| `auditoria_retencion_purgar()` | `contapp_migrator` | worker |
| `interno.cliente_purgar(uuid)` | `contapp_purgador` | solo `contapp_migrator` |
| `interno.auditoria_retener()` | `contapp_purgador` | solo `contapp_migrator` |

Todas fijan `search_path = pg_catalog, pg_temp` (así nadie puede colar una función falsa con el mismo nombre) y se quitan de `PUBLIC`. El estudio sale siempre de `app.tenant_id` y el actor de `app.user_id`: **nunca por parámetro**.

Fíjate en el desvío D-1. El plan daba EXECUTE de las `interno.*` al worker. Pero una prueba ya existente (`auditoria-r1.adv.spec.ts:81`) exige que el worker no tenga USAGE en el esquema `interno`. Se resolvió con dos capas: el worker llama a una función **pública** (dueño `contapp_migrator`), y esta llama a la `interno.*` (la única que usa los guantes del purgador). Es una cadena de dos llaves.

### 3.4. La propia función de purga

`interno.cliente_purgar` (`0095:514-692`) hace, en una sola transacción y en este orden:

1. Exige sesión con estudio y una eliminación **vencida, no cancelada y no purgada**. Si no: `P0001`.
2. Si hay un trabajo del cliente en estado `ejecutando`, devuelve `esperando` **sin cambiar nada** (sección 6).
3. Lee los ids de las hijas sin `cliente_id` **antes** de borrar (`v_compras`, `v_reglas`, `v_propuestas`, `v_cruces`). Así las hijas se borran por `id = ANY(...)` y el plan no depende de estadísticas: en la prueba de T9, 20 000 compras con sus versiones tardaron unos 1 s (comentario en la propia función).
4. Fija `app.cliente_purga` (LOCAL) y borra de **hijas a padres**, hasta `cliente`. Cada `DELETE` suma su conteo a un `jsonb` de resultados.
5. **Al final** anonimiza la auditoría. Va al final a propósito: así alcanza también las filas que los triggers escribieron durante el borrado (por ejemplo `asignacion.quitada` o `cliente.eliminado`).
6. Restaura las variables de sesión y devuelve `{estado: 'purgada', conteos}`.

Los conteos son solo números: el log del worker nunca lleva nombres, RUC ni rutas.

## 4. Qué se borra y qué se anonimiza

**Se borra** todo lo del cliente: 27 tablas con FK a `cliente`, más hijas, más tablas con `cliente_id` sin FK (D-6). Entre ellas las credenciales (CA-9: 0 filas y ninguna entrada nueva en `auditoria_descifrado`), las notificaciones y avisos de correo del cliente, y las confirmaciones anónimas del catálogo (033). El catálogo global publicado no cambia (D-7).

**Se anonimiza** la auditoría (D-5): `datos` pasa a `{"anonimizado": true}`. Quedan la acción, el actor, la fecha y los ids. Es el libro de actas: se tacha el contenido, no la línea. Por eso el Historial (031) sigue mostrando una fila «Cliente eliminado» (`apps/frontend/lib/auditoria.ts:102`).

**Queda** `cliente_eliminacion` (la constancia, sin RUC) y `auditoria_descifrado`, que registra quién descifró qué y no contiene el dato.

### El inventario: una prueba que vigila el futuro

¿Cómo se sabe que no se olvidó una tabla, hoy o cuando alguien cree una nueva? Con una **prueba de inventario** (D-6, CA-4): `tests/aislamiento/cliente-purga-inventario.spec.ts`. Consulta `pg_constraint` e `information_schema`, y exige que toda tabla con `cliente_id` (o FK transitiva a `cliente`) esté clasificada. Una tabla nueva sin clasificar **rompe la prueba**. (La spec no detalla las categorías de clasificación: míralas en el archivo.) Es el equivalente a una lista de verificación de cierre que se niega a cerrar si hay una cuenta sin conciliar.

## 5. El worker: la purga diaria

El trabajo `cliente.purgar` es de **sistema**: no tiene fila en `job_registro` ni lleva `cliente_id`. Está programado en la cola como repetible con id fijo, con el patrón `"10 4 * * *"` (`packages/queue/src/worker/index.ts:190`, `PURGA_CLIENTES_PATRON`), en la zona horaria de Lima según el plan. Cada día a las 04:10, aproximadamente.

El procesador es `apps/worker/src/trabajos/procesadores/purgar-clientes.ts`. Su comentario inicial resume los cinco pasos por estudio, cada uno en **su propio** `withTenant` (nunca anidados, módulo [03](03-rls-y-withtenant.md)):

1. Descubre las eliminaciones vencidas o con el almacenamiento pendiente. El corte (`now()`) va en SQL.
2. Por cada cliente llama `cliente_eliminacion_purgar` y lee los destinatarios de la campana en la misma transacción.
3. **Tras el commit**, avisa por campana y borra los 3 prefijos del almacenamiento.
4. Barrido de seguridad (sección 7).
5. Retención de auditoría de más de 5 años.

### Por qué el almacenamiento se borra *después* del commit

Una transacción de base de datos se puede deshacer. Un archivo borrado del disco, no. Si el worker borrara los archivos **dentro** de la transacción y esta fallara y se revirtiera, quedaría un cliente con filas en la BD pero sin sus PDFs. Es el peor resultado posible.

Por eso el orden es: primero la BD (reversible), después el almacenamiento (irreversible, pero idempotente: se puede repetir). `apps/worker/src/trabajos/procesadores/purgar-clientes.ts:156-173`:

```ts
const purgarStorage = async (tenantId: string, clienteId: string): Promise<void> => {
  const { objetos, completo } = await borrarPrefijos(tenantId, clienteId);
  r.objetos += objetos;
  if (!completo) {
    r.pendientes += 1;
    log("warn", { evento: "cliente_archivos_pendientes", tenant_id: tenantId, cliente_id: clienteId, codigo: "storage_fallo" });
    return;
  }
  try {
    await o.db.withTenant({ tenantId }, (tx) => marcarArchivosPurgados(tx, clienteId));
  } // … recortado: si falla marcar, cuenta un fallo y lo reintenta la corrida siguiente
```

La marca `archivos_purgados_en` se escribe **solo si los 3 prefijos terminaron**. Si uno falla, la marca queda vacía y `eliminacionesPendientes` vuelve a ofrecer al cliente mañana: la BD ya dice `ya_purgada` (no repite la purga) y solo se reintenta el almacenamiento. Es una cola con memoria, sin necesidad de una tabla de reintentos.

### El puerto `StoragePurga`

Los archivos de un cliente viven bajo tres prefijos: `archivos|xml|buzon/{tenant}/{cliente}/`. `packages/storage/src/ruta.ts:52-57` los arma:

```ts
export function prefijosCliente(tenantId: string, clienteId: string): string[] {
  for (const parte of [tenantId, clienteId]) {
    if (typeof parte !== "string" || !RE_UUID.test(parte)) throw new RutaStorageError();
  }
  return ["archivos", "xml", "buzon"].map((area) => `${area}/${tenantId}/${clienteId}/`);
}
```

Y el puerto está aparte del `StorageProvider` (D-4, `packages/storage/src/purga.ts`). La razón: un método obligatorio nuevo en `StorageProvider` rompería el typecheck de los dobles de prueba de otros módulos. Un puerto aparte (`interface StoragePurga { eliminarPrefijo(prefijo: string): Promise<number> }`) no toca a nadie.

`eliminarPrefijo` solo acepta `^(archivos|xml|buzon)/<uuid>/<uuid>/$`: sin `..`, sin enlaces simbólicos, dentro de la raíz real. Es idempotente: devuelve `0` si no hay nada. Hay una implementación local (`local.ts`), una `mock` y pruebas de contrato.

### Concurrencia con el worker de obtención de archivos

Hay un caso feo: un procesador de otro trabajo (por ejemplo `obtener-xml`) sigue escribiendo un objeto de A **después** de la purga. Se cubre con tres defensas, de más barata a más cara:

1. La purga espera si hay un trabajo `ejecutando` del cliente (sección 6).
2. El almacenamiento se reintenta hasta marcar.
3. El **barrido** de 30 días (siguiente sección).

## 6. Concurrencia: cancelar, purgar y trabajos en vuelo

CA-8 pide que, con un trabajo del cliente ejecutando, la purga espere, y que solicitar, cancelar y purgar en paralelo queden consistentes, **sin deadlock (`40P01`) ni huérfanos**.

La receta es un **orden de bloqueo único**, el mismo en todas las funciones (plan, «Decisiones»): primero `cliente`, luego `cliente_eliminacion`, luego las filas de `job_registro` del cliente (`FOR UPDATE` por id). Si dos transacciones piden los mismos candados en el mismo orden, una espera a la otra y nunca se esperan en círculo. Es la regla de las dos llaves del archivo físico: siempre se pide primero la del armario y luego la del cajón.

Con un trabajo `ejecutando`, la función devuelve `esperando` **sin cambiar nada**. Mañana vuelve a intentarlo. Y «dos purgas valen una»: la segunda responde `ya_purgada`.

Cancelar tiene su propia puerta (`cliente_eliminacion_cancelar`): solo en plazo. Pasado el plazo responde 409 `eliminacion_vencida`; si no hay solicitud, 409 `eliminacion_inexistente`.

## 7. El barrido de seguridad de 30 días (CA-13, D-9)

La revisión final (O-3) encontró un hueco. Una vez marcado `archivos_purgados_en`, nadie volvía a mirar los prefijos del cliente. Si un procesador con el arriendo vencido (el reconciliador ya lo había marcado como interrumpido, pero seguía corriendo) escribía un objeto después, ese objeto quedaría para siempre. Eso contradice «nada de A reaparece» (CA-5).

El usuario decidió (P-8, 2026-11-30) agregar un barrido. Cada corrida diaria, **antes** de la retención, el worker vuelve a borrar los 3 prefijos de los clientes purgados hace menos de 30 días.

Detalles de diseño:

- **Sin migración** (la 0098 sigue libre). El worker ya tenía `SELECT` sobre `cliente_eliminacion`, y una función nueva habría obligado a cambiar la lista cerrada `FUNCIONES_037` de `escalada.adv.spec.ts`.
- **Solo lee en la BD**: `barridosPendientes(tx)` es un `SELECT` bajo RLS con el corte de 30 días escrito en SQL. El barrido no marca ni escribe nada.
- Reusa `prefijosCliente` y `eliminarPrefijo`, con sus mismas defensas de ruta.
- Un fallo de lectura o de almacenamiento no detiene a los demás clientes ni a la retención, y se reintenta al día siguiente.
- El resultado suma `barridos` (clientes con los 3 prefijos revisados) y `reaparecidos` (objetos borrados). Si `reaparecidos > 0`, el log sale como `warn`: algo escribió después de la purga y conviene investigarlo.

`purgar-clientes.ts:176-198` (`barrer`, recortado):

```ts
for (const { clienteId } of clientes) {
  if (vistos.has(clienteId)) continue;
  const { objetos, completo } = await borrarPrefijos(tenantId, clienteId);
  r.reaparecidos += objetos;
  if (!completo) { /* warn cliente_barrido_pendiente; continue */ }
  r.barridos += 1;
  log(objetos > 0 ? "warn" : "info", { evento: "cliente_barrido", /* … solo ids y conteo */ });
}
```

**El límite explícito**: un objeto que aparezca **después** de los 30 días no se barre. Es un límite aceptado (`spec.md`, «Límites aceptados»).

## 8. Retención de auditoría: 5 años

La misma corrida diaria cierra con `auditoria_retencion_purgar()` (D-8, CA-11). Borra de `auditoria` y `auditoria_descifrado` solo filas con más de 5 años (`interval '5 years'`, en SQL). Sin esto, la auditoría crecería para siempre aunque nadie la necesite; con una purga manual, alguien podría borrar de más. El trigger de la sección 3.2 solo deja borrar con `app.purga_modo = 'retencion'` y por antigüedad.

## 9. Relación con la Ley 29733 (y lo que no se sabe)

La Ley 29733 (Protección de Datos Personales) está en las definiciones del proyecto: `docs/01-definiciones-base.md:125` pide «opción de borrado total de un cliente», y RNF-020 en `docs/02-requerimientos.md:253` exige «borrado total a solicitud». La spec 037 llama a esto el **derecho de cancelación**: tras la gracia se borra todo en BD y almacenamiento sin tocar a terceros.

Esto es un módulo técnico, **no asesoría legal**. Dos puntos sin cerrar:

- **El plazo.** La spec fija 7 días de gracia. El equipo debe confirmar que caben dentro de los **10 días hábiles** del Reglamento de la Ley 29733. Esa cifra **no está verificada**: figura como pendiente en `spec.md` («Riesgos y pendientes») y en `cierre.md` («Pendientes», punto 1). Hasta confirmarlo con un especialista, no se debe afirmar que el diseño cumple el plazo legal.
- **Los 5 años de auditoría** (RNF-021, definidos en 017 D-7) son una decisión de producto del usuario (P-3), no una cita de la ley.

<!-- VERIFICAR: que los 7 días de gracia de la spec 037 caben en los 10 días hábiles del Reglamento de la Ley 29733; la cifra de 10 días hábiles viene de la spec y no se comprobó contra el texto del Reglamento. -->

Fuera de alcance de 037 (para no prometer de más): borrar el **estudio** completo (P-6, spec propia), las copias de seguridad, exportar antes de borrar y el RUC del cliente como proveedor en las compras de otros clientes.

## 10. Lo que enseñaron los hallazgos

Se hicieron dos rondas adversariales (`docs/specs/HALLAZGOS.md`, líneas 238-243; H-5 solo consta en `cierre.md` y `ESTADO.md`).

**Ronda 1** (4 hallazgos):

- **H-1 (media): la purga dejaba el RUC en la caché `gnd_ciiu`.** Es una caché de CIIU por RUC (spec 027), que para una persona natural lleva su DNI. Es una tabla que identifica por RUC y no por `cliente_id`, así que la purga no la alcanzaba. Se corrigió en la migración **0096**: el purgador recibió `SELECT` y `DELETE` en `gnd_ciiu` y la purga borra las filas del mismo estudio con el RUC del cliente. Lección: «tiene `cliente_id`» no es la única forma de pertenecer a un cliente.
- **H-2 (baja): el inventario no veía columnas `uuid[]` ni tablas por RUC.** Se amplió la prueba de inventario.
- **H-3 (baja): carrera de enlace simbólico en `eliminarPrefijo`.** Entre comprobar la ruta y borrarla, alguien podía cambiarla por un enlace. Se corrigió moviendo con `rename` y verificando con `lstat` y `realpath`.
- **H-4 (baja): el worker usaba dos instancias de almacenamiento.** Con `STORAGE=mock`, la purga marcaba los archivos como borrados sin borrar nada, porque escribía en un mock y purgaba otro. Se corrigió con un almacenamiento único.

**Ronda 2** (3 hallazgos):

- **H-6 (corregido, sin severidad registrada): un ejecutor con el arriendo vencido volvía a guardar el CIIU del RUC de A tras la purga.** La migración **0097** cambió el **único escritor** de la caché, `gnd_ciiu_guardar`, para omitir en silencio los RUC de clientes con eliminación pendiente y los no respaldados por datos vivos del estudio. Falla cerrado: ante la duda no escribe (solo se pierde caché).
- **H-7 (corregido, sin severidad registrada): el inventario no veía el id como texto, el RUC numérico o en mayúsculas, columnas `json(b)` de `cliente` ni vistas.** Se amplió el inventario.
- **H-5 (baja): límite aceptado.** Ver abajo.

> Una nota de honestidad: la severidad de H-6 y H-7 no consta en los documentos (`cierre.md` lo dice así). No la inventamos.

### H-5: el límite aceptado y su requisito de despliegue

En `packages/storage/src/local.ts`, `eliminarPrefijo` comprueba el padre `{area}/{tenant}` y luego mueve (`rename`) la carpeta a `.purga/`. Esas dos operaciones **no son atómicas**: entre ellas, alguien con permiso de escritura en `STORAGE_DIR` podría poner un enlace simbólico y lograr que se vacíe una carpeta fuera de la raíz.

El usuario aceptó el límite (baja severidad) con un **requisito de despliegue**:

- Backend y worker, que **ambos escriben** en `STORAGE_DIR`, deben correr con el **mismo usuario del sistema operativo**, con `umask 077` o `STORAGE_DIR` en modo `0700`, y **nadie más** con escritura.
- Riesgo residual: un backend comprometido podría explotar la carrera.

La revisión final (O-2) corrigió el texto original de la spec, que decía «solo el worker tiene escritura». Era falso: el backend también escribe ahí (`xml.service.ts`, `desde-xml.service.ts`, `lupa.service.ts`). Un requisito imposible de cumplir es peor que ninguno.

Importante para quien despliegue: **hoy no hay una guía de despliegue en `docs/`** que contenga este requisito (lo anota `plan.md`, «Riesgos»). Está solo en `spec.md#límites-aceptados`.

### Otras lecciones

- **Un hallazgo puede estar en la prueba que debía protegerte.** El inventario (D-6) fue estrecho dos veces (H-2 y H-7): su definición de «pertenece al cliente» no cubría el RUC, los `uuid[]` ni las vistas. Cada ronda la ensanchó.
- **Aislar una función no basta si la otra puerta sigue abierta.** H-6 mostró que cerrar la purga no cerraba al escritor tardío de la caché.
- Un detalle de método que vale la pena: la revisión final (`revision.md`) exigió corregir la **cobertura** de `eliminacion.service.ts` (89,5 % en líneas y 58,3 % en ramas, bajo el umbral de 90 % por archivo) antes de cerrar. Se resolvió con `eliminacion.service.cobertura.spec.ts` (módulo [09](09-pruebas-y-calidad.md)).

## Práctica

Todos los comandos son de solo lectura. Ejecútalos con una base de desarrollo migrada (módulo [02](02-postgresql.md)); no cambian nada.

**A. Ver las acciones nuevas de auditoría y su CHECK** (`psql` con tu `DATABASE_URL` de desarrollo):

```sql
SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'auditoria_accion_valida';
```

Deberías ver, al final de la lista, `'cliente.eliminacion_solicitada'` y `'cliente.eliminacion_cancelada'` (70 acciones en total, 68 antes de 037).

**B. Confirmar que `contapp_purgador` no puede conectarse ni saltarse RLS:**

```sql
SELECT rolname, rolcanlogin, rolbypassrls FROM pg_roles WHERE rolname = 'contapp_purgador';
```

Deberías ver `rolcanlogin = f` y `rolbypassrls = f`.

**C. Ver quién puede ejecutar la función interna:**

```sql
SELECT p.proname, pg_get_userbyid(p.proowner) AS dueño, p.prosecdef, p.proacl
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'interno' AND p.proname IN ('cliente_purgar', 'auditoria_retener');
```

Deberías ver dueño `contapp_purgador`, `prosecdef = t` y una ACL que da EXECUTE solo a `contapp_migrator` (y al dueño). No pongo la salida exacta porque no la corrí.

**D. Pruebas sin base de datos** (no necesitan PostgreSQL ni Redis):

```bash
pnpm --filter @contapp/storage exec vitest run src/purga
```

Según el cierre de 037, la suite `purga*` de storage tiene 5 archivos y 126 pruebas, todas verdes. Si tu salida difiere, confía en la tuya y revisa si cambió el paquete.

**E. Pruebas con base de datos** (necesitan `.env` con PostgreSQL; no las corras sin él): `tests/aislamiento/cliente-purga-triggers.spec.ts` demuestra que fuera de `cliente_purgar` el `DELETE`, `UPDATE` y `TRUNCATE` dan `42501` a backend, worker y migrator (CA-6). `cliente-purga-inventario.spec.ts` es el inventario (CA-4).

## Impacto en ContApp

- El cliente que se va puede pedir su borrado y el Dueño puede atenderlo **sin intervención de soporte**: solicitud, 7 días de gracia, borrado total.
- La auditoría sigue siendo útil para el estudio: queda el hecho, el actor y la fecha, sin datos personales.
- Se protegen los demás clientes: el borrado está acotado por estudio **y** por cliente, y lo prueban los CA-3 y CA-6 con tres clientes en dos estudios y comparación de conteo y hash por tabla.
- Quedan pendientes que **no** son de código: confirmar el plazo legal (sección 9) y documentar el requisito de despliegue de H-5.
- El PR de 037 aún no se abrió (`cierre.md`, «Pendientes»), y el recorrido E2E de CA-12 (`tests/e2e/flujos/eliminar-cliente.e2e.ts`) solo corre en el CI.

## Errores comunes

- Borrar archivos **antes** del commit de la BD: si la transacción se revierte, pierdes los archivos y conservas las filas.
- Pensar que «sin `cliente_id` no es del cliente»: la caché `gnd_ciiu` se identifica por RUC (H-1).
- Desactivar RLS o dar `BYPASSRLS` al purgador «para simplificar»: rompe el aislamiento entre estudios.
- Pasar el estudio, el cliente o el plazo como parámetro de la función: el atacante los elige. Salen de la sesión o del SQL.
- Marcar `archivos_purgados_en` con un solo prefijo borrado.
- Aflojar la prueba de inventario cuando falla por una tabla nueva, en vez de clasificar la tabla.
- Afirmar que los 7 días «cumplen la ley»: el plazo está **sin verificar**.

## Ejercicios

1. Un compañero propone borrar los archivos dentro de `cliente_purgar` con una extensión de PostgreSQL, «para que todo sea atómico». ¿Qué problema tiene?
2. ¿Por qué `cliente_eliminacion` no tiene una FK a `cliente` ni guarda el RUC?
3. Creas la tabla `cliente_nota` con `cliente_id` y `tenant_id`. ¿Qué prueba se pone roja y qué debes hacer?
4. Un objeto de A aparece bajo `xml/{tenant}/{cliente}/` 12 días después de la purga. ¿Qué pasa? ¿Y a los 45 días?
5. ¿Por qué el trigger de `venta` revisa tanto `app.tenant_id` como `app.cliente_purga`, si el rol ya es `contapp_purgador`?

<details><summary>Solución</summary>

1. El almacenamiento no participa de la transacción de la BD. Si esta se revierte, los archivos ya estarían borrados y las filas seguirían ahí. Por eso el borrado va tras el commit, es idempotente y se reintenta hasta marcar `archivos_purgados_en`.
2. La fila es la constancia del borrado y debe sobrevivir al cliente. Una FK lo impediría, y guardar el RUC mantendría vivo el dato personal que se quería borrar. Se identifica solo por el `cliente_id`.
3. El inventario D-6 (`tests/aislamiento/cliente-purga-inventario.spec.ts`) se pone rojo: la tabla no está clasificada. Hay que agregarla a la purga (en `interno.cliente_purgar`, con una migración nueva y su `DELETE` y trigger si es de solo inserción) o justificar por escrito por qué se conserva.
4. A los 12 días el barrido diario (D-9) lo borra y registra `reaparecidos > 0` como `warn`. A los 45 días ya está fuera de la ventana de 30 días: no se barre. Es el límite aceptado.
5. Defensa en profundidad. El rol dice «quién eres»; el estudio y el cliente dicen «sobre qué fila». Si una función con los guantes del purgador tuviera un error y apuntara a otro cliente (o a otro estudio), el trigger lo rechazaría con `42501`. CA-6 lo prueba falsificando `app.cliente_purga` y `app.tenant_id`.

</details>

## Para profundizar

- `docs/specs/037-eliminar-cliente/spec.md` (decisiones D-1 a D-10, CA-1 a CA-13, límites aceptados) y `plan.md` (contratos, orden de bloqueo).
- `docs/specs/037-eliminar-cliente/cierre.md`, `revision.md` y `verificacion.md` (evidencia por CA, desvíos, pendientes).
- `docs/specs/HALLAZGOS.md` (filas de 037, H-1 a H-7).
- `packages/db/migrations/0095_cliente_eliminacion.sql`, `0096_cliente_eliminacion_r1.sql`, `0097_cliente_eliminacion_r2.sql`.
- `apps/worker/src/trabajos/procesadores/purgar-clientes.ts` y `packages/storage/src/purga.ts`, `local.ts`, `ruta.ts`.
- `apps/backend/src/modules/clientes/eliminacion.controller.ts`, `eliminacion.service.ts` y `apps/backend/src/comun/en-eliminacion.interceptor.ts`.
- `apps/frontend/components/clientes/eliminar-cliente.tsx` y `banner-eliminacion.tsx`.
- PostgreSQL, funciones `SECURITY DEFINER`: https://www.postgresql.org/docs/17/sql-createfunction.html
