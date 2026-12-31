# 24 · Catálogo global, lupa de ventas y cruce con SOL

> Módulo anterior: [23-roles-auditoria-y-plataforma.md](23-roles-auditoria-y-plataforma.md) · Siguiente: [25-sire-real.md](25-sire-real.md) · Índice: [00-indice.md](00-indice.md)
>
> Cubre las specs **033** (catálogo global de proveedores y R-ICB), **034** (lupa de ventas) y **035** (cruce de ventas con los emitidos en SOL). Conviene haber leído [03](03-rls-y-withtenant.md), [11](11-ventas-y-correlatividad.md), [13](13-lupa-xml.md) y [16](16-reglas-aprendidas.md).

## Lo que aprenderás

- Por qué el **catálogo global** es una tabla **sin tenant y sin RLS**, y qué la protege en su lugar.
- Qué son las marcas **ISC** e **ICBPER** de un proveedor y cómo las usa el motor de reglas.
- Cómo **R-ICB** mueve un monto exacto de una columna a otra, con una función pura.
- Qué es la **k-anonimidad** y cómo `catalogo_senales` cuenta estudios sin saber cuáles son (k = 3).
- Cómo la **lupa de ventas** reutiliza la lupa XML de compras sin copiarla.
- Cómo el **cruce con SOL** encuentra lo que el SIRE no trajo, sin escribir ninguna venta por su cuenta.
- Qué enseñaron los hallazgos H-1 a H-11 de 033.

---

## 1. El problema: lo que un estudio aprende, otro lo necesita

Hasta el módulo 23 todo está **partido por estudio**. RLS (módulo 03) hace que un estudio nunca vea una fila de otro. Eso es lo correcto para compras, clientes y credenciales.

Pero hay conocimiento que sirve a todos. Quien vende bebidas azucaradas cobra **ISC** (impuesto selectivo al consumo). Quien vende bolsas plásticas cobra **ICBPER** (impuesto al consumo de bolsas de plástico). Si cien estudios descubren por su lado que un RUC vende bolsas, lo razonable es anotarlo una vez.

Piensa en la **lista de proveedores conocidos** de una federación de contadores: nadie muestra sus libros, pero todos consultan la misma lista. Eso es el catálogo global de 033.

La spec lo resume así (`docs/specs/033-catalogo-global-icb/spec.md`, «Objetivo»): el super-admin marca emisores ISC o ICBPER **guiado por conteos anónimos**, y las marcas alimentan R-ISC y la nueva R-ICB **sin exponer estudios**.

Dos reglas mandan: los estudios **leen marcas**, nunca conteos ni razones sociales (P-3); y solo el **super-admin** (módulo 23) escribe el catálogo y ve las señales (D-8).

## 2. Las tablas: un catálogo sin tenant

### `proveedor_global`

Es una de las pocas tablas **sin `tenant_id`**. `packages/db/migrations/0090_catalogo_global.sql:44-56` (fragmento):

```sql
CREATE TABLE IF NOT EXISTS "proveedor_global" (
	"ruc" char(11) PRIMARY KEY NOT NULL,
	"razon_social" text,
	"emisor_isc" boolean DEFAULT false NOT NULL,
	"emisor_icbper" boolean DEFAULT false NOT NULL,
	"nota" text,
	"activa" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	-- … actualizada_en y los CHECK: RUC ^20[0-9]{9}$, razón social 1..200 sin controles, nota ≤ 500
);
```

Tres decisiones se leen ahí:

- **Solo RUC 20 (D-3).** El CHECK `^20[0-9]{9}$` impide guardar un RUC 10, que es una persona natural. Igual que en el módulo 16: marcar a una persona diría algo sobre ella.
- **`version`.** Cada edición exige la versión que leíste. Si alguien editó antes, la función responde 409 `version_cambiada` (el mismo compare-and-set del módulo 16).
- **Sin RLS ni políticas.** El plan pedía una política `SELECT USING (true)`. La tarea T3 la descartó: no protege nada que no proteja ya el grant por columna, y rompía una prueba del catálogo de 002 (`plan.md`, «Riesgos», nota T9).

¿Qué la protege, entonces? Los **permisos por columna**. `0090_catalogo_global.sql:88-91`:

```sql
REVOKE ALL ON public.proveedor_global
  FROM PUBLIC, contapp_backend, contapp_worker, contapp_platform, contapp_app, contapp_auth, contapp_enumerador, contapp_registrador;
GRANT SELECT (ruc, emisor_isc, emisor_icbper, activa) ON public.proveedor_global TO contapp_backend, contapp_worker;
GRANT SELECT, INSERT, UPDATE ON public.proveedor_global TO contapp_auth;
```

El backend y el worker **solo pueden leer cuatro columnas**. No ven la razón social, la nota ni la versión (D-1). Si una consulta pide `razon_social`, PostgreSQL responde «permiso denegado» aunque la tabla exista.

El rol `contapp_auth` es el que escribe, y solo a través de funciones (sección 4). Nadie de la app puede `DELETE` ni `TRUNCATE`.

### `proveedor_global_historial`

Cada alta o edición deja una fila: `creado`, `editado`, `activado` o `desactivado`, con el estado **antes** y **después** y el usuario. Es **solo inserción**, también contra `TRUNCATE` (H-5, sección 7).

`0090_catalogo_global.sql:111-125` (fragmento):

