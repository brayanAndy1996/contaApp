# Plan 046 · Buzón SOL real

Supone P-1 = (b) y el resto con la recomendación. Si P-1 = (a), se quitan `obtenerMensaje` real, CA-8 y las partes marcadas «(P-1)».

## Archivos
| Acción | Ruta | Para qué |
|---|---|---|
| modificar | `packages/sunat/src/puertos.ts` | `SolPortal.cerrarSesion?(credencial)` (opcional; el mock no lo implementa) |
| modificar | `packages/sunat-sol/src/selectores.ts` | Opción del buzón en el menú, `iframe#iframeApplication`, control «Siguiente», rutas permitidas del visor, topes del JSON |
| modificar | `packages/sunat-sol/src/guardas.ts` | Lista blanca del visor; permiso de una sola lectura por `codMensaje` (P-1) |
| crear | `packages/sunat-sol/src/buzon/visor.ts` | Entrar al buzón desde el menú, esperar la respuesta de `listNotiMenPag`, pasar de página |
| crear | `packages/sunat-sol/src/buzon/json.ts` | Validar y mapear el JSON a `MetadatosMensajeSol` (topes, patrón de `codMensaje`, fecha Lima → ISO) |
| crear | `packages/sunat-sol/src/buzon/cursor.ts` | Cursor opaco `{tipoMsj, page, ultimo}` firmado por forma, con solapamiento |
| crear | `packages/sunat-sol/src/sol-portal.playwright.ts` | `PlaywrightSolPortal`: sesión por trabajo, `listarMensajes`, `obtenerMensaje` (P-1), `cerrarSesion` |
| modificar | `packages/sunat-sol/src/{errores,pantallas,sesion}.ts` | Detalles `formato`, `no_leido`, `perfil_insuficiente`; intermedia tardía (O-5); O-6 |
| modificar | `packages/sunat-sol/src/sol.contrato.spec.ts` | Listado, puerta y lectura de un leído; cabecera (O-7) |
| modificar | `packages/sunat-sol/test/sol-falso/*` | Menú con opción de buzón, visor, JSON paginado, detalle automático, contadores, marca de leído, escenarios |
| crear | `packages/domain/src/buzon/numero-documento.ts` | `extraerNumeroDocumento(asunto): string \| null` |
| modificar | `packages/domain/src/buzon/programacion.ts` | Ventana `{inicioMin, duracionMin}` como parámetro (hoy 120/180 fijos) |
| crear | `packages/db/migrations/0100_buzon_sol_real.sql` | `buzon_programacion.ventana_inicio_min` (0, CHECK 0–1439), `ventana_duracion_min` (360, CHECK 60–720); `buzon_mensaje.numero_documento` (≤ 40, índice por tenant y cliente); relleno desde el asunto. 0101–0102 reservadas a las rondas |
| modificar | `packages/db/src/buzon/{programacion,escritura,bandeja}.ts` | Leer la ventana; escribir y filtrar el número |
| modificar | `apps/worker/src/adaptadores/adaptadores.module.ts` | `PlaywrightSolPortal` con `playwright`; puerta `SOL_PUERTA_BUZON` (P-5); `DISPLAY` (O-2) |
| modificar | `apps/worker/src/trabajos/procesadores/{revisar-buzon,abrir-mensaje,programar-buzon}.ts` | `cerrarSesion` en `finally`; número de documento; ventana |
| modificar | `apps/backend/src/modules/buzon/{bandeja.controller,bandeja.service,mapeo}.ts` | Parámetro `numero` y campo `numeroDocumento` |
| modificar | `apps/frontend/components/buzon/*` | Columna y filtro de número; texto de `no_leido` («Ábrelo primero en SOL») |
| modificar | `docs/03-arquitectura.md` §3, `packages/sunat-sol/README.md`, `.env.example` | Buzón real, puerta, ventana |

## Contratos
```ts
// packages/sunat
interface SolPortal { /* 023 */ cerrarSesion?(credencial: CredencialSol): Promise<void> }
// packages/sunat-sol
type DetallePortalSol = /* 045 */ | "formato" | "no_leido" | "perfil_insuficiente";
class PlaywrightSolPortal implements SolPortal {
  constructor(pool: PoolNavegador, op?: Partial<OpcionesSol & { msTotalCaptura: number; maxPaginasPortal: number }>);
}
// packages/domain
function extraerNumeroDocumento(asunto: string): string | null;
function primeraFranja(ahora: Date, clienteId: string, ventana: { inicioMin: number; duracionMin: number }): Date;
```
- `GET /bandeja?numero=…` (exacto tras normalizar, 400 si no cumple el patrón) y `numeroDocumento` en cada fila; mismo permiso y alcance que 024.
- `SOL_PUERTA_BUZON=AAAA-MM-DD` solo cuenta con `NODE_ENV=production` y `SOL_PORTAL=playwright`. Sin ella (o con un valor inválido) el `SolPortal` es el `SolPortalNoDisponible` de 045 y se registra un `warn` que nombra la variable; `SolAuth` real no se ve afectado y el arranque sigue.

