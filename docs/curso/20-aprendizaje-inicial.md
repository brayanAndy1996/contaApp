# 20 · Aprendizaje inicial: el historial de un cliente nuevo

> Módulo anterior: [19-buzones-sol.md](19-buzones-sol.md) · Siguiente: [21-prorrata-y-gastos-no-deducibles.md](21-prorrata-y-gastos-no-deducibles.md) · Índice: [00-indice.md](00-indice.md)
>
> Cubre la spec **025** (aprendizaje de arranque: importar historial y modo estándar R-STD). Conviene haber leído [03](03-rls-y-withtenant.md), [05](05-bullmq-y-la-cola.md), [08](08-dinero-y-dominio.md) y, sobre todo, [16](16-reglas-aprendidas.md) (reglas aprendidas, R-HIS).

## Lo que aprenderás

- Qué problema resuelve 025 frente a 021: la regla de un proveedor **ya existe en el pasado** del cliente, y hay que descubrirla en vez de esperar a que alguien la clasifique.
- Cómo el worker lee hasta 12 periodos **sin guardar compras**, y qué es el «solo lo agregado».
- Cómo `aprenderDeHistorial` decide un destino con la regla «≥ 80 % y al menos 2», **sin números decimales**.
- Cómo una **candidata** se convierte en la regla de 021 sin que nadie sobrescriba a nadie.
- Qué es **R-STD**, el modo estándar para la Amazonía, y por qué es una sugerencia y no una regla aprendida.
- Qué enseñaron los hallazgos: una importación vacía que borraba la revisión del contador y un comprobante que se contaba dos veces.

---

## 1. El problema: heredar un archivador sin índice

El módulo 16 resolvió el mes a mes: el contador clasifica un proveedor, pulsa «Recordar» y la descarga siguiente lo aplica sola. Pero un **cliente nuevo** llega sin esa memoria. El contador tendría que clasificar a mano todos sus proveedores durante meses antes de que el sistema aprendiera algo.

Es como heredar el archivador de otro estudio: los comprobantes de los últimos doce meses están ahí, ya presentados, ya clasificados por alguien. Un asistente atento los hojea una vez, anota «a Ferretería X siempre la mandaron a DNG» y te pregunta si esa regla vale. Eso es 025.

La spec tiene dos mitades, ambas para cuando el cliente no tiene historial dentro de ContApp:

1. **Importar historial** (RF-112, HU-29): leer los periodos ya presentados, proponer una regla por proveedor con su frecuencia y dejar que el contador las revise y active.
2. **Modo estándar R-STD** (RF-113, HU-30): para clientes de la Amazonía con ventas exoneradas, sugerir DNG desde el primer periodo, sin necesidad de historial.

Dos principios valen para toda la spec:

- **Nada se aplica solo.** Una candidata es una *propuesta*. Solo cuando el contador la activa se vuelve una regla de 021, y recién entonces la aplica la descarga.
- **La versión 1 no cambia.** Lo que trajo el SIRE queda intacto (RNF-052); todo es una versión nueva, reversible, como viste en el módulo 16.

## 2. Leer el pasado por el puerto

### Un método nuevo en `SireApiClient`

Los periodos ya presentados se leen del SIRE, por el mismo puerto de la descarga (módulo 10). `packages/sunat/src/puertos.ts:288`:

```ts
descargarRegistroPresentado(token: TokenSire, solicitud: SolicitudRegistroPresentado): Promise<RegistroPresentadoSire>;
```

Devuelve las filas del registro de compras de **un** periodo, con el mismo tipo `FilaPropuestaSire` de la propuesta. El formato real del registro presentado depende del adaptador de 032; hoy responde el mock (`sire-api-client.mock.ts:214`), con un layout provisional. Es lo que dice la spec: si el registro real difiere, cambia **solo el adaptador**.

### Quién pide qué: el backend encola, el worker lee

El backend nunca llama a SUNAT. `ImportacionesService.importar` (`apps/backend/src/modules/aprendizaje/importaciones.service.ts`) hace, en **una** transacción:

1. Verifica que el cliente sea visible y no esté archivado, y que existan las credenciales SOL y SIRE (409 `credencial_no_configurada`).
2. Llama a `reglas_importacion_iniciar`, que crea la importación `en_curso`. Una sola en curso por cliente: un índice único parcial lo exige (409 `importacion_en_curso`).
3. Encola `reglas.historial.importar` con solo `{ importacionId }` y fija el id del trabajo en la fila.

Los periodos salen de `periodosAImportar` (`periodos.ts`): del **mes anterior** al actual hacia atrás, en hora de Lima, 6 por defecto y 12 como máximo. Cruza el año: en enero de 2026 con 3 periodos salen `202512`, `202511` y `202510`. Los periodos **no viajan en el trabajo**: salen de la fila de la importación, así que un trabajo forjado no puede pedir otros.

### El worker: leer fuera de la transacción, escribir una sola vez

El procesador `importar-historial.ts` sigue la regla de 008 que ya conoces: **nunca llamar a una API externa con una transacción abierta**. Su cabecera numera los pasos:

```ts
//  (1) Lee la importación y el RUC en una `withTenant` corta y la cierra.
//  (2) Por periodo, del más reciente al más antiguo, llama al puerto SIN transacción abierta (008 D6)…
//  (3) `aprenderDeHistorial` (dominio) deduce las candidatas…
//  (4) UNA transacción con `reglas_importacion_completar`, sin SAVEPOINT. Nunca toca compras, versiones ni reglas.
```

Dos decisiones merecen explicación:

- **«Solo lo agregado» (D-2).** El worker no guarda filas, montos ni comprobantes. Reduce cada fila a lo que el dominio necesita (`aFilaHistorial`), deduce en memoria y escribe **por proveedor**: documento, razón social, destino propuesto y conteos. El historial completo nunca se queda en la base de datos; si el cliente se elimina (037), solo hay que borrar candidatas.
- **Sin `SAVEPOINT` (D-1).** Viene de la nota de 0038 (módulo 13): el trigger `compra_version_worker_acotado` y `aplicar_regla_historial` reconocen la compra por `xmin = pg_current_xact_id()`, y dentro de un `SAVEPOINT` ese número cambia, así que fallarían cerrados (42501). 025 ni siquiera inserta compras; aun así, una prueba fija que insertar una compra dentro de un `SAVEPOINT` del worker **sigue fallando**. Es una cerca contra un error futuro.

Un periodo sin registro no tumba la importación: `ErrorDatos` se anota en `periodosSinDatos` y el bucle sigue. Pero una credencial rechazada o un portal caído sí fallan el trabajo, como la descarga.

## 3. Deducir: contar comprobantes con enteros

`aprenderDeHistorial` (`packages/domain/src/reglas/aprender.ts:127`) es la parte pura. Para cada proveedor cuenta **comprobantes** y los reparte entre destinos con la regla de D-3:

- Un comprobante cuenta para el destino donde tiene base gravada distinta de cero. Las notas de crédito cuentan por valor absoluto, porque el signo no importa para saber «dónde cae».
- Con base en **dos o más** destinos es **mixto**: suma al total y a ningún destino.
- Sin base gravada no cuenta. Sin proveedor identificable (documento vacío, «-», fuera de la gramática) tampoco.

Luego aplica el umbral de U-2. `aprender.ts:91`:

```ts
/** Destino propuesto por U-2: al menos 2 y al menos 80 % del total, único (sin empate). */
function propuesto(c: Conteos): Destino | null {
  const cumplen = DESTINOS.filter((d) => c[d] >= 2 && 5 * c[d] >= 4 * c.total);
  return cumplen.length === 1 ? (cumplen[0] as Destino) : null;
}
```

`5 * c >= 4 * total` es «c / total ≥ 0,8» multiplicado en cruz. Así se evita dividir: **el umbral se decide con enteros**, sin el error de redondeo de `0.8`. Con 4 DNG de 5 comprobantes, 20 ≥ 20 se cumple exactamente.

Un resultado real con datos de ejemplo (RUC ficticios de 11 dígitos):