```sql
CREATE OR REPLACE FUNCTION public.proveedor_global_historial_solo_insercion() RETURNS trigger
  LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname = current_user AND r.rolsuper) THEN
    -- … un superusuario puede hacer mantenimiento
  END IF;
  RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'proveedor_global_historial: las filas no se modifican ni se borran';
END
$$;
```

Es la inmutabilidad de la auditoría (módulo 14): un trigger que dice «no» a todos menos al operador de la base.

## 3. Las marcas llegan al motor, y R-ICB

### Una sola puerta de entrada

El motor de reglas (módulo 12, spec 011) es **puro**: no toca la BD. Alguien tiene que darle las marcas. Esa función es `leerMarcasProveedores`, `packages/db/src/catalogo/marcas.ts:19-30`:

```ts
const SQL_MARCAS = `select ruc, emisor_isc, emisor_icbper from proveedor_global
  where activa and ruc = any($1::text[]) order by ruc`;

export async function leerMarcasProveedores(tx: TxCatalogo, rucs: readonly string[]): Promise<MarcasProveedores> {
  const validos = [...new Set(rucs.filter((r) => typeof r === "string" && RUC_20.test(r)))];
  const marcas: MarcasProveedores = { proveedoresIsc: [], proveedoresIcbper: [] };
  if (validos.length === 0) return marcas;
  // … arma proveedoresIsc y proveedoresIcbper con los que tienen la marca
```

Lee **solo las filas activas** y **solo los RUC que le pides**. Un estudio nunca recibe el catálogo completo, sino la respuesta a «¿alguno de los proveedores de mi periodo está marcado?».

Es la **única fuente** de `proveedoresIsc` y `proveedoresIcbper` (D-6). Todo llamador de `evaluarReglas` la invoca en la misma transacción que ya lee los interruptores del estudio: la descarga, la reevaluación, la obtención del XML y el previo del archivo en el worker; la escritura y el previo en el backend (`apps/backend/src/modules/compras/escritura.ts:81`, `apps/worker/src/trabajos/persistidores/marcas-catalogo.ts:19`).

> **Rige desde la siguiente evaluación.** Una marca nueva no cambia lo ya guardado (D-6). Si aceptas una sugerencia cuya marca ya no existe, ContApp pide «revisar de nuevo».

### R-ICB: mover el ICBPER que el XML sí trae

Un caso concreto: la fila del SIRE trae el ICBPER de 1.50 mezclado en «otros tributos». El XML de esa factura (módulo 13) dice **ICBPER 1.50** en su propia columna. La diferencia es `dif = icbper del XML − icbper de la fila = 1.50`.

R-ICB propone **mover** esos 1.50 desde donde estén hasta la columna `icbper`. No necesita confirmación porque la cifra sale **exacta del XML** (`requiereConfirmacion: false`).

El corazón está en `packages/domain/src/reglas/r-icb.ts:99-139` (`evaluarIcbper`, recortado):

```ts
export function evaluarIcbper(fila: FilaInterna, ctx: ContextoInterno): Hallazgo | null {
  const xml = fila.xml;
  if (xml === null) {
    if (!ctx.icbper.has(fila.proveedor.clave) || !fila.montos.obtener("icbper").esCero()) return null;
    return crearHallazgo({ /* … */ explicacion: MARCA_ICBPER_SIN_XML, sugerencia: null, requiereConfirmacion: true });
  }
  const dif = diferencia(fila, xml.icbper);
  if (dif !== null && dif.esCero()) return null;
  const origen = dif === null ? null : origenDe(fila, dif, xml.gravado, xml.isc);
  // … sin origen que quepa: hallazgo sin sugerencia (ICBPER_XML_NO_CABE)
  return crearHallazgo({
    /* … */
    sugerencia: { tipo: "mover", origen, destino: "icbper", monto: dif },
    requiereConfirmacion: false,
  });
}
```

Dos ramas, según haya o no XML:

| Situación | Resultado |
|---|---|
| **Con XML** que respalda la fila | Si `dif ≠ 0`, mover `dif` exacto a ICBPER |
| **Sin XML**, proveedor marcado como emisor de ICBPER y fila con ICBPER = 0 | Solo un **aviso**: «Proveedor emisor de ICBPER sin ICBPER en la fila: revisar con el XML» |
| Sin XML y sin marca | Nada |

Sin XML no hay cifra exacta: la marca solo **avisa** (011 D-2).

### De dónde sale el monto: la columna que «quepa»

R-ICB busca el origen en orden: «otros tributos», luego «no gravado», luego la **base imponible** del único destino que tenga base. Una columna sirve si cumple tres cosas (`r-icb.ts:24-26`): no es cero, tiene el **signo** de `dif` y su valor absoluto es **al menos** el de `dif`.

Si el origen es una base imponible, hay una cautela extra. La base solo cede si después **conserva el gravado del XML más el ISC del XML que R-ISC aún no movió** (`r-icb.ts:40-60`). Si no, R-ICB comería una parte que R-ISC necesita y el resultado dependería del orden en que el contador acepte. Eso es el hallazgo H-2 (sección 7).

### Orden entre reglas y apagado

`motor.ts:69` llama a R-ICB justo después de las reglas por destino (R-ISC) y antes de R-RED, R-NEW, R-GP y R-STD. Cada regla declara qué columnas **leyó** (`lecturas`). Si R-ISC mueve la misma base imponible, la sugerencia de R-ICB queda **obsoleta** al re-evaluar: nunca se mueve dos veces la misma base (CA-2).

