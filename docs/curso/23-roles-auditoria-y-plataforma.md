# 23 · Roles personalizados, consulta de auditoría y vista de estudios

> Módulo anterior: [22-correo-y-cuenta-segura.md](22-correo-y-cuenta-segura.md) · Siguiente: [24-catalogo-lupa-ventas-y-cruce-sol.md](24-catalogo-lupa-ventas-y-cruce-sol.md) · Índice: [00-indice.md](00-indice.md)
>
> Cubre las specs **030** (roles personalizados, RF-022 y RF-023), **031** (consulta de auditoría con filtros e historial por cliente, RF-151) y **036** (listado de estudios del super-admin, RF-008). Conviene haber leído [03](03-rls-y-withtenant.md) (RLS y `withTenant`) y [14](14-auditoria-y-notificaciones.md) (auditoría).

## Lo que aprenderás

- Cómo un estudio crea un rol propio, como «Practicante», y por qué sus permisos viven en la base de datos.
- Qué es la **regla de contención** y cómo impide la escalada de privilegios.
- Cómo se filtra la auditoría sin armar SQL con texto y cómo funciona el **cursor** de paginación.
- Cómo se ve el historial de un cliente respetando el alcance de cada usuario.
- Cómo el super-admin ve plan, RUCs, usuarios y último uso de cada estudio **sin ver datos de sus clientes**.

---

## 1. El problema: cinco roles no alcanzan

Hasta la spec 029 había cinco roles fijos: Dueño, Administrador, Contador, Asistente y Solo lectura. Es como un estudio donde solo existen cinco cargos. Pero un estudio real tiene un practicante que descarga el SIRE y no debe tocar credenciales, o una persona de cobranzas que solo mira el buzón.

La spec 030 deja que el estudio dibuje cargos nuevos: un nombre, un alcance (todos los clientes o solo los asignados) y una lista de permisos. El problema nuevo es serio. **Si cualquiera puede crear roles, cualquiera puede crearse un rol con más poder que el suyo.**

Las otras dos specs siguen la misma línea. La 031 responde «¿quién cambió qué?» sin recorrer cien páginas. La 036 responde, al dueño de ContApp, «¿qué estudios usan el sistema?» sin ver un RUC de sus clientes.

## 2. Un rol propio: dos tablas y una columna

Los roles de sistema siguen en código (`PERMISOS_POR_ROL`, spec 005). Los propios viven en la base, por estudio. `packages/db/migrations/0082_roles_propios.sql:19-31` (recortado):

```sql
CREATE TABLE IF NOT EXISTS "rol" (
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"id" uuid PRIMARY KEY DEFAULT uuid_v7() NOT NULL,
	"nombre" text NOT NULL,
	"nombre_clave" text GENERATED ALWAYS AS (lower(regexp_replace(normalize(btrim(nombre), NFD), '[̀-ͯ]', '', 'g'))) STORED NOT NULL,
	"alcance" text NOT NULL,
	-- … creado_en, actualizado_en
	CONSTRAINT "rol_tenant_nombre_clave_unique" UNIQUE("tenant_id","nombre_clave"),
	CONSTRAINT "rol_alcance_valido" CHECK ("rol"."alcance" IN ('global', 'asignado')),
	CONSTRAINT "rol_nombre_clave_no_sistema" CHECK ("rol"."nombre_clave" NOT IN ('dueno', 'administrador', 'admin', 'contador', 'asistente', 'lectura', 'solo lectura'))
);
```

Otra tabla, `rol_permiso (tenant_id, rol_id, permiso)`, lleva un `CHECK` con los 23 permisos del catálogo, **sin** `plan.gestionar`. Ese permiso (asignar planes y RUCs) nunca se delega: separa a quien administra un estudio de quien lo vende.

Tres decisiones se leen ahí:

- **`nombre_clave` generado**: nombre en minúsculas y sin tildes. «Practicante» y «PRACTICANTE» chocan en el índice único, y los nombres de sistema quedan reservados.
- **`tenant_id` y RLS**, como todo lo del estudio (módulo 03). Un rol de otro estudio da 404.
- **Tope de 20 roles propios** por estudio (U9), contado bajo un candado para que dos creaciones simultáneas no lo pasen.