```text
20100000001  destino DNG   conteos {DG:1, DGNG:0, DNG:4, mixto:0, total:5}  en 2 periodos
20200000002  destino null  conteos {DG:1, DGNG:0, DNG:1, mixto:0, total:2}  en 1 periodo
20300000003  destino null  conteos {DG:1, DGNG:0, DNG:0, mixto:0, total:1}  en 1 periodo
```

La primera cumple el 80 % justo. La segunda empata: no hay propuesta (**«sin criterio claro»**). La tercera tiene un solo comprobante (el mismo comprobante repetido cuenta una vez, ver sección 7): no llega al mínimo de 2.

Las «sin criterio claro» **no se descartan**: se guardan sin destino y el contador puede elegirlo a mano, de una en una (U-8). En pantalla la frecuencia se arma con `frecuencia()` (`apps/frontend/lib/aprendizaje.ts:123`): «11 de 12 comprobantes en DNG · en 5 de 6 periodos», con «· N mixtos» al final si hay.

## 4. Candidatas: tablas aparte y funciones acotadas

### Por qué no van en `regla_aprendida`

Una candidata **no es** una regla. Vive en dos tablas nuevas de `0061_reglas_importacion.sql`:

- `regla_importacion`: una por pedido. Estado `en_curso`, `completada` o `fallida`, con los periodos y un resumen (leídos, sin datos, candidatas, sin criterio).
- `regla_candidata`: una por proveedor e importación (`UNIQUE (tenant, importacion, doc_tipo, doc_numero)`), con los conteos, el destino propuesto y su estado: `pendiente`, `activada`, `descartada` o `reemplazada`.

Mantenerlas aparte (D-4) protege lo que ya funciona: no tocan el índice único parcial de reglas vivas, ni los contadores «aplicada» y «aceptada», ni R-HIS. El esquema repite en la BD el umbral de U-2 con un `CHECK`:

```text
regla_candidata_umbral:  destino_propuesto IS NULL OR (el conteo del destino propuesto >= 2 AND 5·conteo >= 4·total)
```

Es doble firma otra vez: el dominio propone, la BD **también** verifica. Una candidata que la BD no admite no llega a existir.

### Solo funciones acotadas escriben

Ningún rol de la app puede hacer `INSERT`, `UPDATE` ni `DELETE` en esas tablas. Escriben siete funciones `SECURITY DEFINER` de `0062_reglas_importacion_funciones.sql` (con correcciones en `0064`), cada una con `search_path` fijo, mensajes de error fijos y `EXECUTE` solo al rol que corresponde:

| Función | La llama | Para qué |
|---|---|---|
| `reglas_importacion_iniciar` | backend | Crea la importación; cierra una colgada (autocierre a los 10 min) |
| `reglas_importacion_trabajo` | backend | Fija el id del trabajo, una vez |
| `reglas_importacion_completar` | worker | Valida **todo o nada** y escribe las candidatas |
| `reglas_importacion_fallar` | worker | Cierra como `fallida` con el motivo del trabajo |
| `reglas_candidatas_activar` | backend | Activa una, varias o todas |
| `reglas_candidata_reemplazar` | backend | Cambia el destino de una regla viva |

La séptima, `reglas_candidatas_descartar`, pasa una pendiente a `descartada` (la llama el backend). Una nueva importación **reemplaza** las candidatas pendientes de la anterior (pasan a `reemplazada`) y conserva las activadas y descartadas como historial.

## 5. De la candidata a la regla

### Activar

Activar crea una regla de 021. Lo hace `reglas_candidatas_activar`. Su bucle por candidata (`0064_reglas_importacion_ronda1.sql:320-372`, recortado):

```sql
IF r.estado <> 'pendiente' THEN resultado := 'no_pendiente'; …
v_destino := coalesce(destino elegido, r.destino_propuesto);
IF v_destino IS NULL THEN resultado := 'sin_criterio'; …
SELECT g.destino INTO v_viva FROM public.regla_aprendida g WHERE … AND g.eliminada_en IS NULL;
IF FOUND THEN resultado := CASE WHEN v_viva = v_destino THEN 'ya_aprendida' ELSE 'conflicto' END; …
INSERT INTO public.regla_aprendida (…, destino, activa, version, periodo_aprendido, …, origen)
VALUES (…, v_destino, true, 1, r.periodo_hasta, …, 'importacion')
ON CONFLICT (tenant_id, cliente_id, doc_tipo, doc_numero) WHERE eliminada_en IS NULL DO NOTHING
```

