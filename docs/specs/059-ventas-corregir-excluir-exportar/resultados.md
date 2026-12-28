# Resultados 059a · Excluir y exportar ventas

La evidencia la anota el orquestador con lo que devuelve cada agente.

## T1 · Pruebas de `shared`, dominio y backend (3163d2d2)
- Rojo/verde al escribirlas: `shared` 22/62, dominio 8/25, backend unitarias 9/6, int de ventas 36/154, `hu40` 5/828, worker 0/43 (el archivo de 3 líneas de CA-1 ya pasaba). Los rojos, solo por lo nuevo.
- Pruebas viejas que pasan a la regla nueva (012b D12, «solo con error»): `exclusion.int`, `exclusion-oficial.int`, `exclusion-por-id`, `exclusion.service`. Por el campo `excluidas`: `cruce.spec` del dominio y `cruce-sol.int`.
- Las cifras de CA-1 posteriores a la exclusión se comprobaron excluyendo por SQL en una copia temporal.

## T2 · Pruebas del frontend (15e557d4)
- 41 nuevas y 2 viejas en rojo, 319 verdes en ventas, archivos y exportar compras. Viejas cambiadas: el texto del 409 `no_excluible` en `page.archivo-t15` y `page.avisos-t1`.
- CA-6 de `cruce-sol.spec` exige que la tarjeta sola no relea: tras un «Agregar» rechazado, relee la página.

## T3 · `shared`, dominio y backend (2074c4fd)
- T1 en verde: `shared` 84/84, dominio 28/28, backend unitarias 15/15. Int de ventas, archivos, prorrata, exportar de compras y `hu40`: 2064/2064. Unitarias completas: `shared` 5402, dominio 4916, backend 1858. Lint y tipos limpios.
- Excel con 5.000 filas: 206 a 228 ms en tres corridas (límite, 2 s).
- Sin migración y sin cambios en `packages/db`, el worker ni las sumas.

## T5 · Ronda adversarial (16 pruebas, 2 en rojo)
- H-059-1 (baja): una excluida que SOL liste dos veces se contaba dos veces. H-059-2 (baja): un motivo hecho de U+FFFE o U+FFFF pasaba y salía vacío en el Excel. Ninguno mueve un monto. Se corrigen en T6; sin segunda ronda (ninguno medio ni alto).
- Aguantaron: las mismas cifras en resumen, previo, prorrata, IGV estimado, Excel y TXT, con notas, USD, 0.00, manuales y todas excluidas; la huella; la numeración; SOL; otra descarga; motivos; fórmulas; ids ajenos.
- Observación: excluir una factura y dejar su nota de crédito no avisa. La nota sigue restando de una venta que ya no se declara. Pregunta al usuario.

## T6 · Correcciones (b3a58d65)
- H-059-1: una excluida cuenta una vez por clave, sin depender del orden. `faltantes` y `anulados`, igual que en la 035.
- H-059-2: U+FFFE, U+FFFF y los sustitutos sueltos cuentan como invisibles, en la regla y en su espejo SQL.
- Verde: las 3 adversariales; int de ventas y compras, 1809; `shared` 5402; dominio 4916; `fragmentos.spec`. Los sustitutos sueltos se probaron solo a mano.

## T4 · Pantalla y Excel (cc967255)
- T2 en verde sin cambios; suite del frontend, 2625/2625; lint y tipos. En navegador con servidor real a 390, 1366 y 1440 px: sin desplazamiento horizontal, filas de 36 px, foco y teclado.
- Corregido de paso: el texto de error de un motivo con medio emoji (lo había cambiado T6) y el foco tras quitar, excluir y restaurar.
- Visto: un motivo de 200 caracteres ensanchaba «Comprobante». Va en T6d.

## T6b y T6c · Aviso de notas: pruebas y servidor (14e93a98, 0cd3a30f)
- 49 pruebas nuevas. Verde: int de ventas, archivos y `hu40`, 1759; worker 44; backend unitarias 1858; `shared` 5403; dominio.
- `ronda2b.adv` R2b-1 fija la lista de exportaciones del dominio: se añadió `notasDeVentas`, prevista en el plan.
- Coste con 5.000 ventas y 500 notas: 1.5 ms en el previo y 2.1 ms en la numeración.

## T7 · E2E y criterios

E2E nuevo `tests/e2e/flujos/ventas-excluir.e2e.ts` (4 pruebas, con backend y worker reales). Ningún E2E viejo necesitó cambios de texto.