## Decisiones
- **Fuente = respuesta JSON del visor**, no el DOM ni pedidos propios: se mira lo que el visor ya pide (`page.waitForResponse` en el iframe). El cuerpo se rechaza si pasa 2 MB.
- **Paginar con el control del visor**, que se suma a los botones permitidos de 045 P-1 (texto exacto, filtro de H11). Cada página pasa por la misma guarda.
- **Lista blanca dentro del visor** en vez de lista negra: un pedido nuevo de SUNAT falla cerrado; si rompe el visor, da `pantalla_desconocida` y alerta, nunca una lectura.
- **Cursor con solapamiento**: reanudar en `page − 1` y descartar los ya vistos; repetir es inocuo (idempotencia), saltar no. Tope `maxPaginasPortal` = 20 por llamada.
- **Orden**: si las fechas del JSON no vienen descendentes, `formato` (023 asume el orden para cortar en los conocidos).
- **Leído en SUNAT**: el adaptador exige el indicador del JSON; sin él, `formato` (no se inventa `false`). El contador de `listarCarpetas` solo se usa en el contrato.
- **Sesión por trabajo**: `WeakMap` por el objeto `CredencialSol` del trabajo (el worker descifra una vez, 023); el procesador llama `cerrarSesion` en `finally`; tope de inactividad 60 s por si el worker muere. Presupuesto `msTotalCaptura` = 180 s.
- **(P-1) Una sola lectura**: tras ver el mensaje leído en el JSON de la misma sesión, la guarda deja pasar **un** detalle con ese `codigoMensaje` y el `gendoc`/`bajarArchivo` que lo siguen hasta cerrarse; nada más. El HTML se pasa a texto en el worker (023 D-3).
- **Ventana**: el desfase pasa a `FNV mod duracionMin`, así que cambian las horas de los clientes actuales (aceptado: no hay producción con `playwright`).
- **Número de documento**: patrón conservador (dígitos y guiones, 6–30 caracteres, tras «N°», «Nro.» o «número»); ante varias coincidencias, la primera.
- **O-5**: antes de pedir el buzón, la sesión vuelve a pasar el detector de intermedias (tope de 045).

## Ajustes tras SOL real (T13; prevalecen sobre lo de arriba)
- Opción del buzón en la **cabecera** (`a#aOpcionBuzon`); bandejas `a#aListNoti` (`tipoMsj` 2) y `a#aListMen` (1) por id y `name` exactos; «siguiente» = `button.nextCorreo` sin texto, por clases exactas (excepción acotada a «botón por texto visible», solo dentro del visor).
- JSON real: `rows`, `codMensaje` numérico (forma canónica), `indEstado` 1 = leído (falla cerrado), `fecPublica`, `total` = páginas. El contador de la `puerta` es el del visor (`span.count-noti`/`span.count-mensj`), no `listarCarpetas`.
- Detalle real: contenido en `msjMensaje` y, si su `url` es usable, el gendoc; `updateLeido: true` → `marcado_por_sunat`; `codUsuario`/`nombUsuario` nunca se leen. **Sin `bajarArchivo` en 046**: el permiso de una lectura cubre detalle y gendoc, nunca la descarga; adjuntos solo como metadatos (`descargable: false`).
- **Adjuntos (T14-2, decisión del usuario 2026-12-10, opción a)**: nunca se descargan. Listado: `cantidadArchAdj` → `MetadatosMensajeSol.adjuntosDeclarados` → `buzon_mensaje.adjuntos_declarados` (la bandeja dice «N adjuntos»). Abrir: cada `descargable: false` → fila `buzon_adjunto` con `omitido = 'no_descargable'`, nombre saneado y tamaño declarado en bytes (o NULL), sin ruta/MIME/hash (migración `0102_buzon_adjunto_no_descargable`; sin `numId`, id interno `sin-id-N`). `shared`: `descargable` en `adjuntoVistaSchema`; backend: descarga de uno así → 409 `no_descargable` sin storage; frontend: nombre, tamaño y «No descargable desde ContApp: ábrelo en SOL», sin enlace.
- Guardas: todo documento se entrega con CSP `sandbox` sin `allow-downloads` (T13-H2) y la lectura propia corre en un mundo aislado del frame del visor (T13-H1).

## Riesgos
- **Listar marca como leído** en SOL real pese a las guardas → la puerta (CA-14 (b)) lo detecta antes de producción; si pasa, no se abre la puerta y se replantea RF-126.
- `gendoc`/`bajarArchivo` sin relación visible con el `codMensaje` → P-1 cae a (a).
- El JSON real no trae indicador de leído o cambia de forma → `formato` + alerta; se corrige en `json.ts`.
- SOL caído de madrugada → lo mide el contrato (CA-14 (a)); si falla, se mueve la ventana (P-3).
- Una página con más filas o menos de lo esperado → solo cambia cuántas páginas lee cada llamada.