Cada candidata termina en un resultado claro: `activada`, `no_pendiente`, `sin_criterio`, `ya_aprendida` o `conflicto`. La pantalla los cuenta («1 omitida · conflicto con una regla vigente»).

Detalles de diseño:

- **`origen = 'importacion'`** distingue la regla en la pantalla («Importado del historial»). El `INSERT` del backend a `regla_aprendida` se restringió a columnas que **no incluyen `origen`**: solo esta función puede escribir `importacion`.
- **`periodo_aprendido` = el último periodo importado** (`periodo_hasta`). Como en 021 (módulo 16, P-5), la regla se aplica desde la descarga de un periodo **posterior**. Para el periodo ya cargado, la pantalla avisa: «Las reglas rigen desde la próxima descarga. Para el periodo que ya está cargado, usa la corrección masiva filtrando por proveedor.» (U-6).
- **Sin confirmación al catálogo (D-7).** Activar **no** inserta en `regla_confirmacion`. Para 033 solo cuentan «Recordar» y las filas aceptadas al revisar el periodo (módulo 16, sección 5): una candidata activada es una propuesta del sistema, no una decisión del contador sobre filas reales.
- **Concurrencia con «Recordar».** `ON CONFLICT … DO NOTHING` sobre el índice de reglas vivas: si un «Recordar» llega mientras corre la activación, **gana el que confirmó primero** y esta candidata sale como `ya_aprendida` o `conflicto`. Nunca se sobrescribe una regla en silencio.

### Conflictos y «Reemplazar»

Si el proveedor ya tiene una regla viva (D-6): con el **mismo** destino, la candidata queda `ya_aprendida` y no se activa; con **otro** destino, solo cambia con «Reemplazar» explícito. `reglas_candidata_reemplazar` hace un *compare-and-set* sobre la versión de la regla, el mismo patrón de 021: si otra persona la tocó, 409 `regla_cambiada`. «Activar todas» **omite** las que tienen conflicto y las informa.

La spec dejó una frontera deliberada: una regla viva pero **desactivada** con el mismo destino no se reactiva sola. La candidata muestra «La regla está desactivada: no se aplica a este proveedor. Se reactiva desde la página de reglas.» (`reglaInactiva` en `lib/aprendizaje.ts`). Quien la desactivó lo decidió; 025 no lo revierte.

### La pantalla

Está en `/clientes/<id>/reglas`, dentro de la página de reglas de 021: botón «Importar historial», y la tabla «Candidatas del historial» con cuatro pestañas («Propuestas», «Sin criterio claro», «Con conflicto», «Resueltas»). Los componentes viven en `apps/frontend/components/reglas/` (`importar-historial.tsx`, `candidatas-importadas.tsx`, `activar-candidatas.tsx`) y todos los textos en `apps/frontend/lib/aprendizaje.ts`. Importar, activar y descartar piden `reglas.gestionar` (Dueño, Administrador y Contador); ver, `reglas.ver`.

## 6. R-STD: el modo estándar

### Una sugerencia, no una regla

R-STD (RF-113, HU-30) es otra pieza del motor de reglas de 011, no una regla aprendida. Resuelve el caso del cliente de la Amazonía con ventas exoneradas y sin ventas mixtas, cuyas compras casi siempre van a DNG. No hace falta historial: basta el **perfil fiscal** del cliente (RF-036, ya guardado por 007a).

Es pura, en `packages/domain/src/reglas/r-std.ts`:

```ts
/** U-4: zona «amazonia» exacta, con ventas exoneradas y sin ventas mixtas. */
export function cumpleModoEstandar(perfil: PerfilCliente): boolean {
  return perfil.zona === "amazonia" && perfil.ventasExoneradas === true && perfil.ventasMixtas === false;
}

export function evaluarEstandar(fila: FilaInterna, ctx: ContextoInterno): Hallazgo | null {
  if (!ctx.modoEstandar || ctx.conRegla.has(fila.proveedor.clave)) return null;
  const biDg = fila.montos.obtener("biDg");
  const biDgng = fila.montos.obtener("biDgng");
  if (biDg.esCero() && biDgng.esCero()) return null;
  return crearHallazgo({ filaId: fila.id, regla: "R-STD", destino: "DNG", explicacion: MODO_ESTANDAR, … });
}
```

Comprobación real de `cumpleModoEstandar`: `amazonia` + exoneradas + sin mixtas → `true`; zona `general` → `false`; con ventas mixtas → `false`.

R-STD sugiere solo si se cumplen **todas**: el cliente cumple U-4, el proveedor **no** tiene una regla aprendida activa (ni siquiera a DG), la fila tiene base gravada fuera de DNG y no fue clasificada a mano (`clasificada = false`). Convive con R-NEW, R-ISC y R-MIX en la misma fila. Su texto en pantalla es «DNG por perfil del cliente», y se acepta con «Aceptar R-STD» una a una o en masa; aceptar da los mismos montos que clasificar a mano en DNG (CA-9).

### El contexto: perfil y proveedores con regla

Para evaluar, el dominio necesita saber dos cosas que no están en la fila: el perfil del cliente y qué proveedores ya tienen regla activa. El worker las lee en la **misma transacción** de la descarga (`apps/worker/src/trabajos/persistidores/compras.ts:237`):

```ts
const perfil = await leerPerfilCliente(tx, ctx.clienteId);
const conRegla = await leerProveedoresConRegla(tx, ctx.clienteId);
```

`leerProveedoresConRegla` llama a la función `reglas_proveedores_con_regla` (`0063`). Existe porque el worker **no tiene grant** sobre `regla_aprendida`, y `reglas_historial_vigentes` (módulo 16) devuelve vacío cuando R-HIS está apagado: R-STD necesita saber de las reglas activas **aun con R-HIS apagado**. La función toma el mismo bloqueo compartido que la de R-HIS y bloquea esas reglas `FOR SHARE`, así que editar o desactivar una regla espera a que termine la descarga. Un proveedor con regla activa nunca recibe una sugerencia contradictoria.

En el backend, `escritura.ts:103` hace lo mismo al aceptar una sugerencia: lee el perfil y, solo si cumple U-4, los proveedores con regla.

### El perfil se lee al evaluar

Cambiar el perfil del cliente **no** toca versiones ni hallazgos ya guardados (D-9): son solo inserción. Rige desde la evaluación siguiente. Y por eso `sigueVigente` (`apps/backend/src/modules/compras/transformar.ts:143`) hace una excepción:

```ts
if (actual.xml === null && guardado.regla !== "R-STD") return true;
```

Para otras reglas, sin XML el contraste de 014 basta. Para R-STD **siempre** se vuelve a evaluar con el perfil actual, porque su respaldo no es el XML sino el perfil. Si el perfil cambió desde que se guardó el hallazgo, aceptar da 409 `revisar_de_nuevo`: no se aplica una sugerencia que ya no rige.

## 7. Lo que enseñaron los hallazgos

025 es de riesgo A (el usuario lo subió desde B: una regla activada se aplica sola y un DNG mal deducido quita crédito fiscal). Tuvo **dos rondas adversariales**: 8 hallazgos (H-025-1-1 a H-025-1-7 y H-025-2-1), todos corregidos. Los tres más didácticos:

### Una importación vacía borraba la revisión del contador (H-025-1-6, media)

Si **todos** los periodos daban `ErrorDatos` (un SIRE que contesta «sin datos» a todo), el trabajo «completaba» una importación con **cero periodos leídos**. Y `completar` pasa a `reemplazada` todas las candidatas pendientes de la anterior. El contador perdía su trabajo de revisión por culpa de una respuesta vacía.

La corrección tiene dos capas (doble firma): el worker lanza `ErrorDatos` si `leidos === 0` (`importar-historial.ts:198`) y la migración 0064 hace que `reglas_importacion_completar` rechace con `22023` una importación sin periodos leídos. **Lección:** una operación que *reemplaza* algo no debe ejecutarse si no hay nada con qué reemplazar.