| Criterio | Estado | Evidencia |
|---|---|---|
| CA-1 | Cumplido | E2E «CA-1: excluir F001-11 sin error…» (1700.00/306.00/2306.00 → 1500.00/270.00/2070.00, impacto −36.00, TXT de 3 líneas, prorrata 85,00 % → 83,33 %, restaurar lo revierte); `excluir-ca1.int`; worker «059 CA-1» |
| CA-2 | Cumplido | E2E CA-1 (serie «1 excluida: F001-11», SOL «Emitidas y excluidas por ti: 1») y «boleta 291 excluida»; `cruce-sol.int` «059 CA-2»; ADV-059-3 y 059-8 |
| CA-3 | Cumplido | `exclusion.int` «excluir %s: 400 y no se escribe nada» (vacío, invisible, 201) y «CA-3: una agregada a mano… 409»; ADV-059-5 |
| CA-4 | Cumplido | E2E «CA-4» (filtro puesto, 20 columnas, `=1+1` como texto sin fórmulas, USD 118.00 «Sin comprobar»); `exportar.int` «059 CA-4»; el `.xlsx` descargado, leído además con openpyxl |
| CA-5 | Cumplido | `exclusion.int` «CA-5: …» (403, 404, `generado` y `enviado` 409, dos a la vez); ADV-059-7; E2E CA-1 (con el periodo generado, botones deshabilitados y 409) |
| CA-14 | Cumplido | E2E «CA-14» (aviso en el diálogo y en el previo, 1300.00/234.00/1834.00, excluir y restaurar la nota); `previo.int` «059 CA-14»; `correlatividad.int`; worker «059 CA-14» |
| Boleta 291 | Cumplido | E2E «boleta 291 excluida»; `exclusion.int` «boleta 291 sin error»; `cruce-sol.int` «CA-1» |

Suites (una vez):
- Lint, tipos y build: limpios.
- Unitarias: `shared` 5403, dominio 4945 (3 todo) y rendimiento 3, backend 1858, worker 1005, frontend 2635, `sunat` 1521, `sunat-sol` 570, `queue` 1105, `crypto` 291, `storage` 427, `sire-archivo` 467, `correo` 118, límites 347. `sunat-sol` se repitió fuera de turbo, que no le pasa `PLAYWRIGHT_BROWSERS_PATH`.
- Integración: worker 1058, cierre 3, `queue` 123; aislamiento 5393 con 3 fallos en la base compartida (abajo).
- E2E: 144 pasan y 2 fallan (`correo.e2e.ts:226` y `cuenta-segura.e2e.ts:138`, conocidos); volumen 3.
- Cobertura: backend 14483 pruebas, 98.97 % de sentencias y 97.18 % de ramas; en los archivos tocados, mínimo 97.29 % de sentencias y 94.44 % de ramas. Dominio `archivos/preparar.ts` y `tipos.ts`, 100 %. `db` 93.9 % y `compras/fragmentos.ts`, 100 %. `notas-venta` y `cruce-ventas` no están en los módulos medidos.
- Fallos: `credencial-r1a.adv.spec.ts:150` (conocido). `compras-existentes-022.spec.ts:322` y `planes.spec.ts:1022` fallaron en la base usada por las demás suites y pasan en una base recién migrada.

Navegador (390 y 1366 px; capturas fuera del repositorio): sin desplazamiento horizontal de la página y filas de 36 px.

Defecto abierto (baja, no mueve montos): en «Ventas excluidas» del previo, un motivo de 200 caracteres sin espacios no corta de línea; se sale de la tarjeta y el panel gana desplazamiento horizontal (`apps/frontend/components/archivos/previo-archivo.tsx`, `<span>{M.excluidaMotivo(x.motivo)}</span>`).

Sin verificar: CA-13 y CA-6 a CA-12 (059b).