El estudio puede apagar R-ICB como cualquier otra regla. En «Reglas del motor», R-ISC y R-ICB muestran el origen **«Marcas del catálogo de ContApp»** (`apps/frontend/lib/reglas.ts:91-92`).

## 4. Confirmaciones anónimas y k = 3

¿Cómo sabe el super-admin **qué** proveedores marcar? Mirando lo que los estudios ya hacen, pero sin saber quién.

### De dónde salen los datos

Hay dos fuentes de «señal» (P-2):

1. Las confirmaciones de 021 (módulo 16): un estudio «recordó» que el proveedor X va a DG, DGNG o DNG. Tabla `regla_confirmacion`.
2. Las **correcciones aceptadas** de R-ISC y R-ICB: el contador aceptó mover un monto a ISC o ICBPER. Tabla nueva `correccion_confirmacion`.

La segunda se escribe con `correccion_confirmar`, `0090_catalogo_global.sql:166-179` (recortado):

```sql
  -- ---- 3. Solo RUC 20 y con el aporte del estudio encendido (sin fila = encendido) ----
  IF v_doc_tipo IS DISTINCT FROM '6' OR v_ruc IS NULL OR v_ruc !~ '^20[0-9]{9}$' THEN
    RETURN false;
  END IF;
  SELECT coalesce((SELECT k.aportar_catalogo FROM public.estudio_reglas_config k WHERE k.tenant_id = v_tenant), true)
    INTO v_aportar;
  IF NOT v_aportar THEN
    RETURN false;
  END IF;
  INSERT INTO public.correccion_confirmacion (tenant_id, cliente_id, compra_id, ruc_proveedor, senal)
  VALUES (v_tenant, v_cliente, p_compra, v_ruc, p_senal)
  ON CONFLICT (tenant_id, compra_id, senal) DO NOTHING;
```

Tres cosas:

- El RUC y el cliente **salen de la compra**, no del llamador: nadie inventa una confirmación ajena.
- El aporte se comprueba **en la BD**: un error del backend no se salta el interruptor del estudio.
- La fila **no lleva usuario, montos ni razón social**.

La tabla tiene RLS forzada y **ningún grant**: ni el backend la puede leer (CA-6). Solo la función la escribe. El backend la llama al aceptar una sugerencia `mover` (`apps/backend/src/modules/compras/acciones.service.ts:173`, y `masivas.service.ts:119` para la masiva). Deshacer y re-aceptar no duplica: la clave única es compra + señal.

### Contar sin mirar: `catalogo_senales`

Aquí está el problema difícil. Para contar «cuántos estudios corrigieron esto» hay que **leer los datos de todos los estudios**. Pero ninguna política RLS cruza estudios, y no queremos crear una (D-4).

La solución es una función `SECURITY DEFINER` (módulo 03) que recorre los estudios **uno por uno**, cambiando `app.tenant_id` en cada vuelta. `packages/db/migrations/0091_catalogo_funciones.sql:231-283` (recortado):

```sql
CREATE OR REPLACE FUNCTION public.catalogo_senales(p_token_hash bytea)
  RETURNS TABLE (ruc character(11), senal text, n integer)
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_n_min CONSTANT integer := 3;
  v_previo text := current_setting('app.tenant_id', true);
  -- …
BEGIN
  IF NOT coalesce(auth.plataforma_vigente(p_token_hash), false) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'permiso_denegado';
  END IF;
  FOR v_estudio IN SELECT e.e FROM sistema.estudios_ids() AS e(e) LOOP
    PERFORM set_config('app.tenant_id', v_estudio::text, true);
    -- … ¿plan pagado vigente y aporte encendido? entonces acumula (RUC, señal) distintos
  END LOOP;
  PERFORM set_config('app.tenant_id', coalesce(v_previo, ''), true);
  RETURN QUERY
    SELECT u.r::character(11), u.s, count(*)::integer
      FROM unnest(v_rucs, v_senales) AS u(r, s)
     GROUP BY u.r, u.s
    HAVING count(*) >= v_n_min
     ORDER BY u.r, u.s;
END
```

Es como un **auditor que visita cada oficina con una llave distinta cada vez**, anota solo «RUC y señal» en una libreta propia y se va. Al final entrega la libreta resumida: nunca dice de qué oficina salió cada línea.

Las defensas, una por una:

| Defensa | Dónde |
|---|---|
| Valida primero que quien llama es super-admin con sesión viva y factor completo | `auth.plataforma_vigente`, antes de tocar ningún estudio |
| Dueño `contapp_migrator`, **sin** `BYPASSRLS`: RLS sigue aplicando dentro | La función solo ve el estudio que fija en cada vuelta |
| Restaura `app.tenant_id` al terminar | Última línea del bucle; ante un error, el `set_config` local se deshace con la transacción |
| Solo estudios con **plan pagado vigente** (P-4) | Frena a quien cree estudios falsos gratis para forzar un conteo |
| Solo estudios con el **aporte encendido**, incluido lo anterior (P-5) | Apagar el aporte retira lo previo del conteo, sin borrarlo |
| Reglas **eliminadas** no cuentan (021 P-9) | `r.eliminada_en IS NULL` |
| Cuenta **estudios distintos**, no confirmaciones | Un estudio con 10 clientes cuenta 1 |
| `HAVING count(*) >= 3` | Constante **dentro de la función**: sin argumento ni ajuste que la cambie |

### Qué es k-anonimidad

