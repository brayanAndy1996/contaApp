# 21 · Prorrata del IGV y gastos no deducibles: dos cuentas que el contador no debe armar a mano

> Módulo anterior: [20-aprendizaje-inicial.md](20-aprendizaje-inicial.md) · Siguiente: [22-correo-y-cuenta-segura.md](22-correo-y-cuenta-segura.md) · Índice: [00-indice.md](00-indice.md)
>
> Cubre las specs **026** (prorrata e IGV estimado, RF-130 a RF-135) y **027** (gastos no deducibles, RF-116 a RF-118). Conviene haber leído [05](05-bullmq-y-la-cola.md), [08](08-dinero-y-dominio.md), [12](12-compras.md) y [16](16-reglas-aprendidas.md).

## Lo que aprenderás

- Qué es la **prorrata del IGV**, de dónde sale la ventana de 12 meses y cómo se calcula el coeficiente con `Money`, sin `number`.
- Cómo se obtiene el **PDT 621** por el puerto `SolPortal.obtenerDeclaraciones621` y por qué el backend nunca llama a SUNAT.
- Cómo se resuelve el origen de cada mes (declarado, manual, SIRE, falta) y cómo se calcula el IGV estimado con compras DG, DGNG y DNG.
- Cómo puntúa **R-GP** una compra sospechosa: palabras, excepciones, matriz, rubros CIIU, feriados y las siete señales.
- Qué es la revisión pendiente de un contador del equipo, y qué enseñaron los hallazgos de las rondas adversariales.

---

## 1. El problema de la prorrata

Un cliente vende cosas gravadas (con IGV) y cosas exoneradas (sin IGV). Compra una ferretería entera y no sabe cuánto del IGV de esas compras puede usar como crédito fiscal.

Las compras se clasifican en tres destinos (módulo [12](12-compras.md)):

- **DG**: destinadas solo a operaciones gravadas. Todo su IGV es crédito.
- **DGNG**: destinadas a operaciones gravadas **y** no gravadas. Solo una parte del IGV es crédito.
- **DNG**: destinadas solo a no gravadas. Nada es crédito.

Esa «parte» de las DGNG es la **prorrata**: el porcentaje de las ventas de los últimos 12 meses que fueron gravadas o exportaciones. Es como repartir el alquiler de una oficina compartida entre dos negocios según cuánto factura cada uno: no se reparte por mitades, se reparte por proporción.

El contador solía armar esto en Excel, mes por mes, copiando cada PDT 621 (la declaración mensual del IGV). La spec 026 lo hace dentro de ContApp (HU-35 y HU-36).

## 2. Obtener el PDT 621: el puerto y el trabajo

### El puerto

El worker no sabe cómo habla SOL. Pide al puerto `SolPortal` (el mismo del buzón, módulo [05](05-bullmq-y-la-cola.md)) las presentaciones de un periodo. `packages/sunat/src/puertos.ts:85-123` (recortado):

```ts
export interface Declaracion621 {
  periodo: string;            // AAAAMM
  numeroOrden: string;        // la vigente es la de mayor número (R-5)
  tipo: "original" | "rectificatoria";
  ventasGravadasBase: string; // montos como cadenas decimales, nunca number
  exportaciones: string;
  noGravadas: string;         // exoneradas + inafectas
  igvAdquisicionesDg: string;
  igvAdquisicionesDgng: string;
  prorrataUsada: string | null; // «NN.NN» o null si el PDT no la trae
  // … fechaPresentacion, ventasGravadasIgv
}

obtenerDeclaraciones621(credencial: CredencialSol, opciones: { periodo: string }): Promise<Declaracion621[]>;
```

Una lista vacía significa «sin declaración». El layout es **provisional**: el mapeo a las casillas reales del PDT lo hará el adaptador SOL real, cuando el equipo entregue la fuente. Mientras, `MockSolPortal` (`SOL_PORTAL=mock`) sirve los datos desde `fixtures/sol/pdt621/{ruc}.json` o los genera de forma determinista por RUC (`sol-portal.mock.ts:605-618`).

<!-- VERIFICAR: el layout del PDT 621 sigue siendo provisional; confirmar con el equipo si ya llegó el adaptador SOL real antes de publicar el curso. -->

### El trabajo

`apps/worker/src/trabajos/procesadores/obtener-declaraciones.ts:83-112` (recortado):

```ts
const leidos = ventanaProrrata(periodoHasta).reverse();
for (const periodo of leidos) {
  try {
    presentaciones = await d.solPortal.obtenerDeclaraciones621(cred, { periodo });
  } catch (e) {
    if (e instanceof ErrorDatos) { sinDeclaracion.push(periodo); continue; }
    throw e;
  }
  if (presentaciones.length === 0) { sinDeclaracion.push(periodo); continue; }
  declaraciones.push(...validarDeclaraciones621(presentaciones, periodo));
}
```

Tres cosas para notar:

- **Se lee fuera de la transacción.** Doce llamadas a SOL son lentas; no se mantiene una conexión de BD abierta mientras tanto (008 D6, módulo [05](05-bullmq-y-la-cola.md)).
- **Se escribe en una sola transacción**, con una función acotada (`prorrata_declaraciones_registrar`, migración 0066) que solo inserta presentaciones nuevas y el registro de la obtención. La función no lee ventas, compras ni meses manuales.
- **Un periodo defectuoso no tumba el resto.** Un `ErrorDatos` deja ese mes «sin declaración» y sigue con los demás.