## T9 · Revisión final (sobre f2e078bd, con `main` y el PR 38 ya mezclados)
**Aprobada.** CA-1 a CA-5, CA-14 y la boleta 291, contrastados con el código. Sin archivos nuevos en `packages/db/migrations`.
- **Mismo conjunto:** resumen, previo, archivo, prorrata, IGV estimado y Excel filtran por la exclusión vigente; ninguna suma nueva. El Excel escribe lo guardado con `Money`, de una sola lectura dentro de `withTenant()`, con `clientes.ver` y caso en `hu40`.
- **R-13:** una sola función empareja para el previo, el worker y el diálogo; no toca sumas, `generable` ni la huella; el diálogo usa la numeración ya cargada.
- **H-059-1 y H-059-2:** corregidos en la función del dominio y en la regla del motivo (y su espejo SQL). De acuerdo en no hacer otra ronda ADV: R-13 llegó después de T5, pero solo avisa y sus bordes tienen prueba.
- **Repetido tras la mezcla:** int de ventas y archivos, 926; aislamiento del backend y Excel de compras, 890; worker de generar, 81; frontend de ventas, archivos y `lib`, 405. Todas pasan. Regenerar guía y curso no da diferencias.

Defectos (ninguno mueve un monto ni impide fusionar):
| # | Dónde | Severidad | Qué | Corrige |
|---|---|---|---|---|
| R-1 | `docs/guia/12-un-mes-de-punta-a-punta.md:173` | media (texto anterior a la 059) | Dice que se restaura la excluida «cuando llegue corregida». Otra descarga no cambia la fila (013 D16): al restaurarla vuelven los montos viejos | devops |
| R-2 | `docs/guia/07-ventas.md:139` | baja | «En la moneda del comprobante» afirma que una USD va en dólares; la línea siguiente dice que no se sabe | devops |
| R-3 | `docs/guia/07-ventas.md:241` | baja | No recoge las frases nuevas para notas a mano («la quitas», «las quitas», «van excluidas o las quitas») | devops |
| R-4 | `apps/backend/src/modules/ventas/errores.ts:56`, `packages/db/src/ventas/exclusion.ts:1` y `:4`, `packages/db/src/index.ts:289` | baja | Comentarios con la regla vieja («con error») | backend |

Para el cierre: desplegar el worker y luego backend y frontend juntos. Una pestaña vieja ve «Ocurrió un error. Inténtalo de nuevo.» si el previo trae `NOTA_DE_EXCLUIDA`: reintentar no basta, hay que recargar la página.

Sin verificar: PostgreSQL 17 y el CI; los E2E después de la mezcla; SOL y SIRE reales; táctil y lector de pantalla reales.

## T10 · Cierre de la 059a (devops, sobre `ee29b091`)
- **Textos (R-1 a R-4), commit `ee29b091`:**
  - R-1 (guía 12, respuesta 4): ya no dice que la excluida se restaura «cuando llegue corregida». Dice que otra descarga no cambia la fila (013 D16), que hoy ContApp no corrige montos y que al restaurar se declaran los de la primera descarga. No menciona la 059b.
  - R-2 (guía 07:139): corregida. La misma frase «en la moneda del comprobante» aparecía en el filtro por monto (07:121) y en la tabla de la grilla (07:343): también corregidas.
  - R-3 (guía 07:241): frases de notas a mano, según `apps/frontend/lib/ventas.ts`: una a mano «la quitas»; varias, todas a mano, «las quitas»; de los dos tipos, «van excluidas o las quitas».
  - R-4: comentarios en `apps/backend/src/modules/ventas/errores.ts:56`, `packages/db/src/ventas/exclusion.ts:1` y `:4`, `packages/db/src/index.ts:289`. Con la misma regla vieja, también `apps/backend/src/modules/ventas/ventas.controller.ts:247` y `packages/db/src/ventas/tipos.ts:125`. Solo comentarios.
  - Curso (`git grep`): no repite R-1 ni R-2. `docs/guia/web/contenido.js` regenerado (cambia); `docs/curso/web/contenido.js` regenerado sin cambios.
- **Mezcla con main:** `origin/main` (37d49174, PR 38) ya es ancestro de la rama. No había nada que mezclar.
- **Verificación** (Node 24.24; PostgreSQL 16 y Redis ya activos, no hubo que arrancarlos):
  - `pnpm lint` 14/14 tareas en verde; `pnpm typecheck` 24/24; `pnpm build` 13/13. Sin fallos.
  - Unitarias `shared`: 98 ficheros, 5403 pruebas en verde.
  - Unitarias dominio: 214 ficheros, 4936 en verde y 3 `todo`. T7 registró 4945; desde `a04c2494` (main) las pruebas de tiempo están en `*.rendimiento.spec.ts`. `test:rendimiento`: 6 ficheros, 18 en verde.
  - Integración de H-059-1 y H-059-2 (`cruce-excluidas-059.adv.int.spec.ts`, `excluir-exportar-059.adv.int.spec.ts`): 13 en verde.
  - E2E con `E2E_CORREO=consola` y `--trace off`, en `ventas-excluir`, `ventas`, `cruce-sol`, `archivo`, `prorrata`, `grilla-058` y `grilla-compras`: 43 pasan, 0 fallan, 53 s. Por ficheros: 4, 5, 1, 5, 2, 12 y 14. No quedó ningún `trace.zip`.
