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

# 3. Variables SOLO en esta sesión de PowerShell (no las guardes en ningún archivo, ni .env)
$env:SOL_CONTRATO = "1"
$env:SOL_CONTRATO_RUC = "<tu RUC>"
$env:SOL_CONTRATO_USUARIO = "<tu usuario SOL>"
$env:SOL_CONTRATO_CLAVE = Read-Host "Clave SOL" -MaskInput    # PowerShell 7+; en 5.1 escríbela directamente
$env:SOL_CONTRATO_CANAL = "msedge"                            # opcional: msedge | chrome | chromium

# 4. Correr (una sola vez)
pnpm --filter @contapp/sunat-sol test:contrato

# 5. Limpiar la sesión
Remove-Item Env:SOL_CONTRATO, Env:SOL_CONTRATO_RUC, Env:SOL_CONTRATO_USUARIO, Env:SOL_CONTRATO_CLAVE, Env:SOL_CONTRATO_CANAL -ErrorAction SilentlyContinue
```

En macOS/Linux es lo mismo con `export` en lugar de `$env:`. El canal (`SOL_CONTRATO_CANAL`) se pasa por variable de entorno, no como argumento de la línea de comandos. Esta prueba no lee ningún `.env`.

### Qué hacer con el resultado

Copia a `docs/specs/045-sol-base/resultados.md` **solo** las líneas que empiezan con `[contrato-sol]` y la última línea del resumen de vitest (`Tests 1 passed` o `1 failed`). Ejemplo de la forma esperada:

```
[contrato-sol] canal=msedge msPorPaso=15000 msTotal=60000
[contrato-sol] pantallas vistas (3): login > aviso_no_leidos > menu
[contrato-sol] login hasta menú: 8123 ms
[contrato-sol] salir y cerrar contexto: 420 ms
[contrato-sol] resultado: OK (login, intermedias, menú y salida)
```

Antes de pegar, revisa que no haya tu RUC, usuario, clave, URLs ni textos de pantallas (la prueba no los imprime, pero confírmalo). Con esa salida se confirman o ajustan los selectores de `src/selectores.ts` (T11).

### Si falla: NO reintentar

- `clase=ErrorCredencial`: SOL rechazó la clave. **No lo repitas**: varios intentos seguidos pueden bloquear la clave SOL. Verifica la clave entrando a mano al portal.
- `detalle=captcha`: SOL mostró un desafío. **No reintentes** en seguida; el robot no lo resuelve y repetir lo agrava. Espera, o entra a mano para despejarlo.
- `detalle=mfa_obligatorio`: SOL exige código de doble factor y no hay «continuar sin código». No es reintentable.
- `detalle=pantalla_desconocida` o `selector`: SOL mostró algo nuevo o cambió. Copia la línea `pantallas vistas` y avisa; no hay que volver a correrla hasta ajustar `selectores.ts`.
- `ErrorTransitorioSol` (`timeout`, `red`, `retorno_oauth`, `navegador`): problema de red o del portal; si se repite, avisa antes de volver a intentar.