El `resultado` del trabajo lleva solo conteos: `{periodosLeidos, sinDeclaracion, nuevas}`. Nunca RUC, montos ni claves (D-7).

Antes de tocar SOL, el procesador rechaza un periodo posterior al mes en curso en hora de Lima (`obtener-declaraciones.ts:72-74`). Lima no tiene horario de verano: UTC−5 todo el año.

## 3. La ventana de 12 meses y el origen de cada mes

### La ventana

Para el mes M, la ventana son los 12 meses que terminan en M, **incluido** M (R-1, Reglamento de la LIGV, art. 6 num. 6.2). `packages/domain/src/prorrata/ventana.ts:261-274` calcula el índice absoluto de meses (`año × 12 + mes − 1`) y retrocede 11. Para M = `202610`, la ventana va de `202511` a `202610`.

### Qué es cada mes

Cada mes de la ventana puede venir de cuatro lugares. Gana el primero que exista (R-5). `packages/domain/src/prorrata/meses.ts:191-221` (recortado):

```ts
if (f.declaraciones.length > 0) {
  const p = vigente(f.declaraciones);        // mayor número de orden
  return mes(periodo, "declarado", ...);
}
if (montosManual !== null) return mes(periodo, "manual", ...montosManual, []);
if (sire !== null) return desdeSire(periodo, sire);
return mes(periodo, "falta", cero, cero, cero, []);
```

| Origen | De dónde sale | Detalle |
|---|---|---|
| **Declarado** | PDT 621 vigente | La presentación de mayor número de orden, sea original o rectificatoria. |
| **Manual** | El contador | Solo en meses sin declaración; con motivo, autor y versión. |
| **SIRE** | Ventas de 013 | Gravadas y no gravadas, con los descuentos restados. Exportaciones = 0 con aviso (R-2b): desde la 060 la venta guarda su exportación, pero la prorrata aún no la toma. El IVAP no entra. |
| **Falta** | Nada | Sin ningún origen: el coeficiente no se calcula. |

Un mes declarado no admite manual (409 `mes_declarado`). Si una declaración llega después de que ya había un manual, gana la declarada y el manual queda en el historial con el aviso «Reemplazado por la declaración».

Si algún mes es SIRE o manual, el coeficiente sale **«Provisional»**: no todo viene de lo declarado.

Las ventas del SIRE se suman en SQL sin tope, y la suma puede no caber en `NUMERIC(14,2)`. Por eso `meses.ts` usa `Acumulado` (suma exacta) y marca el mes `fueraDeRango` en vez de lanzar un error.

---

## 4. El coeficiente

La fórmula (R-3):

```
numerador  = Σ(gravadas + exportaciones)     de los 12 meses
total      = numerador + Σ noGravadas
porcentaje = numerador / total × 100         a 2 decimales, mitad hacia arriba
```

`packages/domain/src/prorrata/coeficiente.ts:47-86` (recortado):

```ts
export function calcularProrrata(meses: readonly MesProrrata[]): ResultadoProrrata {
  asegurarVentana(meses);
  const faltantes = meses.filter((m) => m.origen === "falta").map((m) => m.periodo);
  if (faltantes.length > 0) return { estado: "faltan_meses", faltantes };
  // … suma exacta; si algún mes o el acumulado no cabe → no_determinable / montos_fuera_de_rango
  if (total.esCero()) return { estado: "no_determinable", motivo: "total_cero" };
  if (numerador.esNegativo() || total.esNegativo() || numerador.comparar(total) > 0)
    return { estado: "no_determinable", motivo: "acumulado_invalido" };
  return { estado: "calculado", porcentaje: porcentajeProrrata(numerador, total), numerador, total,
           provisional: meses.some((m) => m.origen === "sire" || m.origen === "manual"), avisos };
}
```

El resultado tiene **tres estados**, y la pantalla sabe qué decir en cada uno:

| Estado | Cuándo | Qué se muestra |
|---|---|---|
| `calculado` | Los 12 meses tienen origen y los acumulados son coherentes | El porcentaje, con «Provisional» si hace falta |
| `faltan_meses` | Algún mes sin origen | «Faltan meses para calcular el coeficiente…» y un enlace por mes |
| `no_determinable` | Total cero, acumulados inconsistentes o montos fuera de rango | El motivo en texto |

El orden de las preguntas importa: **faltar un mes tiene precedencia** sobre cualquier otro estado.

### El porcentaje es un tipo propio

`Porcentaje` (`porcentaje.ts:102-140`) es una clase opaca, como `Money` y `Factor`: constructor privado, instancia congelada, y `p + 1` o `p < q` lanzan. Se calcula en `porcentajeProrrata` (`porcentaje.ts:160-166`) con una división exacta de `Money` (`dinero/cociente.ts`), sin pasar por `number`. Así nadie hace por error `0.1 + 0.2` con un porcentaje.

### Ejemplo con cifras de las pruebas

De `coeficiente.spec.ts`: doce meses declarados donde las ventas gravadas del mes `i` son `(i+1) × 100,00`, el mes 5 tiene 300,00 de exportaciones y las no gravadas del mes `i` son `(12−i) × 50,00`.