Decir «el estudio Pérez corrige este RUC» sería una fuga. Decir «2 estudios lo corrigen» deja deducir demasiado a quien controla dos cuentas. La **k-anonimidad** exige que cada dato publicado lo respalden **al menos k** personas o entidades: aquí **k = 3 estudios**. Las celdas con n = 1 o n = 2 se **suprimen**.

La respuesta solo trae `ruc`, `senal` (DG, DGNG, DNG, R-ISC o R-ICB) y `n`. Nunca tenant, cliente, fechas ni número de confirmaciones.

### Funciones SQL del super-admin

El catálogo se edita con cuatro funciones del esquema `auth` (`0091_catalogo_funciones.sql:46-210`), todas con la misma cabecera de seguridad:

- `auth.catalogo_listar`, `auth.catalogo_crear`, `auth.catalogo_editar` y `auth.catalogo_historial`.
- Dueño `contapp_auth`, `EXECUTE` solo para `contapp_backend`.
- Cada una **revalida la sesión**: token vivo, alta en `admin_plataforma` y factor distinto de `pendiente`. Si no, `42501 permiso_denegado`.
- Validan las entradas **antes** de escribir, para que un CHECK nunca devuelva la fila en un mensaje de error.

`catalogo_editar` aplica el compare-and-set por `version`, y escribe la fila de historial con `antes` y `despues`.

### Rutas y pantalla

El backend expone cinco rutas bajo `plataforma/catalogo`, todas `@SoloPlataforma` (`apps/backend/src/modules/plataforma/catalogo.controller.ts:13-54`): listar, `senales`, crear, editar (`PUT :ruc`) e historial. `senales` va **antes** de `:ruc` en el código: si no, Nest tomaría «senales» como un RUC. Un usuario de estudio recibe 403 en todas.

La pantalla es `/admin/catalogo`, titulada «Catálogo de proveedores» (`apps/frontend/app/(plataforma)/admin/catalogo/page.tsx`). Tiene:

- La tabla «Proveedores del catálogo» con «Buscar proveedor», «Editar», «Desactivar» y «Ver historial».
- El formulario con «Emisor de ISC», «Emisor de ICBPER», «Nota» y los botones «Agregar proveedor» y «Guardar cambios».
- La tarjeta **«Señales»** (RUC, señal, estudios) con el botón **«Marcar»**. Sin celdas: «Aún no hay señales con suficientes estudios."

«Marcar» **solo prellena el formulario** (`catalogo-senales.tsx:6`, `formularioDeSenal` en `lib/catalogo.ts:148`): pone el RUC y la marca según la señal. La decisión y el guardado son del super-admin. Una señal que dice R-ICB prellena «Emisor de ICBPER».

## 5. Lupa de ventas (034)

### El problema

En compras (módulo 13) abrías la lupa de un comprobante y veías la cabecera, los ítems y la comparación SIRE contra XML. En ventas no había nada equivalente. La boleta **B001-290** era una fila sin detalle.

La spec 034 (nivel C: no cambia montos ni reglas) dice en su objetivo: que el contador abra la lupa de una venta y pueda **subir su XML**. No agrega worker ni migraciones: la tabla `documento_xml` ya guarda el XML **por identidad del comprobante** (0035), y una venta del cliente es un comprobante como otro.

### Reutilizar, no copiar

El armazón del modal (foco atrapado, flechas ← →, Esc, devolver el foco) salió de `lupa-compra.tsx` a `apps/frontend/components/lupa/armazon-lupa.tsx` (D-6). Compras y ventas lo usan sin duplicarlo. Las pruebas `lupa-compra*.spec.tsx` siguen verdes (CA-10): la señal de que la extracción no rompió nada.

Lo que cambia entre libros es lo que se **compara**. `packages/shared` define 10 columnas para ventas (eran 7 hasta la 060) y el backend las arma en `compararVenta` (`apps/backend/src/modules/ventas/detalle-venta.ts`, recortado):

```ts
  const sire: Record<ColumnaComparacionVenta, Money> = {
    bi: Money.suma([m(venta.baseGravada), m(venta.descuentoBase)], moneda),
    igv: Money.suma([m(venta.igv), m(venta.descuentoIgv)], moneda),
    exportacion: m(venta.exportacion),
    baseIvap: m(venta.baseIvap),
    ivap: m(venta.ivap),
    noGravado: Money.suma([m(venta.exonerada), m(venta.inafecta)], moneda),
    isc: m(venta.isc),
    icbper: m(venta.icbper),
    otrosTributos: m(venta.otros),
    total: m(venta.total),
  };
```

El SIRE de ventas separa «exonerada» e «inafecta», pero el XML las junta en un solo total de **no gravado**. Por eso se suman antes de comparar. La pantalla lo dice: «Exonerada + inafecta (DGNG + DNG)» (`apps/frontend/lib/lupa-ventas.ts:72`).

La base y el IGV van con su descuento porque el XML trae el neto. «Exportación», «Base IVAP» e «IVAP» salen con `sinComparar: true`: el lector de XML no las totaliza, así que la pantalla dice «No se compara». El valor FOB embarcado y las operaciones gratuitas van aparte, en `informativos`, y se muestran como «Otros datos del SIRE».

Cada columna lleva `difiere`, calculado con `Money.igual`, no con `number`. La diferencia se resalta **con texto**, sin regla ni explicación: 011 es solo de compras.