`membresia` e `invitacion` ganan `rol_id`. La columna `rol` admite `'propio'`, y un `CHECK` exige `rol_id` **si y solo si** `rol = 'propio'`. La clave foránea `(tenant_id, rol_id)` es `ON DELETE RESTRICT`: la base impide borrar un rol en uso, y nunca queda una membresía apuntando a un rol de otro estudio (CA-6).

## 3. Cómo se calculan y verifican los permisos

Antes de 030, el sistema miraba el rol de la membresía en una tabla fija. Ahora pregunta por los **permisos efectivos**. `packages/shared/src/acceso/efectivos.ts:30`:

```ts
export function permisosEfectivos(rol: Rol | "propio", propio?: DefinicionRolPropio): Efectivo {
  if (rol !== "propio") {
    return { rolSistema: rol, permisos: new Set(PERMISOS_POR_ROL[rol]), alcance: alcanceDe(rol) };
  }
  if (propio === undefined) {
    throw new Error("rol propio sin definición");
  }
  return { rolSistema: null, permisos: new Set(propio.permisos), alcance: propio.alcance };
}
```

Un `Efectivo` tiene la clave del rol de sistema (o `null`), el conjunto de permisos y el alcance. Un rol propio sin definición **lanza**: nunca se resuelve a «sin permisos» en silencio, porque un rol vacío por error parecería seguro y escondería el fallo.

La misma resolución existe en SQL, en `acceso.permisos_membresia`. Dos copias de una regla de seguridad pueden divergir, así que ambas se prueban con la misma tabla, `CASOS_EFECTIVOS`: el patrón de `CASOS_FACTOR_EXIGIDO` del módulo 22.

**Se lee en cada petición, sin caché.** Los guards traen rol, permisos y alcance en la misma consulta que ya traía al miembro (D4). Si editas un rol, sus miembros lo notan en su **siguiente petición**, sin cerrar sesión. Una caché podría conservar un permiso ya quitado, y eso es peor que una consulta.

### Combinaciones válidas

Un rol con `clientes.editar` pero sin `clientes.ver` es absurdo. La regla U3 lo evita. `packages/shared/src/acceso/combinacion.ts:17-39` (recortado):

```ts
export const REQUISITOS_PERMISO = {
  "usuarios.gestionar": ["usuarios.ver"],
  "clientes.crear": CLIENTES,           // CLIENTES = ["clientes.ver"]
  "credenciales.editar": CLIENTES,
  "buzon.atender": ["buzon.ver", "clientes.ver"],
  "reglas.gestionar": ["reglas.ver", "clientes.ver"],
  // … el resto de permisos de acción
};
```

Toda acción exige el `.ver` de su módulo, y todo permiso sobre un cliente exige `clientes.ver`. `validarCombinacion` (`combinacion.ts:54`) responde `permiso_invalido` si el permiso no existe o es `plan.gestionar`, y `combinacion_invalida` nombrando el requisito que falta. **No completa nada solo**: rechaza con 422 y «Falta el permiso …». La pantalla ayuda con «Requiere …» junto a cada casilla.

## 4. La regla de contención: nadie da lo que no tiene

Piensa en una oficina donde cualquier gerente imprime tarjetas de acceso. Si puede imprimir una que abre más puertas que la suya, ya no hay jerarquía.

La regla U2 dice: los permisos y el alcance del rol tocado, **antes y después**, deben estar *contenidos* en los del actor. El alcance global contiene al asignado. `packages/shared/src/acceso/roles.ts:81` y `:120`:

```ts
function contenido(actor: Rol | Efectivo, objetivo: Rol | Efectivo | null): boolean {
  if (objetivo === null) return true;
  const a = comoConjunto(actor);
  const o = comoConjunto(objetivo);
  if (o.alcance === "global" && a.alcance !== "global") return false;
  for (const p of o.permisos) if (!a.permisos.has(p)) return false;
  return true;
}

export function puedeGestionarRol(actor: Efectivo, antes: Efectivo | null, despues: Efectivo | null, esPropioDelActor: boolean): boolean {
  return !esPropioDelActor && contenido(actor, antes) && contenido(actor, despues);
}
```

