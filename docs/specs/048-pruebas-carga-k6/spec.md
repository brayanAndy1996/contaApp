# Spec 048 · Pruebas de carga con k6 para elegir servidor

Estado: hecha (2026-12-15; aprobada por el usuario el 2026-12-15 con P-1 = a y P-2 = 50 VUs). Plan, tareas y evidencia en `plan.md` y `tasks.md`.
Nivel de riesgo: **D** — por §2.1: (1) no toca dinero ni el resultado de ningún cálculo; (2) no cambia permisos ni RLS: las pruebas entran por la API como un usuario más; (3) no hay fallo silencioso en producción: es herramienta, no código de producción; (4) no agrega concurrencia nueva al sistema, solo la ejerce. La siembra escribe en la BD del servidor probado, por eso CA-8 exige que se niegue a correr contra producción.
Cubre: RNF-030, RNF-031, RNF-032, RNF-034, RNF-035 (los mide, no los cambia) · sin RF ni HU propios.

## Objetivo
Pedido del usuario (2026-12-14): un script k6 reutilizable que se corra contra cada servidor candidato (VPS) donde se despliegue ContApp, con el mismo perfil de carga y los mismos umbrales, para comparar resultados y elegir el tamaño de servidor. Decisiones del usuario: script reutilizable (sin desplegar aquí) y los cuatro flujos de abajo.

## Alcance
Carpeta nueva `tests/carga/` (JS nativo de k6, sin dependencias npm en el script):
- **Configuración por variables**: `BASE_URL` (API), `APP_ORIGIN` (cabecera `Origin` de las escrituras, D6 de 004), `PERFIL`, `ESCENARIOS` (lista), `ETIQUETA_SERVIDOR` (p. ej. `hetzner-cx32`), credenciales de los usuarios sembrados por archivo (no en el repo).
- **Escenarios** (uno por flujo, activables por separado):
  - `navegacion`: `GET /auth/sesion`, `/acceso/yo`, lista de clientes, notificaciones y resúmenes. Sin login por VU: el límite `login_ip` (RNF-009) es de 20 por IP cada 10 min, así que un paso previo (`pnpm sesiones`) entra una vez por usuario sembrado y k6 reparte esas sesiones entre los VUs (ver D-1 del plan).
  - `grilla`: abrir un periodo de 5.000 compras y otro de 5.000 ventas, editar una celda, abrir la lupa de un comprobante con XML guardado.
  - `generar`: previo y generación del TXT/ZIP de un periodo de 5.000 filas.
  - `cola`: encolar descargas de la propuesta (adaptadores `mock`) para un lote de RUCs y medir el tiempo hasta que todos los trabajos terminan (sondeo del estado por la API), es decir, worker + Redis.
- **Perfiles**: `humo` (1–2 VUs, 1 min, para validar el entorno), `carga` (escalado del uso esperado: VUs por defecto derivadas de RNF-030 con la tasa de usuarios conectados que fije el plan), `estres` (rampa hasta que los umbrales fallen, para hallar el techo del servidor), `pico` (subida brusca y bajada).
- **Umbrales k6** (fallan la corrida si no se cumplen): p95 < 300 ms en lecturas/escrituras que no tocan SUNAT (RNF-034); carga de la grilla de 5.000 < 2 s (RNF-031, solo la parte de API); lupa con XML < 500 ms (RNF-032); generación < 5 s (RNF-035); errores HTTP < 1 %; ningún 429 fuera del login.
- **Siembra de carga** (`tests/carga/siembra/`, Node, reutilizando `tests/e2e/soporte/siembra*.ts` donde sirva): N estudios, usuarios por estudio, clientes con periodos de 5.000 compras/ventas y XML guardados; escribe el archivo de credenciales que lee k6. Idempotente y con prefijo propio para poder borrarla.
- **Resultados comparables**: cada corrida deja `resultados/<ETIQUETA_SERVIDOR>-<fecha>.json` (`handleSummary`) y un resumen Markdown con p50/p95/p99, RPS, errores y umbrales por escenario. Un script `comparar` junta varias corridas en una tabla.
- **Guía** `tests/carga/README.md`: instalar k6, preparar el servidor (apps en `mock`), sembrar, correr cada perfil, qué mirar en el servidor durante la prueba (CPU, RAM, conexiones de Postgres) y cómo leer la tabla para decidir.