| Concepto | Monto |
|---|---|
| Σ gravadas | 7.800,00 |
| Σ exportaciones | 300,00 |
| **Numerador** | **8.100,00** |
| Σ no gravadas | 3.900,00 |
| **Total** | **12.000,00** |
| Porcentaje | 8.100 / 12.000 × 100 = **67,50 %** |

Un caso de redondeo de la misma prueba: 87.345,00 gravadas y 12.655,00 no gravadas dan exactamente 87,345 → **87,35** (mitad hacia arriba). Con 87.344,00 y 12.656,00 da 87,344 → **87,34**.

## 5. El IGV estimado del mes

Con el coeficiente calculado, el IGV estimado de M (R-7, U-8) es:

```
resultado = IGV ventas − crédito DG − crédito DGNG
crédito DGNG = redondearSunat( IGV DGNG × porcentaje / 100 )
```

El IGV DNG se muestra como informativo y no resta. En un mes SIRE, el IGV de ventas ya resta los descuentos de IGV (`descuentoIgvVentas`); el IVAP no es IGV. `packages/domain/src/prorrata/igv-estimado.ts:200-211`:

```ts
const creditoDgng = redondearSunat(igvDgng.por(entrada.prorrata.comoFactor()));
const resultado = igvVentas.restar(igvDg).restar(creditoDgng);
const situacion = resultado.esCero() ? "cero" : resultado.esNegativo() ? "saldo_a_favor" : "a_pagar";
```

Se usa el porcentaje **ya redondeado** (`comoFactor()` convierte 87.34 en 0.8734), no el cociente exacto. Es lo que el contador vería en el PDT.

### Ejemplo de las pruebas unitarias

De `igv-estimado.spec.ts`, con prorrata 87,34 %:

| Componente | Monto |
|---|---|
| IGV de ventas | 1.800,00 |
| Crédito DG | 300,00 |
| IGV DGNG | 200,00 |
| Crédito DGNG = 200,00 × 87,34 % = 174,68 | 174,68 |
| IGV DNG (informativo) | 40,00 |
| **Resultado** = 1.800,00 − 300,00 − 174,68 | **1.325,32 (a pagar)** |

### Ejemplo de la E2E con el cliente de prueba

La prueba E2E (`tests/e2e/flujos/prorrata.e2e.ts`) usa el contribuyente `20700000002` y el periodo `202610`. Once meses vienen del PDT del fixture (2025-11 a 2026-09) y el mes M sale del SIRE.

| Dato | Valor |
|---|---|
| Ventas gravadas del PDT (11 meses) | 1.237.800,00 |
| No gravadas del PDT (11 meses) | 455.000,00 |
| Ventas gravadas de 2026-10 (SIRE) | 1.385,00 |
| No gravadas de 2026-10 (SIRE) | 150,00 |

El coeficiente: (1.237.800,00 + 1.385,00) / (1.237.800,00 + 1.385,00 + 455.000,00 + 150,00) = 1.239.185,00 / 1.694.335,00 = 73,137 % → **73,14 %**, «Provisional».

El IGV estimado de 2026-10, según los comentarios de esa misma prueba:

| Componente | Monto |
|---|---|
| IGV de ventas | 249,30 |
| Crédito fiscal de compras DG (1,61 + 0,10) | 1,71 |
| IGV de compras DGNG (zapatilla F001-5070) | 27,00 |
| Crédito DGNG = 27,00 × 73,14 % = 19,7478 → | 19,75 |
| IGV de compras DNG (bolsas, sin crédito) | 18,00 |
| **A pagar** = 249,30 − 1,71 − 19,75 | **227,84** |

La pantalla agrega siempre la nota fija «Estimado: no incluye saldo a favor anterior, percepciones ni retenciones». El IGV estimado **no** es el PDT.

Un segundo caso de la misma prueba: para `202609` falta `2025-10`, el contador lo ingresa a mano con 125.000,00 gravadas y 40.000,00 no gravadas, y el coeficiente pasa a 1.362.800,00 / 1.857.800,00 = **73,36 %**.

## 6. La alerta de diferencia

El PDT puede traer la prorrata que el contribuyente usó. Si difiere de la calculada, hay que avisar (RF-135, R-8). `diferencia.ts:239-244`:

```ts
export function compararProrrata(calculada: Porcentaje, usada: string): DiferenciaProrrata {
  const diferencia = centesimasDe(calculada) - centesimasDeUsada(usada);
  const absoluta = diferencia < 0n ? -diferencia : diferencia;
  return { diferencia: texto(diferencia), alerta: absoluta >= 1n };
}
```

Trabaja en **centésimas con `bigint`**: la diferencia mínima posible es 0,01 puntos, así que 0,009 es imposible por gramática y no hay problemas de coma flotante. Alerta si `|calculada − usada| ≥ 0,01`.

En la E2E, con 73,36 % calculada y 72,00 % usada, la pantalla muestra: «La prorrata calculada (73,36 %) no coincide con la usada (72,00 %, declarada en el PDT 621). Diferencia: 1,36 puntos.»

Si el PDT no trae la prorrata, el contador puede ingresarla («Guardar prorrata usada»). Si el PDT sí la trae, ingresarla da 409 `prorrata_declarada`.