Cuatro consecuencias:

1. **Crear**: el rol nuevo debe estar contenido en el actor.
2. **Editar o eliminar**: deben estar contenidos el rol **antes** y **después**. Con «antes» no te adueñas de lo que no tienes; con «después» no das lo que no tienes.
3. **Nadie toca el rol que él mismo tiene** (`esPropioDelActor`). Si no, un gestor ampliaría su propio rol.
4. **Un rol global solo lo crea quien tiene alcance global** (U4).

La misma contención rige al **asignar** un rol: al invitar, al cambiar el rol de un miembro o al reactivar una membresía.

### La regla vive en la base

El backend responde 403 `escalada` («No puedes otorgar permisos ni un alcance que tú no tienes.»). Pero si la regla viviera solo ahí, un error del backend la saltaría. Por eso está en `acceso.rol_guardar` (SQL, `SECURITY DEFINER`), `0082_roles_propios.sql:253-261`:

```sql
  IF p_id IS NULL THEN
    IF NOT acceso.contiene(a.permisos, a.alcance, v_permisos, p_alcance) THEN
      RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'acceso: el rol excede los permisos del actor';
    END IF;
    IF (SELECT count(*) FROM public.rol x WHERE x.tenant_id = v_tenant) >= 20 THEN
      RAISE EXCEPTION USING ERRCODE = '54000', MESSAGE = 'acceso: limite de roles propios alcanzado';
    END IF;
    INSERT INTO public.rol AS x (tenant_id, nombre, alcance) VALUES (v_tenant, p_nombre, p_alcance) RETURNING x.id INTO v_id;
```

Primero la contención, luego el tope, luego el `INSERT`. El backend tiene solo `SELECT` sobre `rol` y `rol_permiso`: **la única forma de escribir un rol es esta función**. Cada alta, edición o baja deja auditoría (`rol.creado`, `rol.editado`, `rol.eliminado`) con los permisos antes y después.

`42501` se traduce a 403 `escalada`. `RL001` («nadie gestiona el rol que tiene asignado») es 403 `rol_propio`.

### Orden de bloqueo

Editar un rol mientras alguien invita, acepta o desactiva a un miembro puede causar un **interbloqueo** (`40P01`): dos transacciones, cada una esperando lo que tiene la otra. La spec fija un orden único (D4): candado del estudio para roles (`acceso.roles:<tenant>`), membresías, fila del rol, asignaciones e invitaciones. Todo camino respeta ese orden.

### Editar o eliminar un rol en uso

- **Editar** aplica a sus miembros en la siguiente petición. La pantalla avisa antes, con `POST /roles/:id/impacto`: «Afecta a N miembros.», «N clientes quedarán sin responsable.» y «N miembros deberán activar el segundo factor (TOTP).». Un rol sin `sire.clasificar` ya no puede ser responsable de clientes (005 D18). Uno con un permiso sensible exige TOTP (módulo 22).
- **Eliminar** un rol con miembros activos o invitaciones vigentes da 409 `rol_en_uso`: «No se puede eliminar: tiene N miembros y M invitaciones.».
- Un rol propio **nunca cuenta como Dueño** (U7): ningún estudio queda con cero Dueños.

Los avisos del buzón, del límite del plan y de clave SOL inválida siguen yendo solo a Dueño y Administrador (U10).

«Equipo → Roles» (`/usuarios/roles`, título «Roles») tiene las tablas «Roles de sistema» (solo lectura) y «Roles propios», y los botones «Crear rol», «Editar», «Eliminar», «Guardar», «Cancelar» y «Confirmar». Sin roles propios dice «Aún no hay roles propios.».

## 5. Consulta de auditoría: filtros, cursor y alcance

El módulo 14 explicó la tabla `auditoria` y su lista por fecha. La spec 031 agrega filtros a `GET /auditoria`, combinados con AND: `usuarioId`, `clienteId`, `accion` (hasta 10), `desde`, `hasta` y `cursor`.