- **Hallazgos:** H-059-1 y H-059-2 comprobados en código y en prueba. H-059-1: `unoPorClave` en `packages/domain/src/cruce-ventas/cruce.ts`. H-059-2: `conAlgoVisible` en `packages/shared/src/compras/esquemas.ts` y `CARACTER_VISIBLE` en `packages/db/src/compras/fragmentos.ts`, con U+FFFE y U+FFFF. Los números de línea de `HALLAZGOS.md` son los de T5. `HALLAZGOS.md` no cambia: ya dice «corregido».
- **Defecto abierto de T7** (motivo largo en «Ventas excluidas» del previo): cerrado antes de T9 por `f2e078bd`, con `wrap-anywhere` en `apps/frontend/components/archivos/previo-archivo.tsx`. La sección T7 sigue diciendo «abierto» porque es el registro de entonces.
- **Cierre:** `cierre.md` nuevo (≈600 palabras). `ESTADO.md`: fila 059 nueva y nota [059] quitada. `tasks.md`: T10 `[x]`.
- **No hecho aquí:** el CI (lo abre el orquestador con el PR); capturas de la guía; PostgreSQL 17; SOL y SIRE reales; táctil y lector de pantalla reales; la suite completa de E2E y de integración tras la mezcla (solo los siete flujos y las dos pruebas de H-059); CA-6 a CA-13 (059b).

# Resultados 059b · Corregir ventas y «Poner en 0.00»

## C11 · E2E, criterios y capturas

E2E con backend, worker y base reales (PostgreSQL 16, adaptadores en `mock`). Nueva: `tests/e2e/flujos/corregir-059b.e2e.ts` (8 pruebas, E-21) y CA-13 en `volumen.e2e.ts`. No se tocó código de producción. «E2E» = `corregir-059b`; «int» = backend, en `modules/ventas`.

| Criterio | Estado | Evidencia |
|---|---|---|
| CA-6 | cumple | E2E «CA-6 y CA-8»: F001-12 → 550.00 + 99.00 = 649.00; resumen 1750.00 / 315.00 / 2365.00; 1 modificada; impacto 9.00; prorrata 85,00 % → 85,37 %; línea del TXT y Excel. int `corregir` y `correccion-efectos` «059 CA-6» |
| CA-7 | cumple | E2E «CA-7 y CA-12»: 99.01 y 57.75 cuadran el 2026-10-15; 99.02 se guarda con «IGV no cuadra» y «Generar» queda apagado; 57.75 no cuadra el 2027-01-05. int `corregir` «059 CA-7» |
| CA-8 | cumple | E2E «CA-6 y CA-8»: desde «Excluir» → «Poner en 0.00» (sin excluir); la línea sigue en el TXT con todos sus importes en 0.00; volver → 1,180.00 y 3 versiones. int `cero-original` y `correccion-efectos` «059 CA-8» |
| CA-9 | cumple | E2E «guía 07»: tras corregir, «0 nuevos, 0 difieren» y las 11 filas `venta` idénticas (leídas por SQL antes y después). int `cero-original` «059 CA-9»; int del worker (`descargar-propuesta`, `corregir-ventas-059b.adv`) |
| CA-10 | cumple | E2E «CA-10, excluida, dólares»: dos a la vez → 200 y 409 `version_obsoleta`; dos personas en pantalla (el diálogo relee y deja repetir); excluida 409 `venta_excluida`; USD 409 `venta_en_dolares`. int `corregir` «059 CA-10» |
| CA-11 | cumple | E2E ««Aceptar propuesta»… CA-11»: enviado (409 y menú apagado) → reabrir, corregir y generar la versión 4; la enviada conserva su SHA-256 y sus 590.00; la nueva lleva 649.00. int del worker `generar-archivo` y `periodo-enviado-059b.adv` |
| CA-12 | cumple | E2E «CA-7 y CA-12»: boleta sin cliente 590.00 → 708.00 pide documento, tipo y nombre del cliente; el previo la bloquea. int `corregir` «059 CA-12» |
| CA-13 | cumple | `volumen.e2e.ts` «CA-13 (059b)» y `correccion.rendimiento.int` (tiempos abajo) |
| Boleta 291 | cumple | E2E «boleta 291 anulada»: en 0.00 la serie sigue completa, va en el TXT en 0.00 y SOL no la da por faltante. int `cero-original` (291 a mano) |
| Redondeo USD | cumple | E2E «CA-10»: 0.56 + 0.11 = 0.67 en USD no se corrige (menú y 409); 0.00 y volver dejan los mismos montos. int `corregir` y `cero-original` |