## 7. Permisos y aislamiento de 026

- **Ver**: `prorrata.ver` y cliente visible. **Escribir** (obtener, manual, prorrata usada): `prorrata.gestionar`, que tienen Dueño, Administrador y Contador. Asistente y Lectura ven todo, sin botones.
- Cliente no visible o de otro estudio: 404 igual que inexistente. Archivado: 409 `cliente_archivado` al escribir; la lectura sigue permitida.
- Las cuatro tablas (`declaracion_mensual`, `prorrata_obtencion`, `prorrata_mes_manual`, `prorrata_usada_manual`) tienen RLS forzada (módulo [03](03-rls-y-withtenant.md)). Ningún rol de la aplicación tiene `INSERT`, `UPDATE` ni `DELETE`: escriben solo funciones `SECURITY DEFINER` y un trigger rechaza cualquier cambio posterior (`0065_prorrata_tablas.sql`).
- Los cambios dejan auditoría (módulo [14](14-auditoria-y-notificaciones.md)): `prorrata.declaraciones_obtenidas`, `prorrata.mes_manual_guardado`, `prorrata.mes_manual_eliminado` y `prorrata.usada_guardada`. Los montos y motivos quedan en las filas versionadas, no en la auditoría.

El control de concurrencia es el de 021: **compare-and-set por versión**. Si dos personas editan el mismo mes, la segunda recibe 409 `mes_cambiado`.

---

## 8. El problema de los gastos no deducibles

Un cliente compra zapatillas deportivas con RUC del negocio. Contablemente es consumo personal; tributariamente, no es gasto deducible. ContApp no decide por el contador, pero puede **marcar** la compra para que la revise antes de generar el registro.

Es como el asistente que, al archivar facturas, deja un post-it en las que huelen a gasto personal. El post-it no las rechaza: pide que alguien las mire.

La regla **R-GP** ya existía en 011 de forma mínima (una lista de palabras). La spec 027 la reemplaza con un **puntaje**: siete señales con pesos fijos, un umbral configurable y la lista de señales que explican por qué se marcó. Sin IA: es aritmética determinista.

Tres reglas no se negocian:

- **R-1: nunca excluye solo.** El resultado es un hallazgo con `requiereConfirmacion = true`. Aceptarlo exige confirmar una a una; en masa es `no_masiva` (módulo [16](16-reglas-aprendidas.md)).
- **R-2: determinismo.** Mismas entradas, mismo puntaje, mismo orden de señales, sin importar el orden de los ítems o las palabras.
- **R-5: las glosas son texto no confiable.** La explicación lleva solo la palabra del diccionario, la categoría, conteos y textos fijos. Nunca texto del XML.

## 9. Las palabras, las excepciones y el plural

El diccionario agrupa palabras en **6 categorías** (`packages/domain/src/gastos/categorias.ts`): calzado-ropa, juguetes, entretenimiento, alimentos-personales, cuidado-personal y utiles-escolares.

Cada palabra puede tener hasta 5 **frases de excepción** de 1 a 3 palabras. La semilla de la migración 0069 trae, por ejemplo (`0069_gnd_tablas.sql:228-233`):

```sql
('zapatilla', 'calzado-ropa', ARRAY['seguridad', 'punta de acero']),
('bota',      'calzado-ropa', ARRAY['seguridad', 'jebe', 'punta de acero']),
('polo',      'calzado-ropa', ARRAY['a tierra']),
```

«Zapatilla de seguridad» no cuenta (es EPP, equipo de protección). «Polo a tierra» tampoco (es una instalación eléctrica).

### Tres capas de diccionario

El diccionario **efectivo** de un estudio se arma así (R-6, `crearDiccionarioEfectivo`):

```
efectivo = globales activas − globales que el estudio desactivó + palabras propias activas
```

El **global** lo edita el super-admin (tabla de plataforma, con historial). La capa del estudio permite agregar, desactivar y reactivar, con tope de 2.000 palabras propias activas. Una propia con la misma palabra que una global la reemplaza. Palabras de un estudio nunca llegan a otro.

### El plural en ambos sentidos

«Aprender» propone «audifonos» (plural, tal como venía en la glosa). Pero la glosa del siguiente XML dice «AUDÍFONO». Si solo coincidiera el plural de un lado, habría un falso negativo silencioso. La decisión D-8 (usuario, 2026-11-23) fijó una regla simétrica. `packages/domain/src/texto/diccionario.ts:103-111`:

```ts
export function mismaPalabra(a: string, b: string): boolean {
  if (a === b) return true;
  const corta = a.length < b.length ? a : b;
  const larga = corta === a ? b : a;
  if (corta.length < MIN_LETRAS_PALABRA || !larga.startsWith(corta)) return false;
  const resto = larga.length - corta.length;
  if (resto === 1) return larga.charCodeAt(larga.length - 1) === S;
  return resto === 2 && larga.endsWith("es") && admitePluralEs(corta);
}
```

Dos formas son la misma palabra si la larga es la corta más «s», o más «es» cuando la corta termina en vocal o en l, r, n, d, j, s, x, y, ch. Sin raíces ni prefijos: «guantes» es «guante» + s, no «guant» + es. La misma regla existe en SQL (`gnd_misma_palabra`, migración 0071) para detectar duplicados al guardar.