### Validar antes de tocar la base

`packages/shared/src/auditoria/consulta.ts` usa un `strictObject` de zod: **todo parámetro desconocido es 400**. Los ids son UUID, las acciones están en el catálogo y las fechas son `AAAA-MM-DD` reales (`z.iso.date()` rechaza `2026-02-30`). Un `desde` posterior a `hasta` también es 400. Todo ocurre **antes** de abrir una transacción (CA-7).

Luego los valores viajan a PostgreSQL como **parámetros**, nunca pegados al texto. Una comilla o un `;` no puede cambiar el SQL, porque el SQL es fijo.

### Fechas de Lima

La columna guarda instantes, pero el usuario filtra por días de Lima. `rangoLima` (`consulta.ts:72`) convierte con un desfase fijo (Perú no tiene horario de verano, UTC−05:00): `desde` es las 00:00 de Lima de ese día y el límite superior es las 00:00 del día **siguiente** a `hasta`, exclusivo. Con `desde=2026-10-01` y `hasta=2026-10-31` sale `[2026-10-01T05:00:00Z, 2026-11-01T05:00:00Z)`. El último día entra completo (CA-2).

### Los filtros, dentro de cada rama

La lista es la unión de dos ramas: `auditoria` y los descifrados de credenciales (`auditoria_descifrado`, de la spec 003). Los filtros se repiten **dentro de cada rama, antes de su `LIMIT`**. `packages/db/src/auditoria/lectura.ts:58-64`:

```ts
const FILTROS_A = `($1::timestamptz is null or (a.ocurrida_en, a.id) < ($1::timestamptz, $2::uuid))
       and ($4::uuid is null or a.usuario_id = $4::uuid)
       and ($5::uuid is null or a.cliente_id = $5::uuid)
       and ($6::text[] is null or a.accion = any($6::text[]))
       and ($12::text is null or a.accion = $12::text)
       and ($7::timestamptz is null or a.ocurrida_en >= $7::timestamptz)
       and ($8::timestamptz is null or a.ocurrida_en < $8::timestamptz)`;
```

Cada filtro ausente llega como `null` y se apaga solo, así que el texto del SQL nunca cambia. ¿Y por qué dentro de cada rama? Si filtraras después de unir, cada rama traería sus 50 filas más recientes y luego se descartarían: con una acción rara, la página saldría casi vacía aunque hubiera más resultados.

La migración 0088 suma cuatro índices (`auditoria_usuario_idx`, `auditoria_accion_idx` y dos de descifrados), todos terminados en `ocurrida_en DESC, id DESC` para que el orden del índice sea el de la lista.

### El cursor

Para la página siguiente no se usa `OFFSET`: se vuelve lento y repite o salta filas si entra algo nuevo mientras lees. Se usa un **cursor**: «dame lo anterior a esta posición». La posición es el par `(ocurrida_en, id)` de la última fila entregada; el `id` rompe el empate entre dos filas del mismo instante. Es un JSON en base64url, **opaco** para el cliente. `apps/backend/src/modules/notificaciones/cursor.ts:24-48` (recortado):

```ts
export function decodificarCursor(cursor: string | undefined): PosicionCursor | undefined {
  if (cursor === undefined) return undefined;
  if (cursor.length === 0 || cursor.length > MAX_CURSOR || !/^[A-Za-z0-9_-]+$/.test(cursor)) return invalido();
  // … JSON.parse, exactamente las claves `e` e `i`, formato ISO y UUID …
  const en = new Date(e);
  // `new Date` corrige fechas imposibles (30 de febrero → 2 de marzo): la ida y vuelta debe devolver el mismo texto.
  if (Number.isNaN(en.getTime()) || en.toISOString() !== e) return invalido();
  return { en, id: i.toLowerCase() };
}
```

«¿Hay siguiente?» no se adivina: el servicio hace una **segunda consulta de una fila** con los mismos filtros desde la última entregada (`auditoria.service.ts`). Solo si existe, devuelve `siguiente`. Al cambiar un filtro, el cursor se descarta.