**Además, en el navegador** (E2E):
- Aviso de notas vigentes al poner en 0.00: venta del SIRE con nota del SIRE, venta del SIRE con nota a mano y venta a mano con nota a mano; sin nota, o con la nota en 0.00, no avisa; no bloquea.
- Factura y boleta en negativo avisan y dejan guardar; la nota de crédito en positivo, también.
- «Aceptar propuesta en SUNAT» no se ofrece con una venta corregida y generada; vuelve tras «Volver al original» y generar.
- USD: «Poner en 0.00» e «Historial», sin «Corregir montos». Lectura: solo «Historial» y 403 al escribir.
- 390 y 1366 px solo con teclado: menú, corregir, historial, 0.00 y volver; el foco vuelve a «Más», los diálogos caben, la página no se desplaza en horizontal y la fila mide 36 px.

**Guía 07, «Pruébalo», pasos 18 a 26:** recorridos tal cual sobre una descarga limpia (paso 1), no después de los pasos 2 a 17. Todos coinciden con la pantalla: no se cambió su texto.

**Capturas** (datos del catálogo sintético, revisadas una por una): `ventas.png` y `ventas-excluida.png` rehechas; nuevas `ventas-corregir.png`, `ventas-cero.png` y `ventas-historial.png`, enlazadas en la guía 07; `contenido.js` regenerado.

**Visto, anterior a la 059b:** el bloqueo de CA-12 nombra los campos internos («El campo docContraparte es obligatorio»; texto de la 043, igual en el previo).

**CA-13 en el navegador** (C11, 5.000 ventas corregidas sembradas por SQL, PostgreSQL 16 local, una corrida): primeras filas y resumen 611 ms; «todas» las filas 218 ms; Excel 330 ms; vista de una corrección por HTTP, mediana de 9, 13 ms (topes 2.000, 2.000, 2.000 y 100).

**C4 y C6 · rendimiento** (medido por quien hizo cada tarea; ms, mediana de 15, PostgreSQL 16 local; no se repitió aquí)

| Medida | ms |
|---|---|
| Migrar la 0115 con 200.000 ventas y 332.000 filas de auditoría | 60; `venta` no cambia |
| Listado de 5.000 sin versiones, antes → después | 37 → 34 (sin analizar, 88 → 98) |
| Listado de 5.000, todas corregidas | 58 a 70 |
| Página de 50, primera, antes → después / corregidas | 3,3 → 3,9 / 3 a 4 |
| Página de 50, última, antes → después / corregidas | 13 → 18 (1,41×) / 24 a 48; tras borrar 200.000 versiones, 13,5 → 21 (1,55×) |
| Venta por id, antes → después / corregida | 0,9 → 2,2 / 1,2 |
| Prorrata, 12 meses × 5.000, antes → después | 52 → 104; tras borrar, 51 → 121; sin analizar, 209 → 294; todas corregidas, 241 a 267 |
| Guardar una versión / historial de 21 | 2,1 / 1,3 |
| Vista previa con 5.000 corregidas | unos 15 por llamada (límite 100) |

La prorrata pasa su tope de 150 ms sin analizar (ya lo pasaba antes) y con todas corregidas: aceptado por el orquestador.

**Suite completa** (una vez, base nueva, `--trace off`; Node 24, PostgreSQL 16)

| Suite | Resultado |
|---|---|
| build · lint · typecheck (sin caché) | 13 · 14 · 24 tareas en verde |
| domain · shared · sunat · sire-archivo | 5134 (3 todo) · 5509 · 1521 · 467 |
| db · crypto · storage · correo · queue · sunat-sol · limites | 2783 · 291 · 427 · 118 · 1105 · 570 · 347 |
| backend · worker · frontend (unitarias) | 1889 · 1005 · 2775 |
| rendimiento del dominio | 18 |
| aislamiento | 5546 verdes, 1 roja conocida (`credencial-r1a.adv:150`, PG 16), 2 expected fail |
| int: backend · worker · cierre · queue | 6220 (1 expected fail) · 1099 · 3 · 123 |
| E2E | 160 verdes y 3 rojas: `correo:226` y `cuenta-segura:138`, conocidas, y `ventas-excluir` CA-4 (abajo) |
| volumen | 4 |