### Un comprobante contado dos veces (H-025-2-1, baja)

D-3 y U-2 dicen «comprobantes», pero el código contaba **filas**. Una sola factura DG que el adaptador devolvía dos veces (por ejemplo, una página leída dos veces) daba `n_dg = 2` y `n_total = 2`: cumplía el mínimo de 2 con un solo comprobante, y «Activar todas» la convertía en regla. Con el mock no ocurre; con el adaptador real de 032 sí podría.

La corrección (T20, sin migración: la deducción es del dominio) deduplica por **proveedor + tipo + serie + número** antes de contar (`claveComprobante`, `aprender.ts:100`). Si el mismo comprobante aparece con montos distintos, gana la fila del **periodo más reciente** y, en el mismo periodo, la de mayor monto por orden de código de caracteres, para que el resultado no dependa del orden de las filas (`gana`, `:116`). Una sola factura repetida da `total: 1` y `destino: null`.

Efecto colateral que enseña: el mock repetía los mismos comprobantes en cada periodo. Al contar una vez por comprobante, 6 periodos habrían colapsado a uno. Se cambió el mock para que la **serie lleve el mes** (`F001` en 202610 se vuelve `F610`). **Lección:** corregir el código sin corregir el dato de prueba hace que las pruebas pasen por la razón equivocada.

### Dos transacciones donde debía haber una (H-025-1-1, media)

`importar` creaba la importación en una transacción y encolaba el trabajo en otra. Si la cola del estudio estaba llena (429 `cola_llena`), quedaba una importación `en_curso` **sin trabajo**, y el siguiente intento recibía 409 `importacion_en_curso` durante 10 minutos (el autocierre). La corrección usa `encolarCon(... antes, despues)` para hacerlo todo en **una** transacción: o quedan importación y trabajo, o ninguno. **Lección:** cuando dos escrituras dependen una de la otra, o van en la misma transacción o necesitas un mecanismo de limpieza (que aquí existía, pero tardaba 10 minutos).

### Otros, en una línea cada uno

- **H-025-1-3:** «Reemplazar» sobre una regla desactivada dejaba la candidata `activada` pero la regla seguía inactiva. Ahora la reactiva (`activa = true`).
- **H-025-1-4:** U-8 pedía activar las «sin criterio» de una en una, pero solo la pantalla lo impedía. La BD ahora rechaza (`22023`) un lote con una sin criterio con destino elegido más cualquier otra con destino.
- **H-025-1-5:** completar una importación con el cliente archivado en mitad del trabajo. Ahora 55000.
- **H-025-1-7:** un registro con otro periodo que el pedido se contaba como leído. Ahora es «sin datos» de ese periodo.

## Práctica

**A. Deducir candidatas** (desde la raíz, tras `pnpm --filter @contapp/shared build` y `pnpm --filter @contapp/domain build`; solo lectura):

```bash
cd packages/domain && node -e '
const d = require("./dist");
const fila = (p, ruc, n, dg, dng) => ({ periodo: p, numeroDocProveedor: ruc, tipoComprobante: "01", serie: "F001", numero: String(n), biDg: dg, biDgng: "0.00", biDng: dng });
const filas = [
  fila("202609", "20100000001", 1, "0.00", "100.00"), fila("202609", "20100000001", 2, "0.00", "50.00"),
  fila("202610", "20100000001", 3, "0.00", "70.00"),  fila("202610", "20100000001", 4, "0.00", "80.00"),
  fila("202610", "20100000001", 5, "90.00", "0.00"),
  fila("202610", "20200000002", 1, "100.00", "0.00"), fila("202610", "20200000002", 2, "0.00", "100.00"),
  fila("202610", "20300000003", 1, "100.00", "0.00"), fila("202610", "20300000003", 1, "100.00", "0.00"),
];
for (const c of d.aprenderDeHistorial(filas).candidatas)
  console.log(c.proveedor.numero, c.destino, JSON.stringify(c.conteos), c.periodosConProveedor);
console.log(d.cumpleModoEstandar({ zona: "amazonia", ventasExoneradas: true, ventasMixtas: false }),
            d.cumpleModoEstandar({ zona: "general", ventasExoneradas: true, ventasMixtas: false }));'
# 20100000001 DNG {"DG":1,"DGNG":0,"DNG":4,"mixto":0,"total":5} 2
# 20200000002 null {"DG":1,"DGNG":0,"DNG":1,"mixto":0,"total":2} 1
# 20300000003 null {"DG":1,"DGNG":0,"DNG":0,"mixto":0,"total":1} 1
# true false
```