**XML en dólares y venta en soles (072, R-11).** Si el comprobante y su XML están en dólares y la venta ya está en soles (`monedaDeMontosVenta` = `PEN`: el SIRE con tipo de cambio, o una agregada ya confirmada), `xmlEnSoles` (`apps/backend/src/modules/ventas/detalle-venta.ts`) convierte el XML con el tipo de cambio de la venta antes de comparar, con `totalesEnSoles` (`packages/domain/src/ubl/en-soles.ts`). Entonces `xml` va en soles, `xmlOriginal` trae los dólares y `difiere` usa `difiereDelXml`: ±0.01 por cada columna distinta de 0.00 que forma la cifra. Si la conversión no es posible (tipo de cambio inválido, monedas mezcladas o desborde), `xml` queda como viene, ninguna columna difiere y `comparable` sale en falso: la pantalla dice «No se compara».

Desde la 059, `venta` aquí son los montos **vigentes**: en una venta corregida, la columna «SIRE» se titula «Corregida».

### Identidad: ¿este XML es de esta venta?

Al subir un XML hay que asegurar que sea el de **esa** venta. `compararIdentidadVenta` (`packages/domain/src/ubl/identidad.ts:55-76`) compara cinco campos: RUC del emisor (que es el RUC del **cliente**), tipo, serie, número y receptor.

El receptor se salta con **consumidor final** (documento `-` o tipo `0`): no hay documento del comprador que comparar. Si algo no coincide, el backend responde **422 `xml_ajeno`** con la lista de campos y la pantalla escribe «El XML no corresponde a este comprobante: no coincide …» (`mensajeDeErrorXml`, `lib/lupa-compras.ts:235`).

En compras los papeles se invierten (el emisor es el proveedor). Por eso se escribió una función **nueva** en vez de tocar la de compras (D-3): lo ya probado no se modifica.

### Lo demás ya existía

`LupaVentasService.subir` (`apps/backend/src/modules/ventas/lupa.service.ts:91-145`) sigue el mismo orden que compras, con las defensas de 016:

1. Parsea el XML con el parser seguro del dominio **antes** de tocar BD o storage (módulo 13, sección 3).
2. Abre `withTenant`, comprueba el cliente (404 si es ajeno, 409 si está archivado) y la identidad.
3. Si ya hay un XML `real` o `subido`: **409 `xml_existente`**. Uno `simulado` sí se puede reemplazar.
4. Guarda el archivo y inserta `documento_xml` en la **misma transacción**. Si la transacción falla, borra el archivo.

Las rutas viven bajo `/clientes/:clienteId/periodos/:periodo/ventas/:ventaId`. Leer pide `clientes.ver`; subir pide `sire.clasificar`. Una venta ajena da 404, igual que una inexistente.

### En pantalla

En la grilla de ventas, cada fila tiene un botón de lupa con el nombre accesible «Ver comprobante B001-290». El modal se titula «Comprobante de venta B001-290» y muestra:

- La cabecera, con «Consumidor final» si la contraparte es `-`, el origen (SIRE o Manual) y las marcas **«No cuadra»** (módulo 11, sección 6) y **«Excluida»** (módulo 10).
- La sección «XML del comprobante»: sin XML dice **«Sin XML»** con el botón «Subir XML». Con XML ofrece «Descargar XML» y los ítems.
- Para tipos fuera de 01, 03, 07 y 08 no hay botón y la pantalla explica por qué: «Este tipo de comprobante no tiene XML que subir: solo las facturas, boletas y notas de crédito y de débito (01, 03, 07 y 08) lo admiten.»

034 trae además un cambio en compras: «Subir XML» aparece también cuando el estado es **«Pendiente»** (`estado-xml.tsx:207`). El trabajo `xml.obtener` que termina después **omite** el XML ya subido (módulo 13, sección 6), así que el contador no pierde su archivo.

## 6. Cruce de ventas con los emitidos en SOL (035)

### El problema

El SIRE entrega una **propuesta** de ventas. Pero la propuesta puede venir incompleta, como pasó con la boleta B001-291. El módulo 11 mostró cómo la correlatividad **detecta** el salto de la boleta 291. El cruce con SOL **encuentra** el comprobante que falta, comparando contra lo que SOL dice haber recibido.

Es como **conciliar el libro bancario con el estado de cuenta**: lo que está en el estado de cuenta y no en tu libro es lo que te falta registrar.

### Tres piezas separadas

**1. Un puerto nuevo, `SolEmitidos`** (`packages/sunat/src/puertos.ts:324-329`):

```ts
export interface SolEmitidos {
  listarComprobantesEmitidos(
    credencial: CredencialSol,
    opciones: { periodo: string },
  ): Promise<ComprobanteEmitidoSol[]>;
}
```

Devuelve los comprobantes emitidos del periodo, por **fecha de emisión**, con montos como cadenas decimales. Los que SOL no da llegan como `null`, no como `0.00`: no saber no es cero.

El puerto está **separado** de `SolPortal` a propósito: agregarle un método rompería los dobles de prueba ajenos (comentario del puerto). Solo el worker lo usa. Hoy solo existe `MockSolEmitidos` (módulo 25, sección 1: por qué esto sigue simulado).

**2. Un trabajo del worker, `sol.ventas.cruzar`.** Es el patrón de siempre (módulo 05): el backend **solo encola**, el worker habla con SOL. `apps/worker/src/trabajos/procesadores/cruzar-emitidos.ts:96-149` (recortado):