**Prueba vieja cambiada:** `ventas-excluir` CA-4 (059a) esperaba las 20 columnas del Excel; la 059b añade «Versión» entre «Origen» y «Motivo de exclusión». Con ese cambio, sus 4 pruebas pasan (repetido solo ese archivo). La prueba nueva de volumen falló dos veces por sus propias aserciones (separador de miles y grilla virtualizada); corregidas, se repitió solo `@volumen`.

**Sin verificar:** PostgreSQL 17 y el CI (aquí no hay PG 17), cobertura, táctil y lector de pantalla reales, XML y SIRE reales, y que SUNAT acepte montos corregidos (primer envío real).

## C13 · Revisión final (sobre `08c6206a`)
**El código cumple la spec: sin defectos de producto que bloqueen.** Falta una corrección de pruebas antes de fusionar (R-1), así que C13 queda sin marcar.

- **CA-6 a CA-13, boleta 291 y USD:** contrastados con el código y con sus pruebas. Repetido aquí: int de ventas y previo del backend, 864; `hu40`, 861; worker (059b, generar, descargar, aceptar), 196; aislamiento (versiones, exclusión, purga, auditoría), 264 y 1 roja (R-1); `db`, 1035; dominio y `shared` afectados, 1634; frontend de ventas, archivos y auditoría, 515. Los E2E no se repitieron.
- **Lecturas de montos de `venta`:** todas las consultas SQL sobre `venta` están en la tabla del plan. Vigentes: `DESDE_VENTA_VIGENTE` y prorrata, dentro de `porIndice`. Originales: `SQL_ORIGINAL`, `leerExistentes`, la versión 1 y «volver al original».
- **Guía:** los textos citados coinciden con los del código. Capturas: solo datos de prueba.

| # | Dónde | Gravedad | Qué | Corrige |
|---|---|---|---|---|
| R-1 | `tests/aislamiento/ventas-indice-059b.spec.ts:168` | **bloquea la fusión** (no es del producto) | El control P-1 falla al azar: 10 de 27 corridas en PG 16. El recorrido y el índice cuestan casi lo mismo (unas 100 páginas frente a 100.5), y basta con que varíe el índice. P-2, la protección real, pasó siempre. Hay que dejar menos páginas vivas (`/ 5` → `/ 3` en `inflar`) y repetir 20 veces | tester |
| R-2 | `apps/frontend/components/compras/estado-xml.pendiente.spec.tsx:73` | media (CI; de la 034) | Tumbó el CI de `08c6206a`; aquí, 5 de 5 en verde. Parece que mira `aborted` sin `waitFor` | tester |
| R-3 | `plan-059b.md`, «Vuelta atrás» | media (operación) | «Mientras ninguna venta esté corregida» no basta: con versiones ya devueltas al original, la app anterior no puede quitar esa venta manual (FK) y su Auditoría no abre la página que traiga `venta.corregida`. La condición es `venta_version` vacía, contada como superusuario: con RLS forzada, otro rol sin estudio ve 0 | devops (C14) |
| R-4 | `apps/frontend/lib/archivos.ts:43` | baja | Punto 2 | frontend |
| R-5 | `apps/frontend/lib/auditoria.ts:112` | baja | Punto 3 | frontend |
| R-6 | `packages/domain/src/prevalidacion/oficial.ts:116` y `:119`, `explicaciones.ts:18` | baja (043) | Punto 6 | backend |
| R-7 | `docs/guia/07-ventas.md:81` | baja | Punto 4: no dice que la diferencia vuelve a salir en cada descarga | devops |