La coincidencia también acepta punto final («zapatillas.») y abreviaturas con punto de 4 letras o más («zapat.»), todo sin tildes ni mayúsculas (`tokensDeGlosa`, módulo [08](08-dinero-y-dominio.md)).

## 10. Las siete señales

`packages/domain/src/gastos/puntaje.ts:47-58` fija los pesos. Solo el **umbral** se configura (3 por defecto, de 1 a 20 por estudio):

```ts
export const PESOS = Object.freeze({
  S1_ITEM: 3, S1_TOPE: 6, S2: 3, S3: 2, S4: 1, S5: 1, S6: 4, S7: -4,
  S6_EXCLUIDAS_12: 2, S7_ACEPTADAS_6: 3,
});
```

| Señal | Qué mide | Puntos |
|---|---|---|
| **S1** | Palabra clave en la glosa de un ítem | +3 por ítem coincidente, tope +6 |
| **S2** | Rubro CIIU del proveedor de consumo personal y distinto grupo que el cliente | +3 |
| **S3** | Categoría de la glosa no permitida para el giro del cliente | +2 una vez |
| **S4** | Emitida en fin de semana o feriado por un minorista o restaurante | +1 |
| **S5** | Proveedor nuevo para el cliente | +1 |
| **S6** | 2 o más compras excluidas del proveedor en los 12 periodos anteriores | +4 |
| **S7** | 3 o más compras aceptadas en los 6 periodos anteriores y ninguna excluida | −4 |

S6 y S7 nunca van juntas: si S6 aplica, S7 no se mira (`puntaje.ts:139-146`).

### Rubros CIIU y matriz de categorías

El **CIIU** es la clasificación de actividades económicas. Una **clase** son 4 dígitos; el **grupo** son los 3 primeros; la **sección** (A a U) se deduce de la división (2 primeros dígitos) con una tabla de rangos (`ciiu.ts`).

- **S2** usa una lista cerrada de clases de consumo personal (`RUBROS_CONSUMO_PERSONAL`, `ciiu.ts:18-20`). La lista es de 16 clases (comercio minorista de ciertos rubros, restaurantes, entretenimiento). La señal suma si el proveedor es de esa lista y su **grupo** difiere del grupo del cliente.
- **S3** usa la **matriz** giro → categorías permitidas. `packages/domain/src/gastos/matriz.ts:8-14`:

```ts
export const MATRIZ_BASE = Object.freeze({
  I: ["alimentos-personales"],                      // alojamiento y comida
  P: ["utiles-escolares", "juguetes"],              // enseñanza
  Q: ["cuidado-personal"],                          // salud
  R: ["entretenimiento", "juguetes", "alimentos-personales"],
  S: ["cuidado-personal"],                          // otros servicios
});
```

Las secciones ausentes, entre ellas **C (manufactura) y G (comercio)**, no permiten ninguna categoría en la base (D-6, decisión del usuario): una ferretería que compra ropa suma S3. Si el cliente vende calzado, el estudio le **agrega** `calzado-ropa` en «Categorías permitidas». El ajuste prevalece sobre la base y quitar gana sobre permitir (`matriz.ts:29-33`).

<!-- VERIFICAR: la matriz base, la lista de rubros de S2 y las palabras iniciales son una primera versión; un contador del equipo debe revisarlas (ver sección «Revisión pendiente»). -->

### Feriados

S4 necesita saber si una fecha es no laborable. `feriados.ts` lleva los feriados nacionales fijos más Jueves y Viernes Santo, **solo de 2025 a 2027**. El día de la semana se calcula con el algoritmo de Sakamoto, sin `Date` ni zona horaria (`feriados.ts:49-55` para `esDiaNoLaborable`). Un año sin lista cuenta solo sábados y domingos.

<!-- VERIFICAR: desde 2028 hay que añadir la lista de feriados; la spec 027 lo deja como nota para otra spec. -->

## 11. De las señales al hallazgo

Aquí está el corte clave. `packages/domain/src/reglas/r-gp.ts:12-18`:

```ts
export function evaluarGastoPersonal(fila: FilaInterna, ctx: ContextoInterno): Hallazgo | null {
  if (fila.xml === null) return null;
  const r = puntuarValidado(fila.xml.glosas, fila.xml.fechaEmision, clave, !ctx.conocidos.has(clave), ctx.gastos);
  // Sin palabra clave no hay hallazgo aunque las demás señales alcancen el umbral
  if (r.palabra === null || r.puntaje < ctx.gastos.umbral) return null;
  return crearHallazgo({ regla: "R-GP", destino: null, sugerencia: { tipo: "excluir", ... },
                         requiereConfirmacion: true, ... });
}
```

Dos condiciones, ambas necesarias: **hay palabra clave (S1)** y el **puntaje alcanza el umbral**. Sin XML tampoco hay evaluación (R-5): sin glosas no hay nada que puntuar.

Por qué S1 es obligatoria (D-7, decisión del usuario tras la E2E): la prueba mostró compras marcadas solo por el rubro del proveedor (S2 = +3 ya alcanza el umbral 3). Una ferretería que compra a una tienda de ropa «servicio de cemento» no es consumo personal. Las demás señales **ajustan** una compra que ya tiene palabra, pero no la abren.