Experimenta: cambia el comprobante 5 del primer proveedor a `"0.00", "90.00"` y debería quedar 5 de 5 en DNG. Agrega un comprobante `F001-2` con base en DG al tercer proveedor y debería proponer DG (2 de 2: cumple el mínimo de 2 y el 80 %).

**B. Probar la deducción y R-STD** (no necesitan BD):

```bash
pnpm --filter @contapp/domain exec vitest run src/reglas/aprender.spec.ts src/reglas/aprender.propiedades.spec.ts src/reglas/r-std.spec.ts src/reglas/correcciones-t19.spec.ts
#  Test Files  4 passed (4)
#       Tests  124 passed (124)
```

**C. Probar el procesador del worker** (con dobles del puerto, sin BD):

```bash
cd apps/worker && pnpm exec vitest run src/trabajos/procesadores/importar-historial.spec.ts src/trabajos/procesadores/importar-historial.r1.spec.ts src/trabajos/procesadores/importar-historial.r2.spec.ts
#  Test Files  3 passed (3)
#       Tests  31 passed (31)
```

**D. Ver candidatas por estado** (con la app levantada y una importación hecha; `psql` como `postgres`; solo lectura, **no se ejecutó al escribir este módulo**). Debes ver una fila por estado, con la suma igual al número de candidatas de la última importación:

```sql
SELECT estado, count(*) AS candidatas,
       count(*) FILTER (WHERE destino_propuesto IS NULL) AS sin_criterio
FROM regla_candidata GROUP BY estado ORDER BY estado;
```

<!-- VERIFICAR: confirmar qué cliente de la siembra (RUC 20700000002, «PRUEBA CONTRIBUYENTE S.A.C.») tiene credencial SIRE válida y qué periodos devuelve el mock; ahí se puede probar «Importar historial» en vivo, y fijar el perfil Amazonía en la ficha del cliente para ver R-STD. -->

## Impacto en ContApp

- Un cliente nuevo no empieza de cero: en minutos, el contador ve una regla propuesta por proveedor con **su evidencia** («11 de 12 comprobantes en DNG»), no un número opaco.
- Nada cambia hasta que se activa. Si se equivoca, la regla se desactiva o elimina como cualquier regla de 021, y la fila «Según historial» se revierte.
- Un cliente de la selva recibe la sugerencia DNG desde su primera descarga, sin importar historial, y sin que un proveedor con regla propia reciba una sugerencia que la contradiga.
- No se guarda el historial de compras del cliente: solo el agregado por proveedor, que se borra con el cliente.

## Errores comunes

- **«Importé el historial y las compras de este mes no cambiaron.»** Es lo esperado (U-6): las reglas activadas rigen desde la **próxima** descarga. Para el periodo cargado, usa la corrección masiva filtrando por proveedor.
- **«“Activar todas” no activó una candidata.»** Si tiene conflicto con una regla viva o no tiene destino propuesto («sin criterio claro»), se omite y se informa. Las «sin criterio» se activan solo de una en una, eligiendo el destino.
- **«Reemplacé y me salió 409 `regla_cambiada`.»** Otra persona editó la regla después de que cargaste la pantalla. Recarga y repite.
- **«La importación quedó “en curso” y no me deja pedir otra.»** Un trabajo que murió sin cerrar se da por interrumpido a los 10 minutos (`reglas_importacion_iniciar`).
- **«R-STD no aparece en mi cliente.»** Comprueba las tres condiciones del perfil (zona Amazonía, ventas exoneradas, sin mixtas), que la fila tenga base gravada fuera de DNG y que no tenga una regla activa del proveedor (aun siendo DG) ni una clasificación manual.
- **«Quiero guardar las compras importadas para verlas en la grilla.»** No: es decisión de la spec (U-2b). Ver los periodos importados como periodos de ContApp es otra spec.