### El alcance rige siempre

La 031 cerró una brecha de 030: un rol propio con `auditoria.ver` y alcance **asignado** veía la auditoría de todo el estudio. Ahora el alcance se aplica con o sin filtros (D-3), en las dos ramas:

- **Global** (Dueño, Administrador): todo el estudio.
- **Asignado**: solo filas con `cliente_id` entre sus asignaciones. La rama (`lectura.ts:75`) parte de `asignacion` y pide a cada cliente sus filas recientes por el índice de cliente. Las filas sin cliente no se ven (P-5), y sin asignaciones la lista está vacía.

El predicado va también **dentro** de la función SQL de descifrados. La 0088 reemplaza su firma de 3 argumentos por una de 8 y quita la antigua, para que nadie la llame por el camino viejo. Un `clienteId` fuera de alcance da el mismo 404 que uno inexistente (`clienteVisible`).

### Historial por cliente

HU-39 («quiero ver quién cambió qué en este cliente») no es una pantalla nueva. En la ficha del cliente, quien tenga `auditoria.ver` ve «Ver historial», que abre `/configuracion/auditoria?clienteId=<id>&todo=1`: la auditoría filtrada y sin límite de fechas. Sin fechas, la pantalla abre con los **últimos 30 días** (P-2), y «Todo el historial» quita el límite. Los filtros viven en la URL: sobreviven a recargar.

Con `clienteId` salen `cliente.editado` (de → a), `periodo.estado_cambiado`, `asignacion.tipo_cambiado`, `credencial.*` con su autor y `compra.operacion` con tipo y cantidad, más «Ver historial del periodo» (P-3). Los descifrados no guardan quién los pidió: salen como «Sistema», y al filtrar por usuario la pantalla lo avisa.

`GET /auditoria/opciones` llena los selectores de usuario y cliente (máximo 20, por RUC o razón social). Existe porque la spec 030 no exige `usuarios.ver` ni `clientes.ver` a quien tiene `auditoria.ver`.

## 6. La vista de estudios del super-admin

### El problema: contar lo que no puedes leer

El super-admin ya listaba estudios con plan y estado (spec 006). El RF-008 pide RUCs usados, usuarios y último uso. Pero el super-admin administra la plataforma y **no ve datos de los clientes de ningún estudio** (RNF-022). Los RUCs usados salen de contar `cliente`, bajo RLS, y el rol `contapp_auth` no tiene permiso sobre `cliente` ni `auditoria`.

La Decisión T2 lo resuelve con una función `SECURITY DEFINER` mínima. `packages/db/migrations/0094_estudios_listar.sql:26-43`:

```sql
CREATE OR REPLACE FUNCTION public.estudio_uso_plataforma(p_tenant uuid)
  RETURNS TABLE (rucs_usados integer, ultima_auditoria timestamptz)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_previo text := current_setting('app.tenant_id', true);
BEGIN
  PERFORM set_config('app.tenant_id', p_tenant::text, true);
  RETURN QUERY
    SELECT (SELECT count(*) FROM public.cliente c WHERE c.tenant_id = p_tenant AND c.archivado_at IS NULL)::integer,
           (SELECT max(a.ocurrida_en) FROM public.auditoria a
             WHERE a.tenant_id = p_tenant AND a.usuario_id IS NOT NULL AND a.accion NOT LIKE 'plataforma.%');
  PERFORM set_config('app.tenant_id', coalesce(v_previo, ''), true);
END
$$;
ALTER FUNCTION public.estudio_uso_plataforma(uuid) OWNER TO contapp_migrator;
GRANT EXECUTE ON FUNCTION public.estudio_uso_plataforma(uuid) TO contapp_auth;
```

Es el truco de `interno.uso_plan` (0043): fija el estudio en `app.tenant_id` (local a la transacción), cuenta **con la RLS aplicada** y restaura el valor previo. Su dueño, `contapp_migrator`, no salta RLS. Devuelve **dos números**: ningún RUC, razón social ni fila sale de ella. El único privilegio nuevo es ese `EXECUTE`. Se descartó dar `SELECT` de `cliente` a un rol que se salte RLS: habría roto pruebas de aislamiento hechas para impedirlo.