## Fuera de alcance
- Desplegar las apps o escribir Dockerfiles (spec futura de despliegue, nota de 019 y 046).
- Medir el frontend Next.js (render en el navegador); solo la API. Opcional en el plan: un GET a la página de entrada para ver el SSR.
- Llamar a SUNAT real o a SOL: el servidor probado debe tener todos los adaptadores en `mock`.
- Cambiar código de producción o cualquier límite (incluido el de login) para que la prueba pase.
- Correr k6 en CI (se corre a mano).

## Criterios de aceptación
- [x] CA-1: Con la pila local (`pnpm servicios:up`, backend y worker en `mock`) y la siembra hecha, `k6 run` con `PERFIL=humo` y los cuatro escenarios termina sin errores HTTP y deja el JSON y el resumen en `tests/carga/resultados/`.
- [x] CA-2: Cada escenario se puede correr solo (`ESCENARIOS=grilla`) y cada perfil cambia la carga sin tocar el código del escenario.
- [x] CA-3: Los umbrales de la sección Alcance están declarados en `thresholds` con métricas etiquetadas por escenario; una corrida que los viola sale con código distinto de 0.
- [x] CA-4: k6 no inicia sesión: reutiliza las sesiones de `pnpm sesiones` (un login por usuario sembrado, reutilizando las vivas); con `PERFIL=carga` no aparece ningún 429.
- [x] CA-5: `cola` reporta como métrica propia el tiempo desde el encolado hasta que el último trabajo del lote termina, y falla si algún trabajo termina en error.
- [x] CA-6: Las escrituras llevan `Origin = APP_ORIGIN`; sin esa variable el script falla al iniciar con un mensaje claro.
- [x] CA-7: La siembra crea el volumen pedido (por defecto: 2 estudios, 5 usuarios c/u, 1 cliente con 5.000 compras y 5.000 ventas por estudio), es idempotente y tiene un comando para borrarla.
- [x] CA-8: La siembra se niega a correr si `NODE_ENV=production` o si no se pasa `--confirmo-entorno-de-prueba`; ni el script k6 ni los resultados guardan contraseñas, cookies ni secretos TOTP (grep sobre `resultados/`). `resultados/` y el archivo de credenciales están en `.gitignore`.
- [x] CA-9: `comparar` junta ≥ 2 JSON de corridas en una tabla Markdown (servidor × escenario × p95/RPS/errores/umbral).
- [x] CA-10: El README permite a otra persona repetir la prueba en un VPS nuevo siguiendo solo sus pasos; el plan registra la corrida `humo` local como evidencia.
- [x] Casos reales aplicables: ninguno.

## Dependencias
- Specs: 004 (auth, límite `login_ip`, `Origin`), 029 (TOTP), 013/014 (grillas), 012b (generar), 016 (lupa), 008/009 (cola y mocks), 022 (volúmenes de referencia).
- Externas: k6 instalado donde se corra (no es dependencia del monorepo).

## Decisiones del usuario (2026-12-15)
Aprobadas con la opción recomendada. Con P-1 = a resultó que ningún escenario necesita TOTP: el rol `contador` no lo exige (`factorExigido` de `packages/shared`) y tiene `credenciales.editar`, `sire.descargar` y `sire.aprobar_generar`.

## Preguntas abiertas (resueltas)
- **P-1 · Segundo factor de los usuarios sembrados.** Los roles que exigen TOTP (029) no pasan el login sin código. (a) **Recomendada:** sembrar usuarios con un rol que no lo exige para `navegacion`/`grilla`/`generar`, y uno con TOTP solo donde la acción lo pida, calculando el código en k6 (`k6/crypto`, HMAC-SHA1) con el secreto sembrado; (b) calcular TOTP para todos; (c) desactivar el factor en la siembra (no recomendado: mide un camino que producción no usa).
- **P-2 · Perfil `carga`.** ¿Cuántos usuarios conectados a la vez esperas en el primer servidor? Recomendada: 50 VUs (≈ 10 estudios × 5 personas) como punto de partida; `estres` busca el techo de todos modos.