### Ejemplo con cifras de las pruebas

De `puntaje.spec.ts`, CA-1: cliente ferretería (CIIU 4752), proveedor tienda de ropa (CIIU 4771), glosa «ZAPATILLA URBANA T42» emitida un miércoles, umbral 3, sin ajustes.

| Señal | Por qué | Puntos |
|---|---|---|
| S1 | «zapatilla», 1 de 1 ítems | +3 |
| S2 | 4771 es rubro de consumo personal y su grupo (477) difiere del del cliente (475) | +3 |
| S3 | `calzado-ropa` no está permitida para la sección G | +2 |
| **Puntaje** | 3 + 3 + 2 | **8** |

Variaciones de las mismas pruebas:

| Variación | Puntaje |
|---|---|
| Proveedor nuevo para el cliente (suma S5) | 9 |
| El estudio permite `calzado-ropa` al cliente (sin S3) | 6 |
| 3 compras aceptadas del proveedor en periodos revisados (resta S7) | 4 |
| Umbral subido a 9 | 8 < 9: ya no se marca |

La E2E de 027 usa el mismo escenario con los RUC de `fixtures/ruc/ciiu.json`: la ferretería `20700000002` (4752), el proveedor `20700000070` (4771) y la compra F001-5070, con la glosa «Par de zapatillas deportivas de prueba». La lupa muestra «Puntaje: 8» o «Puntaje: 9», según si el proveedor es nuevo.

## 12. El contexto único y la caché de CIIU

R-GP puro no hace IO. Todo lo que necesita (diccionario efectivo, umbral, matriz ajustada, CIIU, historial) llega en un **contexto**. Un solo lector arma ese contexto, `leerContextoGastos` en `packages/db/src/gastos/contexto.ts:121-190`, y lo usan por igual el worker y el backend (D-5). Así, al aceptar un hallazgo, el backend re-evalúa con el mismo contexto; si cambió, responde `sugerencia_obsoleta`, como en 011.

El historial de S6 y S7 sale de una consulta SQL con la **versión vigente** de cada compra (`contexto.ts:73-82`). Aceptadas cuentan solo en periodos `revisado` o `generado`; el periodo `abierto` no cuenta, y el periodo evaluado M tampoco.

El **CIIU** no se consulta en la lectura. Al procesar el XML de una compra, el worker consulta el RUC del proveedor y del cliente fuera de transacción y guarda el resultado en una caché por estudio de 30 días. `apps/worker/src/trabajos/procesadores/ciiu.ts:20-48`:

```ts
const datos = await d.consultaRuc.consultar(ruc);
entradas.push({ ruc, ciiu: typeof datos.ciiu === "string" && CIIU.test(datos.ciiu) ? datos.ciiu : null });
// … ErrorDatos guarda «sin dato»; ErrorTransitorio no guarda nada
```

La función **nunca lanza**: sin CIIU, algunas señales no suman, el puntaje baja, pero el XML se procesa. El backend nunca importa `@contapp/sunat`. `ConsultaRuc` ya existía desde 007b; 027 solo agregó el campo `ciiu` en vez de crear otro puerto.

## 13. Aprender, volver a evaluar y revisión pendiente

### «Aprender estas palabras»

Cuando el contador **excluye** una compra con XML, ContApp ofrece hasta 10 términos propuestos (R-7, `terminos.ts`): tokens de las glosas, sin números, unidades, palabras vacías ni palabras ya activas. Con la glosa «AUDIFONOS BLUETOOTH JBL X2 UND 2.00» propone «audifonos», «bluetooth» y «jbl», y no «x2», «und» ni «2.00». El contador elige cuáles y su categoría. Se guardan como propias con origen «Aprendida», con el usuario y la compra de origen. No ofrecerlo nunca bloquea la exclusión.

### «Volver a evaluar»

Un cambio de diccionario, umbral o categorías rige en la **siguiente** evaluación de cada compra (R-8). Los hallazgos ya guardados no cambian solos. Para forzarlo en todo un periodo `abierto`, el botón «Volver a evaluar» (en la pantalla de compras) encola `compras.reevaluar`. El worker procesa por lotes de 200 y agrega la evaluación `n + 1` **solo a las compras cuyos hallazgos cambian**. No crea versiones ni mueve punteros. En un periodo `revisado` o `generado` da 409 `periodo_no_abierto`.

### Permisos de 027

`reglas.ver` para ver; `reglas.gestionar` con alcance global (Dueño y Administrador) para el diccionario y el umbral; `reglas.gestionar` sobre el cliente (incluye al Contador asignado) para aprender y ajustar categorías; `sire.clasificar` para «Volver a evaluar»; el diccionario global, solo el super-admin.

### Revisión pendiente de un contador

El riesgo normativo de ambas specs es el mismo: los números fijos son una **primera versión** y los fijó el equipo técnico. Un contador del equipo debe revisar:

- De 026: la tabla de casos de CA-2 (ventana, qué cuenta como no gravado, redondeo).
- De 027: las palabras iniciales y sus excepciones (incluidas las de la migración 0072), la matriz base, los rubros de S2 y los feriados. Decidir si «esposas» entra al diccionario.

Matriz, rubros, feriados y excepciones son código o migración: cambiarlos exige un parche. El diccionario global, en cambio, se corrige sin despliegue desde la pantalla del super-admin.