### `auth.estudios_listar`

La función que usa el backend es la de 006, ampliada. Valida la sesión como `auth.catalogo_crear` (0093) y suma `x.factor <> 'pendiente'`: una sesión sin segundo factor no lista estudios (módulo 22). Una sola sentencia arma cada fila: plan, membresías activas (`desactivada_en IS NULL`, sin invitaciones pendientes), último uso de sesión y la auxiliar por fila con `CROSS JOIN LATERAL`. Termina con `ORDER BY t.nombre, t.id`.

### Último uso y límites

«Último uso» es el instante más reciente entre `auth.sesion.ultimo_uso` (sesiones con ese estudio activo) y la última fila de `auditoria` con una **persona** (`usuario_id IS NOT NULL`). Un estudio sin actividad queda `NULL` y la pantalla dice «Nunca». No cuentan las acciones `plataforma.*` (son del propio super-admin) ni los trabajos del sistema; un trabajo lanzado por un usuario sí.

Una limitación honesta (cierre de 036): el número incluye `sesion.ingreso` con la hora del login. Quien abre sesión y no hace nada también lo mueve. Medir actividad real habría obligado a escribir en cada petición, y la spec lo dejó fuera.

La función entrega cuatro enteros y el **backend** calcula el límite. `plataforma.service.ts:120-135` (recortado):

```ts
rucs: {
  usados: e.rucsUsados,
  limite: e.maxRucs == null ? null : limiteEfectivoRucs(e.maxRucs, e.maxRucsExtra ?? 0, e.rucsExtraContratados ?? 0),
  extraContratados: e.rucsExtraContratados,
},
```

`limiteEfectivoRucs` es `maxRucs + min(contratados, maxRucsExtra)`: si el super-admin baja el tope, los extra por encima no suman. Es la misma función que usa el cupo al crear clientes (`apps/backend/src/modules/planes/cupo/cupo-rucs.ts`), así que la pantalla y el bloqueo **no pueden discrepar**. Un estudio sin suscripción sale con plan y límites `null`: «Sin plan» y «—».

### La pantalla

`/admin` («Administración de plataforma») agrega columnas (`apps/frontend/lib/plataforma.ts`):

| Columna | Qué muestra |
|---|---|
| «Vence la prueba» | Fecha, solo en `prueba`; con «(vencida)» si ya pasó. Solo visual (P-3). |
| «RUCs» | `usados / límite`, p. ej. «7 / 12»; sin plan, «usados / —». |
| «Usuarios» | `activos / máx.`; «activos / sin tope»; «—» sin plan. |
| «Último uso» | Fecha y hora de Lima, o «Nunca». |
| «RUCs adicionales» | Campo precargado con el valor vigente (P-4). |

El DTO `EstudioPlataformaDto` (`packages/shared`) tiene 13 claves exactas, usadas por backend y frontend. Ninguna identifica a un cliente o persona: ni precios, ni correos, ni RUC, ni razón social (CA-6).

## 7. Lo que enseñaron los hallazgos

**H-030-1a-1 (alta) · asignar fuera del alcance.** Un miembro con rol propio de alcance asignado y `clientes.asignar` podía asignar, o reasignar a otro, un cliente que él mismo no tenía. El permiso decía «puede asignar», no «a quién». Corregido en `ec25bae`.

**H-030-1b-1 (alta) · el disparador que ignoraba UPDATE.** El disparador de asignación se saltaba todo `UPDATE` que no cambiara `rol_id`: se podía traspasar una membresía o redirigir una invitación sin pasar por la contención. *Lección:* una regla en un disparador debe cubrir todo cambio de la fila, no solo el que imaginaste.

**H-030-2-1 (alta) · re-emitir una invitación ajena.** El disparador de 0085 solo miraba cinco columnas. Un gestor sin contención podía re-emitir, revivir o des-revocar una invitación ajena y aceptarla. La 0086 hizo que **todo** cambio de una fila con rol propio pase por `acceso.rol_asignable`. Reactivar una membresía (H-030-2-2) tenía el mismo hueco.

