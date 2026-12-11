# Plan 045 · SOL base + SolAuth real

## Archivos
| Acción | Ruta | Para qué |
|---|---|---|
| crear | `packages/sunat-sol/package.json` | Paquete nuevo; única dependencia de `playwright` (versión exacta = `tests/e2e`). Depende de `@contapp/sunat` (puertos y errores) |
| crear | `packages/sunat-sol/src/selectores.ts` | URLs, patrones, selectores y textos de botones: lo único que cambia si SUNAT cambia el portal |
| crear | `packages/sunat-sol/src/navegador.ts` | `PoolNavegador`: un `Browser` perezoso por proceso, contextos con tope, reciclado y cierre |
| crear | `packages/sunat-sol/src/guardas.ts` | `route` del contexto: lista blanca de hosts, bloqueo de recursos, de lecturas y del formulario de datos |
| crear | `packages/sunat-sol/src/pantallas.ts` | Detector de pantalla actual y catálogo de intermedias con su botón permitido |
| crear | `packages/sunat-sol/src/sesion.ts` | `abrirSesionSol(cred, opciones)` → login, intermedias, menú; `cerrar()` con «Salir» y cierre de contexto |
| crear | `packages/sunat-sol/src/errores.ts` | `ErrorPortalSol` con `detalle` literal; mapeo a las clases de `@contapp/sunat` |
| crear | `packages/sunat-sol/src/sol-auth.playwright.ts` | `PlaywrightSolAuth implements SolAuth` |
| crear | `packages/sunat-sol/src/no-disponible.ts` | `SolPortal` y `SolEmitidos` que lanzan `ErrorPortalSol("no_disponible")` |
| crear | `packages/sunat-sol/test/sol-falso/` | Servidor SOL falso (Node `http`) con las formas del spike: OAuth, login, error, 3 intermedias, captcha, MFA obligatorio, pantalla desconocida, contadores de peticiones |
| crear | `packages/sunat-sol/src/sol.contrato.spec.ts` | Prueba de contrato manual (`SOL_CONTRATO=1`) |
| modificar | `apps/worker/src/adaptadores/adaptadores.module.ts` | `SOL_PORTAL=mock\|playwright`; `solAuth`, `solPortal` y `solEmitidos` según el modo |
| modificar | `apps/worker/src/trabajos/iniciar.ts` | `WORKER_COLAS`: filtra las colas de `config_sistema` que consume el proceso; `SolEmitidos` (hoy `MockSolEmitidos` fijo) según `SOL_PORTAL`; cierra el pool al apagar |
| modificar | `apps/worker/package.json` | Depende de `@contapp/sunat-sol` |
| modificar | `.github/workflows/*.yml` | Instala Chromium (misma versión y caché que E2E) para las pruebas de `sunat-sol` (P-5) |
| modificar | `.env.example`, `docs/03-arquitectura.md` §3 y §6.1 | `SOL_PORTAL=playwright`, `WORKER_COLAS`, `sunat-sol` en el mapa de dependencias |

## Contratos
```ts
// packages/sunat-sol
export type DetallePortalSol =
  | "captcha" | "mfa_obligatorio" | "pantalla_desconocida" | "no_disponible" | "selector";
export class ErrorPortalSol extends ErrorPortal { constructor(readonly detalle: DetallePortalSol) }
export type DetalleTransitorioSol = "timeout" | "red" | "retorno_oauth" | "navegador";
export class ErrorTransitorioSol extends ErrorTransitorio { constructor(readonly detalle: DetalleTransitorioSol) }

export interface OpcionesSol { msPorPaso: number; msTotal: number; urlInicio?: string /* solo pruebas: 127.0.0.1 */ }
export interface SesionSol { pantallasVistas: readonly NombrePantalla[]; page: Page; cerrar(): Promise<void> }
export function abrirSesionSol(pool: PoolNavegador, cred: CredencialSol, op: OpcionesSol): Promise<SesionSol>;

export class PoolNavegador {
  constructor(op: { maxContextos: number; reciclarCada: number; lanzar?: () => Promise<Browser> });
  conContexto<T>(fn: (ctx: BrowserContext) => Promise<T>): Promise<T>; // cierra siempre
  cerrar(): Promise<void>;
}
export class PlaywrightSolAuth implements SolAuth { constructor(pool: PoolNavegador, op?: Partial<OpcionesSol>) }
```
- `NombrePantalla`: `login`, `error_login`, `metodo_autenticacion`, `datos_contacto`, `aviso_no_leidos`, `retorno_oauth`, `menu`, `captcha`, `mfa_codigo`, `desconocida`.
- `urlInicio` distinta de `https://e-menu.sunat.gob.pe/…` solo se acepta con `127.0.0.1` (como `SOL_SPIKE_PRUEBA_URL`); la lista blanca de hosts de la guarda la incluye solo en ese caso.
- Worker: `WORKER_COLAS` = nombres separados por coma de `config_sistema`; ausente = todas.
- **Añadido en T11** (prueba de contrato contra SOL real): `OpcionesPool.conVentana?` (P-7; el worker lo toma de `SOL_NAVEGADOR=con_ventana|sin_ventana`, por omisión con ventana); `OpcionesSol.diagnostico?: (ev: EventoDiagnosticoSol) => void` (solo formas; `diagnostico.ts`, `inventario.ts`; el worker no lo usa); `SesionSol.salida: "confirmada" | "sin_confirmar" | "sin_boton" | null`; «datos de contacto» se resuelve por pasos dentro del iframe (tope `DATOS_CONTACTO.maxPasos` = 4) y solo cuenta si el iframe se ve.

## Decisiones
- **Detector de pantallas por máquina de estados**: tras cada navegación se identifica la pantalla por URL + un selector propio de cada una; si no coincide ninguna dentro de `msPorPaso` → `pantalla_desconocida`. Así un cambio de SUNAT falla cerrado.
- **Botones por rol y texto exacto** (`getByRole('button', { name })`) con el nombre en `selectores.ts`; nunca `click` por posición. **Cambiado en T11**: por **texto visible** exacto (`button, [role=button]` visibles), con `aria-label` ausente o igual al texto (H11); el nombre accesible no sirve porque los iconos de Bootstrap (`::before`) lo cambian en SOL real.
- **Bloqueo de lecturas también en 045**: ningún paso de login los necesita, y deja la guarda probada para 046.
- **Formulario de datos de contacto**: se aborta cualquier POST a `campanhaDatos`/`registroInscripcion` aunque un botón lo dispare por error.
- **Login sin reintento interno**: el adaptador nunca repite el POST; los reintentos son solo los de 008 y solo para `ErrorTransitorio`.
- **Secretos**: la clave solo pasa por `locator.fill`; el adaptador rechaza arrancar si `DEBUG` contiene `pw:`; `tracing`, `screenshot` y `video` apagados; los errores de Playwright se reemplazan por errores con `detalle` literal (su `message` puede incluir el selector y el valor).
- **`WORKER_COLAS`** en vez de un proceso nuevo (P-4 (a)): mismo código, dos despliegues.

## Riesgos
- SUNAT cambia textos o pantallas → `pantalla_desconocida`/`selector` + alerta RNF-044; la prueba de contrato diaria (046) lo detecta antes.
- Doble factor obligatorio → el robot no puede entrar; se avisa al responsable (P-4).
- Chromium en CI alarga el job de paquetes → caché como en E2E; solo `sunat-sol` lo usa.
- Selectores de «Método de Autenticación» y «Ver más tarde» vistos solo en capturas del usuario → se confirman en la prueba de contrato (T11).