```ts
    // (3) Una lectura de SOL, sin transacción abierta.
    const recibidos: unknown = await d.solEmitidos.listarComprobantesEmitidos(cred, { periodo });

    // (4) Todo o nada.
    if (!Array.isArray(recibidos)) throw new ErrorDatos();
    if (recibidos.length > TOPE_EMITIDOS_CRUCE) throw new ErrorDatosCruce("cruce_demasiado_grande");
    for (const crudo of recibidos) {
      const fila = FILA.safeParse(crudo);
      if (!fila.success) throw new ErrorDatos(); // sin copiar ni el mensaje de zod ni la fila
      // …
    }
    // (5) Una transacción, una escritura.
    await d.db.withTenant(ctx, (tx) => registrarCruce(tx, { clienteId: t.clienteId, periodo, trabajoId: t.id, emitidos }));
```

Tres cuidados:

- **La lectura de SOL va fuera de toda transacción**: esperar a un portal lento con una transacción abierta ocuparía conexiones de la BD (módulo 05).
- **Todo o nada.** Una fila ilegible, o más de **20.000** emitidos, y no se guarda nada.
- El `resultado` trae **solo conteos**: ni RUC, ni documentos, ni montos.

**3. Tablas con solo inserción: `venta_cruce` y `venta_cruce_emitido`** (migración 0089). El encabezado guarda los conteos y cada emitido guarda **la foto de lo que SOL dijo** en `NUMERIC(14,2)`, nulo si faltaba. Tienen RLS forzada. **Ningún rol de la app puede `INSERT`, `UPDATE` ni `DELETE`**: solo la función `venta_cruce_registrar` escribe, y valida cada fila con expresiones regulares **antes** de convertir. Ninguna conversión puede fallar a mitad de camino.

Repetir el cruce crea un encabezado **nuevo**; el vigente es el más reciente.

### El cruce es una función pura

La comparación **no** se hace al guardar sino **al leer**. `packages/domain/src/cruce-ventas/cruce.ts:117-137`:

```ts
export function cruzarEmitidos<E extends EmitidoCruce>(emitidos: readonly E[], ventas: readonly VentaPresente[]): ResultadoCruce<E> {
  const presentes = new Set<string>();
  const fuera = new Set<string>();
  for (const v of ventas) {
    const clave = claveNormalizada(v.tipo, v.serie, v.numero);
    presentes.add(clave);
    if (v.excluida === true) fuera.add(clave);
  }

  const faltantes: E[] = [];
  const anulados: E[] = [];
  const excluidas: E[] = [];
  for (const e of emitidos) {
    const clave = claveNormalizada(e.tipo, e.serie, e.numero);
    if (!presentes.has(clave)) (e.estado === "anulado" ? anulados : faltantes).push(e);
    else if (e.estado !== "anulado" && fuera.has(clave)) excluidas.push(e);
  }
  faltantes.sort(compararEmitidos);
  anulados.sort(compararEmitidos);
  return { faltantes, anulados, excluidas: unoPorClave(excluidas) };
}
```

Es lógica de negocio sin IO (módulo 08), y no calcula dinero: los montos pasan como cadenas. La identidad es `claveNormalizada` (módulo 11, sección 3): `03|b001|00291` y `03|B001|291` son **la misma venta**.

Cuentan como presentes **todas** las ventas del periodo: las del SIRE, las `manual` y las **excluidas** (013 D7). Una venta excluida del archivo sigue estando en la propuesta; por eso no se pide «agregarla» otra vez. Desde 059a (R-4), una venta excluida que SOL lista como vigente no sale como faltante: `cruzarEmitidos` la devuelve en `excluidas`, una vez por venta aunque SOL la traiga dos veces, y la tarjeta la muestra como «Emitidas y excluidas por ti: N», sin botón. Un anulado en SOL sigue solo en `anulados`.

Al calcular **al leer**, la tarjeta siempre usa las ventas **actuales**. Si agregas B001-291, desaparece de los faltantes sin volver a consultar SOL (CA-1). `CruceVentasService.leer` (`apps/backend/src/modules/ventas/cruce.service.ts:108-135`) hace esta cuenta.

### Agregar: sin atajos

«Agregar» no escribe la venta desde el cruce. Abre el formulario de **Agregar venta** de 013, **prellenado** con lo de SOL, y al enviar usa la ruta de siempre: con su permiso, su cuadre, su 409 por duplicado y los bloqueos de 012b (D-7). La venta nace con origen `manual`.

Los componentes que SOL no dio quedan en `0.00` en el formulario para que el contador los complete (`lib/cruce-ventas.ts`, `componenteVacio`). Una nota de crédito 07 faltante se guarda **en negativo**, igual que en el SIRE (CA-2). Si el comprobante de SOL es en dólares, el formulario sale en USD con su tipo de cambio, y la vista «Se guardará en soles» muestra los montos convertidos antes de guardar (072, R-7).

### En pantalla

En `/clientes/<id>/ventas`, la tarjeta **«Cruce con SOL»** muestra:

- «Aún no se cruzó este periodo con SOL.» o «Último cruce: …».
- El botón **«Cruzar con SOL»**, que encola el trabajo y lo sigue con el lector de trabajos (módulo 06). Pide el permiso `sire.descargar` (P-5).
- La lista **«Emitidos en SOL que faltan en la propuesta»**, cada fila con serie y número, fecha, receptor, total y el botón **«Agregar»** (que pide `sire.clasificar`). Si no falta nada, dice **«Todo lo emitido en SOL está en la propuesta»**.
- La lista **«Emitidas y excluidas por ti: N»** (059a, P-4): los vigentes en SOL que el contador excluyó del archivo. Sin «Agregar». Solo aparece si hay alguno.
- La lista **«Anulados en SOL»**, informativa y **sin «Agregar»** (P-3). Si no hay: «No hay comprobantes anulados en SOL.»