**H-030-1b-3 (media) · interbloqueo.** Crear una invitación y eliminar un rol bloqueaban en orden inverso. Se corrigió con el orden único de D4.

**H-030-1a-3, 1a-4 y 1b-5 (bajas) · nombres que se ven iguales.** Un espacio duro (NBSP), caracteres invisibles o marcas bidi creaban un rol que se veía igual a otro. El usuario aceptó, con `it.fails`, que los confusables (un «Dueño» con «u» cirílica) no se detectan (H-030-2-4).

**H-1 y H-2 de 031 (bajas).** `q=%00` daba 500 porque PostgreSQL no admite el byte 0 en `text`, y un cursor con `2026-02-30` daba 200. Ahora ambos son 400 (`cursor.ts:40`). Como el cursor es de 017, la corrección beneficia también a notificaciones.

**036: sin hallazgos de producción.** Lo que dejó fue la Decisión T2: ante «necesito un número de una tabla que no puedo leer», la respuesta es una función mínima que devuelve solo el número, no un permiso más amplio.

## Práctica

**A. Correr las pruebas puras** (sin PostgreSQL):

```bash
pnpm --filter @contapp/shared exec vitest run src/acceso
#  Test Files  8 passed (8)
#       Tests  527 passed (527)
pnpm --filter @contapp/shared exec vitest run src/auditoria
#  Test Files  10 passed (10)
#       Tests  254 passed (254)
pnpm --filter @contapp/backend exec vitest run src/modules/notificaciones/cursor
#       Tests  20 passed (20)
pnpm --filter @contapp/frontend exec vitest run lib/plataforma
#       Tests  5 passed (5)
```

**B. Rango de Lima y fecha imposible** (solo `node`):

```bash
node -e '
const m = (d, s) => { const [a, mm, dd] = d.split("-").map(Number); return new Date(Date.UTC(a, mm - 1, dd + s, 5)); };
console.log(m("2026-10-01", 0).toISOString(), m("2026-10-31", 1).toISOString());
console.log(new Date("2026-02-30T10:00:00.000Z").toISOString());'
# 2026-10-01T05:00:00.000Z 2026-11-01T05:00:00.000Z
# 2026-03-02T10:00:00.000Z
```

La segunda línea muestra por qué el cursor compara la ida y vuelta: JavaScript «corrige» el 30 de febrero.

**C. Ver los roles propios** (con la app levantada, `psql` como `postgres`, que se salta RLS; solo lectura, **no se ejecutó al escribir este módulo**):

```sql
SELECT r.tenant_id, r.nombre, r.alcance, count(p.permiso) AS permisos
FROM rol r LEFT JOIN rol_permiso p ON p.rol_id = r.id
GROUP BY r.id ORDER BY r.tenant_id, r.nombre;
```

Si la siembra no trae roles propios, crea uno en `/usuarios/roles` con «Crear rol» y repite. <!-- VERIFICAR: si la siembra de desarrollo (packages/db/src/seed) crea roles propios -->

**D. Reproducir la lógica de 036 sin la función** (misma advertencia):

```sql
SELECT t.nombre,
       (SELECT count(*) FROM cliente c WHERE c.tenant_id = t.id AND c.archivado_at IS NULL) AS rucs_usados,
       (SELECT count(*) FROM membresia m WHERE m.tenant_id = t.id AND m.desactivada_en IS NULL) AS usuarios_activos,
       (SELECT max(a.ocurrida_en) FROM auditoria a
         WHERE a.tenant_id = t.id AND a.usuario_id IS NOT NULL AND a.accion NOT LIKE 'plataforma.%') AS ultima_auditoria
FROM tenant t ORDER BY t.nombre;
```

Los dos primeros números deberían coincidir con «RUCs» (el primero) y «Usuarios» de `/admin`.

## Impacto en ContApp