## 14. Lo que enseñaron los hallazgos

Ambas specs son de riesgo A: tuvieron dos rondas adversariales cada una. Aquí van cuatro. Los IDs vienen de `tasks.md` y `cierre.md` de cada spec; `HALLAZGOS.md` no los recoge.

### H-026-2-1: un error determinista se reintentaba como transitorio (media)

Una presentación con número de orden 0 pasaba el puerto pero la función de BD la rechazaba con 22023. El ejecutor lo clasificaba como transitorio: reintentaba dos veces, descifraba la clave y leía SOL 36 veces, y terminaba con el motivo falso `sunat_no_responde`.

La corrección: `validarDeclaraciones621` aplica las reglas de la función **antes** de llamarla. El periodo defectuoso queda «sin declaración» y el resto se guarda. Y el 22023 que aun así llegue se traduce a `ErrorDatos`: sin reintentos.

**Lección:** clasificar bien un error (reintentable o no) vale más que reintentar mejor.

### H-027-1-1: «audifonos» no marcaba «AUDÍFONO» (media, decidió el usuario)

«Aprender» guardaba el plural tal cual, pero la coincidencia solo aceptaba el plural del lado de la glosa. Era un falso negativo silencioso: el contador aprendía una palabra y el sistema no la usaba. La decisión D-8 hizo el plural simétrico, con la regla de `mismaPalabra` y la migración 0071 para detectar duplicados.

**Lección:** si dos pantallas usan reglas de comparación distintas, una de ellas miente.

### H-027-2-3: «medias» marcaba «MEDIA PULGADA» (media, decidió el usuario)

Consecuencia directa de D-8: la palabra «medias» (calzado-ropa) coincidía con «media», así que «CODO PVC MEDIA PULGADA» se marcaba. Falso positivo frecuente en ferreterías. La corrección fue agregar frases de excepción sugeridas para las palabras cuya otra forma es otra palabra («medias», «lentes», «tirantes»), que «Aprender» guarda con el término (0072).

**Lección:** una regla general (el plural) siempre tiene excepciones léxicas. Hay que dejar un lugar para anotarlas.

### H-027-2-8: «Volver a evaluar» se absorbía en el trabajo en marcha (media, decidió el usuario)

El dedupe de 008 compartía el trabajo en cola y también el que ya se ejecutaba. Los lotes ya procesados quedaban con el diccionario viejo y el 202 no lo decía. El usuario decidió (2026-11-24): si el vivo ya se ejecuta, el pedido encola uno nuevo (migración 0072). Puede correr a la vez que el anterior; el resultado final refleja el diccionario del último clic y no hay evaluaciones duplicadas.

**Lección:** deduplicar es compartir trabajo **no iniciado**. Uno que ya empezó leyó el mundo de antes.

## Práctica

Todos los comandos son de solo lectura y no necesitan PostgreSQL ni Redis.

**A. Pruebas del dominio de la prorrata y de los gastos** (desde la raíz):

```bash
pnpm --filter @contapp/domain exec vitest run src/prorrata src/gastos
#  Test Files  23 passed (23)
#       Tests  595 passed (595)
```

**B. Los ejemplos de este módulo, uno por uno:**

```bash
pnpm --filter @contapp/domain exec vitest run src/gastos/puntaje.spec.ts src/prorrata/igv-estimado.spec.ts src/prorrata/coeficiente.spec.ts
#  Test Files  3 passed (3)
#       Tests  122 passed (122)
```

Cambia a propósito un `toBe(8)` de `puntaje.spec.ts` por `toBe(7)` y mira cómo falla; después vuelve al valor original.

**C. El diccionario global sembrado** (con la BD de desarrollo levantada; `psql` como `postgres`; **no se ejecutó al escribir este módulo**):

```sql
SELECT palabra, categoria, excepciones, activa
FROM gnd_palabra_global
WHERE palabra IN ('zapatilla', 'bota', 'polo')
ORDER BY palabra;
```

Deberías ver las tres palabras con las excepciones de la migración 0069.

**D. Las obtenciones de un cliente** (misma salvedad, solo lectura):

```sql
SELECT periodo_hasta, periodos_leidos, periodos_sin_declaracion, nuevas, obtenida_en
FROM prorrata_obtencion
ORDER BY obtenida_en DESC LIMIT 5;
```

Cada fila es una pulsación de «Obtener declaraciones». Repetir la obtención del mismo mes agrega una fila con `nuevas = 0`.

## Impacto en ContApp

- El contador deja de armar la prorrata en Excel. La pantalla muestra de dónde sale cada mes, y la etiqueta «Provisional» avisa cuándo no todo viene de un PDT.
- El crédito fiscal DGNG deja de depender de una celda copiada a mano: un redondeo distinto movería el porcentaje unas centésimas sin que nadie lo vea.
- Las compras de consumo personal llegan marcadas, con las señales que las explican, antes de generar el registro. Nada se excluye solo.
- Cada estudio ajusta su propio diccionario sin afectar a los demás, y el sistema aprende de lo que el contador excluye.
- Las dos cuentas quedan apoyadas en el dominio puro: se prueban sin base de datos y sin SOL.

## Errores comunes