Sin credencial SOL, el `POST` responde 409 y la pantalla muestra el aviso de credenciales (el mismo que usan los buzones). Con el periodo `generado`, el cruce **corre** (solo lee), pero «Agregar» da 409 `periodo_generado`.

## 7. Lo que enseñaron los hallazgos

033 es de riesgo **A** y pasó dos rondas adversariales. 034 (nivel C) y 035 (nivel B) no tuvieron ronda adversarial; sus criterios se verificaron con pruebas propias.

### H-2: dos reglas sobre la misma base (media)

R-ISC saca el ISC de la base imponible. R-ICB sacaba el ICBPER de la **misma** base sin descontar el ISC que R-ISC aún no movía. Entre las dos se restaba más de lo que la base tenía, y el resultado **dependía del orden** en que el contador aceptara.

La corrección (T17) es `minimoDeBi`: la base cede solo si conserva el gravado del XML **más** el ISC del XML pendiente. Está en `r-icb.ts:40-60` y la prueba es `catalogo-033-r1.adv.spec.ts`.

**Lección:** dos reglas que leen y escriben la misma columna son un problema de **orden**. La respuesta no es «ejecutar en cierto orden» sino que cada una **reserve lo que la otra necesita**.

### H-3, H-4, H-10, H-11: texto que parece vacío o cambia la pantalla (baja)

La nota aceptaba marcas **bidi** (que invierten el sentido de lectura), la razón social aceptaba los separadores U+2028 y U+2029, y después una razón formada **solo por espacios ignorables**, que se ve vacía. La corrección vive en la BD **y** en `shared` (`packages/shared/src/plataforma/catalogo.ts:27-41`), porque en H-10 las dos capas daban veredictos distintos.

**Lección:** un texto que **se ve vacío** no está vacío. Y validar en una sola capa deja la otra como puerta abierta.

### H-5 y H-8: «solo inserción» tiene que cubrir `TRUNCATE` y al dueño (baja)

El trigger del historial cubría `UPDATE` y `DELETE`, pero **no `TRUNCATE`**, que vacía la tabla sin pasar por filas (H-5). Y el dueño de `correccion_confirmacion` podía cambiar o borrar sus filas (H-8). Las migraciones 0092 y 0093 lo cerraron.

**Lección:** inmutable es inmutable **para el dueño también**, y por las cuatro vías: `UPDATE`, `DELETE`, `TRUNCATE` y `COPY`.

### H-6: las palancas del super-admin no dejaban rastro (media)

El conteo depende de qué estudios tienen plan pagado (P-4), y el super-admin puede cambiar planes con `suscripcion_asignar` o `plan_editar` sin dejar rastro. La 0093 agregó `plataforma.suscripcion_asignada` y `plataforma.plan_editado`, con actor, estudio y plan, sin secretos.

### H-1 y H-9: los límites que se aceptaron

No todo hallazgo se corrige. El usuario **aceptó** dos límites del modelo, por escrito en la spec («Límites aceptados»):

- **H-1.** El super-admin puede romper k = 3 si cambia planes a propósito. Es el operador de confianza, y todo cambio queda auditado.
- **H-9.** k cuenta **estudios**, no personas: tres estudios pagados del mismo dueño forman una celda con n = 3.

**Lección:** una defensa se diseña **contra un adversario concreto**. Aquí es un estudio curioso; contra el propio operador, la defensa es la auditoría, no el cálculo.

## Práctica

**A. R-ICB y el cruce, sin base de datos** (pruebas puras del dominio):

```bash
pnpm --filter @contapp/domain exec vitest run src/reglas/r-icb.spec.ts src/cruce-ventas/cruce.spec.ts
#  Test Files  2 passed (2)
#       Tests  59 passed (59)
```

**B. `cruzarEmitidos` con tus manos** (desde la raíz, tras `pnpm --filter @contapp/domain build`):

```bash
cd packages/domain && node -e '
const d = require("./dist");
const e = (t, s, n, estado) => ({ tipo: t, serie: s, numero: n, fechaEmision: "2026-10-05", tipoDocReceptor: "-", docReceptor: "-",
  nombreReceptor: "", moneda: "PEN", tipoCambio: null, baseGravada: null, igv: null, exonerada: null, inafecta: null, isc: null,
  icbper: null, otros: null, total: "10.00", estado: estado || "vigente", fuente: "portal" });
const r = d.cruzarEmitidos(
  [e("03", "B001", "00291"), e("03", "b001", "290"), e("07", "FC01", "5"), e("01", "F001", "9", "anulado")],
  [{ tipo: "03", serie: "B001", numero: "290" }]);
console.log(r.faltantes.map((x) => x.tipo + "-" + x.serie + "-" + x.numero), r.anulados.map((x) => x.serie + "-" + x.numero));
console.log(d.claveNormalizada("03", "b001", "00291"));'
# [ '03-B001-00291', '07-FC01-5' ] [ 'F001-9' ]
# 03|B001|291
```

`b001-290` coincide con la venta presente (sin importar mayúsculas), así que no sale. Faltan la boleta 291 y la nota de crédito. El anulado va aparte.

**C. El catálogo y su protección** (con la app levantada; `psql` como `postgres`; solo lectura; **no se ejecutó al escribir este módulo**):