- Un estudio ajusta los cargos a su realidad sin pedir roles nuevos, y la contención impide que eso sea una puerta a la escalada.
- Un permiso mal dado se corrige en un solo lugar y vale en la siguiente petición.
- El contador responde «¿quién tocó este cliente y qué cambió?» sin ver clientes fuera de su alcance.
- El dueño de ContApp sabe qué estudios usan el sistema, cuáles están cerca de su límite y cuáles tienen la prueba vencida, sin ver un RUC.

## Errores comunes

- **«Creé un rol con `clientes.editar` y me da 422.»** Falta `clientes.ver`. U3 no completa permisos: los marcas tú.
- **«No puedo editar mi propio rol.»** Es la contención: nadie gestiona el rol que él mismo tiene. Pídelo a otro gestor.
- **«No puedo eliminar el rol.»** Tiene miembros activos o invitaciones vigentes (409 `rol_en_uso`). Reasigna primero.
- **«El filtro de usuario no muestra los descifrados.»** No guardan autor (D-4). La pantalla lo avisa.
- **«Filtré por fecha y falta el último día.»** `hasta` incluye el día completo, en hora de Lima. Revisa si estás comparando en UTC.
- **«Mi cursor ya no funciona.»** Al cambiar un filtro se reinicia, y uno mal formado da 400.
- **«“Último uso” dice Nunca.»** El estudio no tiene sesión activa ni acciones de personas. Los trabajos del sistema no cuentan.

## Ejercicios

1. Un gestor sin `credenciales.editar` intenta crear un rol propio que lo incluya. ¿Qué responde la API y dónde se decide?
2. ¿Por qué `puedeGestionarRol` mira el rol **antes** y **después** del cambio?
3. ¿Por qué el filtro de acciones va dentro de cada rama y no después de unirlas?
4. Un cursor trae `e: "2026-02-30T10:00:00.000Z"`. ¿Qué responde el servidor y por qué?
5. ¿Qué privilegio nuevo recibió `contapp_auth` por la spec 036?

<details><summary>Solución</summary>

1. 403 `escalada`. El backend la repite para dar un mensaje claro, pero la decisión final está en `acceso.rol_guardar`, que lanza `42501` si `acceso.contiene` es falso. Aunque el backend fallara, la base lo impide (CA-5).
2. Con «antes» no te adueñas de un rol que no contienes; con «después» no das lo que no tienes. Si solo miraras uno, un actor limitado podría usar el otro extremo para escalar.
3. Porque cada rama aplica su `LIMIT` de 50. Si se filtrara después, cada rama traería primero sus 50 más recientes y se descartarían: con una acción rara, la página saldría casi vacía y el cursor saltaría filas válidas.
4. 400 `solicitud_invalida`. `new Date` corrige el 30 de febrero a 2 de marzo, y el decodificador compara `en.toISOString()` con el texto original: al no coincidir, rechaza (H-2 de 031).
5. Solo `EXECUTE` sobre `public.estudio_uso_plataforma(uuid)`. Sin grants de tabla ni de columna, sin políticas y sin `BYPASSRLS`. La función respeta RLS y devuelve dos números por estudio.

</details>

## Para profundizar

- Specs: [030](../specs/030-roles-personalizados/spec.md) (con `plan.md`, U1–U10 y `cierre.md`), [031](../specs/031-auditoria-consulta/spec.md) (con `plan.md` y `resultados.md`) y [036](../specs/036-superadmin-estudios/spec.md) (con la Decisión T2 y `resultados.md`).
- Código: `packages/shared/src/acceso/{efectivos,combinacion,roles}.ts`, `packages/db/migrations/0082_roles_propios.sql` a `0087`, `packages/db/src/auditoria/lectura.ts`, `packages/shared/src/auditoria/consulta.ts`, y las migraciones `0088_auditoria_consulta.sql` y `0094_estudios_listar.sql`.
- `docs/specs/HALLAZGOS.md`: filas de 030 y 031.
- Módulos [03](03-rls-y-withtenant.md) (RLS y funciones `SECURITY DEFINER`), [14](14-auditoria-y-notificaciones.md) (la tabla `auditoria`) y [22](22-correo-y-cuenta-segura.md) (cuándo un rol exige TOTP).