**Puntos consultados**
1. **U-8 (027): no se contradicen.** La regla cuenta periodos «revisados», que incluyen `generado`; `enviado` llegó después (032) y sigue a `generado`. Sin el cambio, enviar restaba historial al proveedor. Efecto: S7 (−4) puede volver a aplicar y habrá menos marcas. Conviene una línea en la 027.
2. **Previo de `enviado`:** es verdad que para generar hay que reabrir, y antes decía «listo para generarse». Pero «no se puede generar **todavía**» sugiere algo pendiente y no dice que ya se envió. Mejor: «El periodo ya se envió a SUNAT. Reábrelo solo si necesitas generar otra versión.» Basta con mirar `previo.estado.estado`.
3. **Auditoría:** la frase es cierta en los tres casos y el «Historial» los distingue, así que cumple R-9 y R-12. Pero `datos.accion` ya se guarda y no se muestra: añadir al detalle «Corrección», «Puesta en 0.00» o «Vuelta al original».
4. **«1 distinta» permanente:** es lo que pide R-10 y ya pasaba sin correcciones, porque la fila `venta` no cambia (013 D16). No mueve montos, y «Aceptar propuesta» queda cerrado por el lado seguro. Se acepta; se explica en la guía.
5. **Documentos anteriores:** 013 D4 sigue vigente (`venta` es inmutable). 012b P-6 sí cambió: anotar «cambiada por 059 P-2» allí, y «por 059 P-1» en P-8 y D12. H-043-8 se mantiene y ya está en la guía 10; no hay que tocar la 043.
6. **`docContraparte`:** gravedad baja; el bloqueo es correcto, solo falla el nombre del campo. No corregirlo aquí: el texto sale también en compras y lo fijan pruebas de la 012 y la 043. Tarea aparte.
7. **Seguridad: conforme.** RLS forzada con `WITH CHECK`; el trigger exige mismo cliente y periodo; backend sin UPDATE y worker solo SELECT; escribir y la vista, `sire.clasificar`; historial, `clientes.ver`; auditoría con `{periodo, accion}`; errores solo con código. Montos en `Money` y `NUMERIC(14,2)`; el navegador compara y suma como decimal exacto.
8. **Repositorio público: conforme.** Todo RUC del diff fuera de los fixtures está en los dos `contenido.js`, regenerados; los de dígito válido ya estaban en `main`, con las mismas apariciones. Algunos parecen de entidades reales: anterior a esta spec, revisarlo aparte.
9. **Despliegue: el orden es seguro.** Con la 0115 y la app anterior no cambia nada. Un worker anterior no genera con correcciones (`resumen_cambiado`). Un backend anterior muestra los originales, pero su huella no pasa en el worker nuevo. Una pestaña abierta desde antes no puede leer la Auditoría con `venta.corregida` hasta recargar. Vuelta atrás: R-3.

**Sin verificar:** CI en verde sobre este commit; PG 17 aquí; E2E y tiempos (los de C4, C6 y C11); convivencia de versiones ejecutada (se dedujo del código); SIRE real.

**R-1 corregido** (PG 16, `/ 3` en `inflar`): coste estimado de recorrer `venta_version` 58.7–60.7 frente a 100.4 por el índice (con `/ 5`: 96.7–99.7 frente a 100.5–104.5, y 2 de 6 rojas). `ventas-indice-059b` 20 de 20 en verde (9 pruebas); con `porIndice` anulado en el `dist` (restaurado) fallan las 8 de P-2.
Suite de aislamiento sobre base nueva: 5546 verdes, 2 `expected fail` y 1 roja conocida (`credencial-r1a.adv.spec.ts:150`). Sobre la base local ya usada salen 3 rojas más (`buzon-atencion-tablas`, `planes`, `roles-r1b.adv`) por filas que dejaron corridas anteriores. PG 17, sin probar aquí.

**Cobertura del backend (CI del PR 41).** `correccion.service.ts`, antes: sentencias 93.02, ramas 76.47 (26/34), funciones 100, líneas 97.18. Era el único archivo bajo el umbral.
Después (`correccion.service.spec.ts`, 20 pruebas; suites de ventas, PG 16): 100 en las cuatro (ramas 34/34). Sin razón social, la vista solo se prueba simulando la lectura: el CHECK de `cliente` lo impide en la BD.

**E2E de teclado (CI del PR 41).** Fallo de la prueba, no del producto: Radix mueve el foco del menú en diferido y el bucle pulsaba otra flecha antes de ver el cambio, pasándose de la opción. Ahora espera el cambio de foco.
Sin CPU ralentizada, antes: 5 rojas de 40 (igual con 4 que con 8 workers); después: 0 de 40 con 4 y con 8. Los menús y grillas propios de 058/058b mueven el foco al momento y no cambian. Sin probar en el CI.