## Ejercicios

1. Un proveedor tiene 8 comprobantes: 6 en DNG, 1 en DG y 1 mixto. ¿Qué destino se propone y por qué?
2. ¿Por qué el umbral se escribe `5 * c >= 4 * total` y no `c / total >= 0.8`?
3. ¿Por qué `regla_candidata` es una tabla aparte y no filas de `regla_aprendida` con un estado «pendiente»?
4. El mock devuelve el periodo 202610 para todas las peticiones. ¿Cómo lo detecta el procesador (H-025-1-7) y qué hace con ese periodo?
5. Un cliente de la Amazonía con ventas exoneradas tiene una regla activa del proveedor X con destino DG. ¿R-STD sugiere DNG en las compras de X? ¿Por qué?
6. ¿Por qué el worker necesita `reglas_proveedores_con_regla` si ya existe `reglas_historial_vigentes`?

<details><summary>Soluciones</summary>

1. DNG: 6 de 8 comprobantes es 75 %. Con la fórmula, `5·6 = 30` no es `≥ 4·8 = 32`, así que **no** cumple. El destino queda «sin criterio claro» (`null`). El mixto cuenta en el total pero en ningún destino, y eso baja el porcentaje. Este es el tipo de borde que fija `aprender.spec.ts`.
2. Para decidir con enteros y evitar el error de redondeo de los decimales binarios (`0.8` no es exacto). 80 % exacto con muchos comprobantes se decide igual, sin depender del orden (ADV2-2).
3. Porque una candidata es una propuesta con otro ciclo de vida (pendiente, activada, descartada, reemplazada) y otros contadores. Mezclarla con `regla_aprendida` tocaría su índice único parcial, los contadores «aplicada» y «aceptada», y R-HIS tendría que filtrarlas (D-4).
4. Compara `registro.periodo` con el pedido; si difiere, lo trata como «sin datos» de ese periodo: no cuenta como leído y sus filas no pasan a la deducción. El mock se ajustó para devolver el periodo pedido.
5. No. R-STD omite a todo proveedor con regla aprendida activa (`ctx.conRegla`), sea cual sea su destino. La regla del contador manda (D-8).
6. Porque `reglas_historial_vigentes` devuelve vacío cuando R-HIS está apagado, y R-STD necesita las reglas activas **aunque** R-HIS esté apagado. Además solo da reglas con `periodo_aprendido` anterior al periodo; R-STD las quiere todas, sea cual sea el periodo.

</details>

## Para profundizar

- Spec: [025 spec](../specs/025-aprendizaje-arranque/spec.md) (D-1 a D-11, U-1 a U-8), su `plan.md` (contratos y orden de bloqueo) y [cierre](../specs/025-aprendizaje-arranque/cierre.md), con los riesgos aceptados (por ejemplo, que «Activar todas» no da el número de conflictos de antemano).
- Hallazgos H-025-1-1 a H-025-2-1: `docs/specs/025-aprendizaje-arranque/tasks.md`, tareas T15 a T20.
- Migraciones: `0061_reglas_importacion.sql` (tablas), `0062_reglas_importacion_funciones.sql` (funciones), `0063_reglas_proveedores_con_regla.sql` (R-STD) y `0064_reglas_importacion_ronda1.sql` (correcciones).
- Dominio: `packages/domain/src/reglas/aprender.ts` y `r-std.ts`; worker: `apps/worker/src/trabajos/procesadores/importar-historial.ts`.
- Pantalla: `apps/frontend/components/reglas/` y `apps/frontend/lib/aprendizaje.ts`.
- Restricciones `CHECK` en PostgreSQL: <https://www.postgresql.org/docs/17/ddl-constraints.html#DDL-CONSTRAINTS-CHECK-CONSTRAINTS>