```sql
-- ¿Qué roles de la app pueden leer qué columnas del catálogo?
SELECT grantee, column_name, privilege_type
FROM information_schema.column_privileges
WHERE table_name = 'proveedor_global' AND grantee LIKE 'contapp_%'
ORDER BY grantee, column_name;

-- No debe haber ninguna política entre estudios en las tablas de confirmación.
SELECT tablename, policyname FROM pg_policies
WHERE tablename IN ('correccion_confirmacion', 'regla_confirmacion');
```

Deberías ver `contapp_backend` y `contapp_worker` solo con `ruc`, `emisor_isc`, `emisor_icbper` y `activa`; y una única política `tenant_isolation` por tabla.

**D. En la aplicación.** Entra a `/clientes/<id>/ventas` con el cliente `20700000002` y el periodo `202610`, pulsa «Cruzar con SOL» y revisa la lista de faltantes. <!-- VERIFICAR: qué faltantes devuelve exactamente el mock para el RUC 20700000002 y el periodo 202610 con los datos sembrados; el mock genera B001-291, una nota 07, una factura USD, un anulado y un número con ceros, pero no se corrió la app -->

## Impacto en ContApp

- Un proveedor de bolsas o de bebidas se **marca una vez** y todos los estudios dejan de equivocarse con él, sin que ninguno vea a otro.
- El monto del ICBPER sale **exacto del XML**: el contador acepta, no calcula.
- El cruce con SOL encuentra comprobantes que el SIRE no trajo y evita presentar un periodo incompleto.
- Todo corre hoy con adaptadores **simulados** (módulo 25): la lógica ya está probada, falta solo el portal real.

## Errores comunes

- **«Marqué un RUC en el catálogo y la compra del mes no cambió.»** Es lo esperado (D-6): la marca rige desde la siguiente evaluación. Re-evalúa el periodo.
- **«Quiero ver cuántos estudios aportaron algo, pero salen menos de tres.»** No salen. Es el diseño: una celda con n = 1 o n = 2 se suprime.
- **«Quiero leer `razon_social` desde el backend.»** PostgreSQL responde «permiso denegado»: el grant es solo de cuatro columnas.
- **«El cruce dice que falta una venta que ya agregué.»** La tarjeta se recalcula al leer; recarga. Si sigue, compara la serie y el número normalizados (`B001` y `b001` son lo mismo).
- **«Subí un XML y dice 422 `xml_ajeno`.»** El XML es de otro comprobante, de otro emisor o de otro receptor. La pantalla nombra los campos que no coinciden.

## Ejercicios

1. ¿Por qué `proveedor_global` no tiene `tenant_id`, y qué impide que un estudio lea su razón social?
2. En `catalogo_senales`, ¿por qué se restaura `app.tenant_id` al final del bucle?
3. R-ICB encuentra `dif = 1.50` pero «otros tributos» vale 1.00 y «no gravado» es 0. La base DG es 101.50 y el XML dice gravado 100.00. ¿De dónde sale el ICBPER?
4. Un estudio aporta la señal R-ICB de un RUC 10 con el aporte encendido. ¿Cuántas filas quedan en `correccion_confirmacion`?
5. ¿Por qué el cruce de 035 calcula los faltantes **al leer** y no al guardar?

<details><summary>Solución</summary>

1. Porque el conocimiento es de todos y no pertenece a ningún estudio. Lo protegen los **grants por columna** (`0090:88-91`): backend y worker solo leen `ruc`, `emisor_isc`, `emisor_icbper` y `activa`; la razón social queda para `contapp_auth`.
2. Porque el valor es de la **sesión** del llamador. Si quedara apuntando al último estudio visitado, la siguiente consulta del mismo llamador correría con ese estudio por RLS: una fuga. La función guarda `v_previo` y lo devuelve al terminar (`0091:238, 273`).
3. De la **base imponible**: «otros» vale menos que `dif` y «no gravado» es cero, así que no caben. La base DG (101.50) puede ceder 1.50 porque le queda 100.00, que es el gravado del XML (más el ISC pendiente, aquí cero). La sugerencia mueve 1.50 de `biDg` a `icbper`.
4. Ninguna. `correccion_confirmar` devuelve `false` sin escribir si el documento no es tipo 6 o el RUC no empieza con 20 (D-7, CA-7).
5. Porque así usa siempre las ventas **actuales** del periodo. Lo agregado después sale de los faltantes sin volver a pedirle nada a SOL (D-5). Si se calculara al guardar, la lista quedaría desfasada.

</details>

## Para profundizar

- Specs: [033 spec](../specs/033-catalogo-global-icb/spec.md) y su `plan.md` (contratos SQL y la decisión T10 de seguridad), [034 spec](../specs/034-lupa-ventas/spec.md) y [035 spec](../specs/035-cruce-emitidos-sol/spec.md).
- `docs/specs/HALLAZGOS.md`: filas de `033-catalogo-global-icb` (H-1 a H-11).
- `docs/specs/033-catalogo-global-icb/revision.md`: observaciones del arquitecto sobre las funciones de plataforma.
- k-anonimidad (concepto): <https://es.wikipedia.org/wiki/K-anonimato>
- Privilegios por columna en PostgreSQL: <https://www.postgresql.org/docs/17/sql-grant.html>
- `SECURITY DEFINER` y `search_path`: <https://www.postgresql.org/docs/17/sql-createfunction.html#SQL-CREATEFUNCTION-SECURITY>