- **«Calculé la prorrata con `number` y me dio 73,13.»** Hay que usar `Money` y `porcentajeProrrata`. El redondeo es mitad hacia arriba a 2 decimales, y el cociente es exacto.
- **«El coeficiente dice "Provisional" aunque obtuve declaraciones.»** Algún mes de la ventana es SIRE o manual. Es lo esperado hasta que llegue su PDT.
- **«No puedo ingresar a mano un mes que ya tiene PDT.»** Es la regla (409 `mes_declarado`): lo declarado no se sobrescribe.
- **«Agregué una palabra y mis compras ya guardadas no cambiaron.»** Rige en la siguiente evaluación (R-8). Para el periodo completo, usa «Volver a evaluar» en un periodo abierto.
- **«Una compra tiene puntaje alto y no se marca.»** Sin palabra clave (S1) no hay hallazgo, aunque el puntaje pase el umbral (D-7).
- **«Quiero ver feriados de 2028.»** La lista cubre solo 2025–2027; después, S4 cuenta solo fines de semana.

## Ejercicios

1. Un cliente tiene 12 meses declarados con 1.000,00 gravadas y 500,00 no gravadas cada uno. ¿Qué coeficiente sale? ¿Y el crédito de una compra DGNG con 90,00 de IGV?
2. ¿Por qué el coeficiente se calcula al leer y no se guarda en una tabla?
3. Un mes de la ventana tiene un manual y llega una rectificatoria del PDT para ese mes. ¿Qué origen muestra y qué pasa con el manual?
4. Misma compra del ejemplo CA-1 (puntaje 8, umbral 3), pero el proveedor tiene 3 compras aceptadas en M−6 a M−1 y ninguna excluida. ¿Cuál es el puntaje y se marca? ¿Y si además el proveedor no tiene CIIU en caché (el del cliente sí)?
5. ¿Por qué `crearDiccionarioEfectivo` no necesita saber de qué estudio es cada palabra, y dónde se garantiza que un estudio no ve las palabras de otro?

<details><summary>Solución</summary>

1. Numerador 12 × 1.000 = 12.000,00; total 12.000 + 6.000 = 18.000,00. El cociente es 66,666… → **66,67 %**. El crédito es 90,00 × 66,67 % = 60,003 → **60,00** (`redondearSunat` a 2 decimales, con el porcentaje ya redondeado).
2. Porque no hay estado que invalidar: si reclasificas una compra, cambia un mes manual o llega un PDT nuevo, la siguiente lectura ya lo refleja. Una tabla de cálculo podría quedar vieja sin que nadie lo note (plan de 026, «Decisiones técnicas»).
3. El mes pasa a **«Rectificatoria»** (declarado, la de mayor número de orden vigente) y muestra el aviso «Reemplazado por la declaración». El manual no se borra: queda en el historial (R-5).
4. Con S7 el puntaje baja en 4: 8 − 4 = **4**, y con umbral 3 sigue marcado. Sin CIIU del proveedor desaparece S2 (S3 sigue, porque depende del CIIU del cliente): S1 (+3) + S3 (+2) + S7 (−4) = 1, por debajo del umbral: **no se marca** (CA-2 de la spec).
5. Porque recibe ya filtradas las palabras globales activas y las propias del estudio. El aislamiento está antes: las tablas del estudio (`gnd_palabra_estudio`, `gnd_config`, `gnd_ciiu`…) tienen RLS forzada y `leerContextoGastos` corre dentro de `withTenant()` (módulo [03](03-rls-y-withtenant.md)). El global es de plataforma y los roles de la aplicación solo lo leen.

</details>

## Para profundizar

- Specs: [026 spec](../specs/026-prorrata-igv/spec.md), [026 plan](../specs/026-prorrata-igv/plan.md), [026 tareas](../specs/026-prorrata-igv/tasks.md) y [026 cierre](../specs/026-prorrata-igv/cierre.md).
- Specs: [027 spec](../specs/027-gastos-no-deducibles/spec.md), [027 plan](../specs/027-gastos-no-deducibles/plan.md) (tablas de matriz, rubros y palabras iniciales a revisar), [027 tareas](../specs/027-gastos-no-deducibles/tasks.md) y [027 cierre](../specs/027-gastos-no-deducibles/cierre.md).
- Código de 026: `packages/domain/src/prorrata/`, `packages/sunat/src/puertos.ts`, `packages/sunat/src/mock/sol-portal.mock.ts`, `apps/worker/src/trabajos/procesadores/obtener-declaraciones.ts`, `apps/backend/src/modules/prorrata/`, migraciones 0065 a 0068.
- Código de 027: `packages/domain/src/gastos/`, `packages/domain/src/reglas/r-gp.ts`, `packages/db/src/gastos/`, `apps/worker/src/trabajos/procesadores/ciiu.ts`, `apps/backend/src/modules/gastos/`, migraciones 0069 a 0072.
- E2E: `tests/e2e/flujos/prorrata.e2e.ts` y `tests/e2e/flujos/gastos.e2e.ts`.
- Pantallas: `apps/frontend/lib/prorrata.ts` y `apps/frontend/lib/gastos.ts` (los textos exactos).
- CIIU rev. 4 (clasificación de actividades económicas): <https://unstats.un.org/unsd/classifications/Econ/isic>
