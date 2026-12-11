# @contapp/sunat-sol

Navegador controlado (Playwright) para entrar a SOL: login, pantallas intermedias y salida segura (spec 045). Es el único paquete que depende de Playwright y solo lo importa `apps/worker`.

## Pruebas

| Comando | Qué corre | ¿Toca SOL real? |
|---|---|---|
| `pnpm --filter @contapp/sunat-sol test` | `*.spec.ts` (unitarias y contra el SOL falso local, con Chromium real) | No |
| `pnpm --filter @contapp/sunat-sol test:int` | `*.int.spec.ts` | No |
| `pnpm --filter @contapp/sunat-sol test:contrato` | `src/sol.contrato.spec.ts`, solo con `SOL_CONTRATO=1` | **Sí** |

La prueba de contrato nunca corre en `test`, `test:int` ni en CI. Sin `SOL_CONTRATO=1` se omite y termina en verde sin hacer nada.

## Prueba de contrato contra SOL real (la corre el usuario)

Hace **un solo** login con tu RUC, usuario y clave SOL, cruza las pantallas intermedias que aparezcan (método de autenticación, datos de contacto, avisos), llega al menú y hace «Salir». No abre el buzón ni lee mensajes. Imprime solo líneas `[contrato-sol]` con los nombres de las pantallas vistas, los tiempos por fase y, si falla, la clase del error y su `detalle`; nunca valores, URLs ni textos de página.

### En Windows (PowerShell), desde la raíz del repo

```powershell
# 1. Dependencias y build de los paquetes de los que depende (una vez, o tras actualizar el repo)
pnpm install
pnpm --filter "@contapp/sunat-sol..." build

# 2. Navegador: o el Chromium de Playwright...
pnpm --filter @contapp/sunat-sol exec playwright install chromium
#    ...o el Edge que ya trae Windows (no descarga nada): usa SOL_CONTRATO_CANAL="msedge" en el paso 3.

# 3. Datos de acceso: crea a mano packages/sunat-sol/.env.contrato (git lo ignora; no lo compartas)
#    SOL_CONTRATO=1
#    SOL_CONTRATO_RUC=<RUC>
#    SOL_CONTRATO_USUARIO=<usuario SOL>
#    SOL_CONTRATO_CLAVE=<clave SOL>
#    SOL_CONTRATO_CANAL=msedge        # opcional: msedge | chrome | chromium
#    SOL_CONTRATO_VISIBLE=0           # opcional: sin ventana (headless), solo para comparar; SOL real lo corta (P-7).
#                                     # Por omisión abre el navegador CON ventana, como el worker (SOL_NAVEGADOR).
#    (Alternativa: las mismas variables con $env: en la sesión; tienen prioridad sobre el archivo.)

# 4. Correr (una sola vez)
pnpm --filter @contapp/sunat-sol test:contrato

# 5. Al terminar, borra el archivo con la clave
Remove-Item packages\sunat-sol\.env.contrato
```

En macOS/Linux es lo mismo con `export` en lugar de `$env:`. El canal (`SOL_CONTRATO_CANAL`) se pasa por variable de entorno, no como argumento de la línea de comandos. Esta prueba solo lee `packages/sunat-sol/.env.contrato` (ignorado por git), nunca el `.env` general.

### Qué hacer con el resultado

Copia a `docs/specs/045-sol-base/resultados.md` **solo** las líneas que empiezan con `[contrato-sol]` y la última línea del resumen de vitest (`Tests 1 passed` o `1 failed`). Ejemplo de la forma esperada:

```
[contrato-sol] canal=msedge visible=true msPorPaso=15000 msTotal=60000
[contrato-sol] pantallas vistas (4): login > menu > datos_contacto > menu
[contrato-sol] login hasta menú: 7417 ms
[contrato-sol] salir y cerrar contexto: 1211 ms salida=confirmada
[contrato-sol] resultado: OK (login, intermedias, menú y salida)
```

Si falla, la prueba imprime además líneas `[contrato-sol] diag …` (diagnóstico seguro: fase, tipo de evento, host de SUNAT o «externo», ruta enmascarada, nombres de parámetros sin valores, códigos y, si una intermedia no se pudo resolver, un inventario de botones con su texto solo si es un rótulo conocido; si no, `otro(len=N)`). Una línea que contuviera tu RUC, usuario o clave se reemplaza por «línea omitida». Pégalas también.

Antes de pegar, revisa que no haya tu RUC, usuario, clave, URLs ni textos de pantallas (la prueba no los imprime, pero confírmalo). Con esa salida se confirman o ajustan los selectores de `src/selectores.ts` (T11).

### Si falla: NO reintentar

- `clase=ErrorCredencial`: SOL rechazó la clave. **No lo repitas**: varios intentos seguidos pueden bloquear la clave SOL. Verifica la clave entrando a mano al portal.
- `detalle=captcha`: SOL mostró un desafío. **No reintentes** en seguida; el robot no lo resuelve y repetir lo agrava. Espera, o entra a mano para despejarlo.
- `detalle=mfa_obligatorio`: SOL exige código de doble factor y no hay «continuar sin código». No es reintentable.
- `detalle=pantalla_desconocida` o `selector`: SOL mostró algo nuevo o cambió. Copia la línea `pantallas vistas` y avisa; no hay que volver a correrla hasta ajustar `selectores.ts`.
- `ErrorTransitorioSol` (`timeout`, `red`, `retorno_oauth`, `navegador`): problema de red o del portal; si se repite, avisa antes de volver a intentar.

## En el worker (P-7)

Con `SOL_PORTAL=playwright`, el pool abre Chromium **con ventana** por omisión (`SOL_NAVEGADOR=con_ventana`; `sin_ventana` = headless), porque SOL real corta la conexión al modo headless. En un servidor sin pantalla hace falta una pantalla virtual (Xvfb, con `DISPLAY` definido) en el proceso que consume la cola `sol`; sin ella el navegador no arranca y cada verificación termina en `ErrorTransitorioSol` `navegador`. No se cambia el user agent. Las pruebas contra el SOL falso corren sin ventana.

El diagnóstico (`OpcionesSol.diagnostico`) es solo para la prueba de contrato: el worker no lo activa.
