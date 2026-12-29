// Procesador de `archivo.generar` (spec 012b; plan, «Cola y worker» y «Orden de bloqueo»; D2, D4, D6, D10, D12). Genera el
// TXT/ZIP del reemplazo SIRE de un periodo y libro y guarda la versión.
//
// CONTRATO (lo fijan `generar-archivo{,.int}.spec.ts` y `test/archivos.ts`):
//  - `generarArchivo({ db, storage, nodeEnv?, ahora?, logger? })` devuelve un `Procesador`. `nodeEnv` es el NODE_ENV que decide
//    `permiteProvisional` (D2); si la clave no se pasa, `process.env.NODE_ENV`. `ahora` es el reloj de `generadoEn` del ZIP.
//  - Los rechazos de negocio son `ErrorArchivo` (subclase de `ErrorDatos`, sin reintento; 008 los deja en `datos_invalidos`):
//    el código fino va en `detalle`, nunca con datos de una fila: `parametros_invalidos`, `cliente_archivado`,
//    `estado_invalido`, `resumen_cambiado`, `prevalidacion_fallida`, `formato_no_oficial` y `resumen_fuera_de_rango` (un impacto
//    en IGV que no cabe en NUMERIC(14,2): el 422 del previo; H-012b-2) y `envio_en_curso` (CA409 del trigger R-7 de 032 al
//    insertar la versión con un envío no final; D-29). Un rechazo no deja rastro: se lanza
//    dentro de la transacción (el estado vuelve atrás), antes de guardar nada en storage.
//  - Un fallo inesperado (p. ej. de BD tras `storage.guardar`) se propaga tal cual. El ZIP se borra solo si, en una conexión
//    nueva, se confirma que su versión NO existe (H-012b-3: el COMMIT pudo ocurrir aunque su acuse se perdiera); si existe o no
//    se puede comprobar, se conserva (mejor un ZIP sin fila que una versión sin descarga). Si el borrado falla, solo un código.
//  - `resultado` = exactamente `{ archivoId, version, nueva, lineas, provisional }` (D6).
//
// Secuencia, en UNA `withTenant` (D4): versión de ESTE trabajo (H-012b-4, H-012b-6: si ya la tiene, por su `trabajo_id` o por
// el `resultado` que dejó al devolver una existente, la devuelve sin tocar el estado ni comparar huellas) -> cliente activo ->
// advisory `propuesta:{libro}:{periodo}:{cliente}` -> compare-and-set del estado del periodo (`estadoVisto` -> `generado`,
// `FOR UPDATE`; si no pasa y el periodo ya está `generado` o `enviado`, devuelve la última versión si es de la misma huella: segundo
// de dos trabajos con el mismo previo. También (H-060-7) si el periodo se marcó después de encolar este trabajo y el previo armado
// ahora da su huella y sale igual que ella: TXT, formato y conteos) -> filas (y proveedores conocidos o justificados) ->
// `prepararArchivo` -> formato, huella y aptitud -> `generarTxt` -> TXT idéntico a la última versión y mismos conteos (P-5; 060, P-8): devuelve esa ->
// `empaquetar` -> `storage.guardar` -> `insertarVersion` (máx + 1; el trigger exige el periodo `generado` por quien genera).
// Cuando el trabajo termina devolviendo una versión que no creó (P-5 o el segundo del mismo previo), deja ese `resultado` en
// `job_registro` dentro de la misma transacción (columna del ejecutor de 008, que el worker ya escribe): así su reintento la
// encuentra aunque el acuse a 008 se pierda o el periodo se reabra (H-012b-4, H-012b-6).
// Nada de filas, montos, razones sociales, motivos, bytes ni rutas llega a logs, errores ni `resultado` (D10).
import { randomUUID } from "node:crypto";
import {
  bloquearPeriodoLibro,
  fijarEstadoPeriodo,
  fijarEstadoPeriodoVentas,
  insertarVersion,
  leerEstadoPeriodo,
  leerVersion,
  leerEstadoPeriodoVentas,
  leerFilasReemplazo,
  leerFilasReemplazoVentas,
  leerProveedoresConocidos,
  listarJustificados,
  periodoCerrado,
  ultimaVersion,
  type ContappDb,
  type Tx,
  type VersionArchivo,
} from "@contapp/db";
import {
  DICCIONARIO_GLOSAS_BASE,
  compraLeidaAFila,
  generarTxt,
  permiteProvisional,
  ventaAFila,
  type ArchivoPreparado,
  type AvisoArchivo,
  type CabeceraTxt,
  type ContextoReglas,
  type FilaReemplazo,
  type FilaReemplazoVenta,
  type RegistroFormatos,
  type ResumenCambios,
  type ResumenCambiosVentas,
} from "@contapp/domain";
import { ARCHIVO_GENERAR, type ParametrosGenerarArchivo } from "@contapp/queue";
import { rutaArchivo, sha256Hex, type StorageProvider } from "@contapp/storage";
import { ErrorDatos, empaquetar, esEnvioEnCurso } from "@contapp/sunat";
import type { Procesador, TrabajoEnCurso } from "../ejecutor.js";
import { registrar, type LoggerTrabajos } from "../registro.js";
import { contextoGastos } from "../persistidores/contexto-gastos.js";
import { marcasDeProveedores, type MarcasProveedores } from "../persistidores/marcas-catalogo.js";
import { prepararSinDesborde } from "./desborde-resumen.js";

export type DetalleErrorArchivo =
  | "parametros_invalidos"
  | "cliente_archivado"
  | "estado_invalido"
  | "resumen_cambiado"
  | "prevalidacion_fallida"
  | "formato_no_oficial"
  | "resumen_fuera_de_rango"
  // 032 (D-29): el trigger R-7 rechazó la versión porque hay un envío no final del (cliente, periodo, libro); final, sin reintento.
  | "envio_en_curso";

export class ErrorArchivo extends ErrorDatos {
  constructor(readonly detalle: DetalleErrorArchivo) {
    super();
  }
}

/** El desborde del impacto en IGV es un error de datos (sin reintento ni rastro), como el 422 del previo (H-012b-2). */
const fueraDeRango = (): Error => new ErrorArchivo("resumen_fuera_de_rango");

export interface DepsGenerarArchivo {
  db: Pick<ContappDb, "withTenant">;
  storage: StorageProvider;
  /** NODE_ENV para `permiteProvisional` (D2). Sin la clave, `process.env.NODE_ENV`. */
  nodeEnv?: string | undefined;
  /** Reloj de la fecha del ZIP; por defecto `new Date()`. */
  ahora?: () => Date;
  /** Donde se registra (solo un código, nunca datos ni rutas) el borrado fallido de un ZIP huérfano. */
  logger?: LoggerTrabajos;
  /**
   * Registro de formatos (spec 043, D-1): por defecto `REGISTRO_FORMATOS` (los oficiales RCE y RVIE). Solo lo pasan las pruebas del
   * formato provisional (`REGISTRO_PROVISIONAL`); producción no lo pasa y rige el oficial (`oficial: true` desde T11).
   */
  registro?: RegistroFormatos;
}

/** Forma del `resultado` del trabajo (D6): solo estos cinco campos. */
export interface ResultadoGenerarArchivo {
  archivoId: string;
  version: number;
  nueva: boolean;
  lineas: number;
  provisional: boolean;
}

// El cliente sigue activo (no archivado) en el estudio de la transacción; RLS deja fuera a los de otro estudio. Spec 043: también su razón
// social, que es el campo 2 de las líneas de los formatos oficiales (la del declarante, no la de la contraparte).
const SQL_CLIENTE_ACTIVO = "select archivado_at is null as activo, razon_social from cliente where id = $1::uuid";

// La versión que creó este trabajo (`trabajo_id` es único por estudio; se filtra además por cliente, periodo y libro).
const SQL_VERSION_DEL_TRABAJO = `select id from archivo_generado
  where trabajo_id = $1::uuid and cliente_id = $2::uuid and periodo = $3 and libro = $4`;
// La versión existente que este trabajo devolvió (P-5 o segundo del mismo previo) y dejó en su `resultado`.
const SQL_RESULTADO_DEL_TRABAJO = "select resultado->>'archivoId' as archivo_id from job_registro where id = $1::uuid";
const SQL_FIJAR_RESULTADO = "update job_registro set resultado = $2::jsonb where id = $1::uuid";
// ¿El periodo se marcó con este trabajo ya encolado? Entonces otro lo cambió mientras esperaba (H-060-7).
const SQL_ENCOLADO_ANTES = "select creado_en < $2::timestamptz as antes from job_registro where id = $1::uuid";
// ¿Se confirmó la versión de este intento? (su id es también el nombre del ZIP; H-012b-3).
const SQL_VERSION_CONFIRMADA = "select 1 from archivo_generado where id = $1::uuid and trabajo_id = $2::uuid";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const resultadoDe = (v: VersionArchivo, nueva: boolean): ResultadoGenerarArchivo => ({
  archivoId: v.id,
  version: v.version,
  nueva,
  lineas: v.lineas,
  provisional: v.provisional,
});

// Mismo filtro que el historial de las reglas de 014 (`proveedoresValidos` del dominio): un documento guardado fuera de
// gramática no entra al contexto (ahí lanzaría) y solo deja de servir para R-NEW.
const TIPO_DOC = /^[0-9A-Z]$/;
const NUMERO_DOC = /^[0-9A-Z-]{1,15}$/;
function contextoReglas(
  conocidos: readonly { tipo: string; numero: string }[],
  marcas: MarcasProveedores,
): ContextoReglas {
  const vistos = new Set<string>();
  const validos: { tipo: string; numero: string }[] = [];
  for (const c of conocidos) {
    const numero = c.numero.replace(/\s/g, "").replace(/[a-z]/g, (x) => x.toUpperCase());
    const clave = `${c.tipo}:${numero}`;
    if (!TIPO_DOC.test(c.tipo) || !NUMERO_DOC.test(numero) || vistos.has(clave)) continue;
    vistos.add(clave);
    validos.push({ tipo: c.tipo, numero });
  }
  // 033: las marcas del catálogo global (`proveedoresIsc` para R-ISC; `proveedoresIcbper` para R-ICB).
  return {
    proveedoresConocidos: validos,
    proveedoresIsc: marcas.proveedoresIsc,
    proveedoresIcbper: marcas.proveedoresIcbper,
    diccionario: DICCIONARIO_GLOSAS_BASE,
  };
}

/** Conteos por código (lo que guarda `archivo_generado.avisos`); la lista por fila solo se ve en el previo. */
function conteos(avisos: readonly AvisoArchivo[]): Record<string, number> {
  const c: Record<string, number> = {};
  for (const a of avisos) c[a.codigo] = (c[a.codigo] ?? 0) + 1;
  return c;
}

interface Preparado {
  preparado: ArchivoPreparado;
  vigente: readonly FilaReemplazo[] | readonly FilaReemplazoVenta[];
  /** Avisos de los adaptadores (D7: razón social recortada) de las filas que van al TXT. */
  avisosFilas: AvisoArchivo[];
}

async function prepararCompras(
  tx: Tx,
  t: TrabajoEnCurso,
  cabecera: CabeceraTxt,
  permitirProvisional: boolean,
  registro: RegistroFormatos | undefined,
): Promise<Preparado> {
  const filas = await leerFilasReemplazo(tx, t.clienteId, cabecera.periodo, compraLeidaAFila);
  const vigente = filas.vigente.map((f) => f.fila);
  // 027 (D-5, CA-13): el contexto de R-GP del estudio se lee en esta misma transacción (solo lee). R-GP es un aviso: nunca bloquea.
  const gastos = await contextoGastos(
    tx,
    t.clienteId,
    cabecera.periodo,
    vigente.map((f) => ({ tipo: f.proveedor.tipo, numero: f.proveedor.numero })),
  );
  const reglas: ContextoReglas = {
    ...contextoReglas(
      await leerProveedoresConocidos(tx, t.clienteId, cabecera.periodo),
      // 033 (D-1, D-6): las marcas de los proveedores de las filas vigentes, en esta misma transacción.
      await marcasDeProveedores(
        tx,
        vigente.map((f) => ({ tipo: f.proveedor.tipo, numero: f.proveedor.numero })),
      ),
    ),
    diccionario: gastos.diccionario,
    gastos,
  };
  const preparado = prepararSinDesborde(
    {
      libro: "compras",
      cabecera,
      original: filas.original.map((f) => f.fila),
      vigente,
      reglas,
      permitirProvisional,
      ...(registro === undefined ? {} : { registro }),
    },
    fueraDeRango,
  );
  const avisosFilas = filas.vigente.filter((f) => f.fila.estado !== "excluida").flatMap((f) => f.avisos);
  return { preparado, vigente, avisosFilas };
}

async function prepararVentas(
  tx: Tx,
  t: TrabajoEnCurso,
  cabecera: CabeceraTxt,
  permitirProvisional: boolean,
  registro: RegistroFormatos | undefined,
): Promise<Preparado> {
  const filas = await leerFilasReemplazoVentas(tx, t.clienteId, cabecera.periodo, (v) =>
    ventaAFila({ ...v, excluida: v.exclusion !== null }),
  );
  const saltos = (await listarJustificados(tx, t.clienteId, cabecera.periodo)).map((j) => ({
    tipo: j.tipo,
    serie: j.serie,
    desde: j.desde,
    hasta: j.hasta,
    comentario: j.comentario,
  }));
  const preparado = prepararSinDesborde(
    {
      libro: "ventas",
      cabecera,
      original: filas.original,
      vigente: filas.vigente,
      saltos,
      permitirProvisional,
      ...(registro === undefined ? {} : { registro }),
    },
    fueraDeRango,
  );
  return { preparado, vigente: filas.vigente, avisosFilas: [] };
}

/** Impacto en IGV de la versión: por destino solo en compras (en ventas los tres son NULL). */
function impactos(
  libro: ParametrosGenerarArchivo["libro"],
  resumen: ResumenCambios | ResumenCambiosVentas,
): Pick<VersionArchivo, "impactoIgvDg" | "impactoIgvDgng" | "impactoIgvDng" | "impactoIgvTotal"> {
  if (libro === "compras") {
    const i = (resumen as ResumenCambios).impactoIgv;
    return {
      impactoIgvDg: i.DG.toString(),
      impactoIgvDgng: i.DGNG.toString(),
      impactoIgvDng: i.DNG.toString(),
      impactoIgvTotal: i.total.toString(),
    };
  }
  return {
    impactoIgvDg: null,
    impactoIgvDgng: null,
    impactoIgvDng: null,
    impactoIgvTotal: resumen.impactoIgv.total.toString(),
  };
}

/**
 * La versión que este trabajo ya entregó en un intento confirmado: la que insertó (por `trabajo_id`) o la existente que devolvió
 * (por su `resultado` en `job_registro`). `null` si no entregó ninguna.
 */
async function versionDelTrabajo(
  tx: Tx,
  t: TrabajoEnCurso,
  periodo: string,
  libro: ParametrosGenerarArchivo["libro"],
): Promise<VersionArchivo | null> {
  const filtro = { clienteId: t.clienteId, periodo, libro };
  const propia = await tx.query<{ id: string }>(SQL_VERSION_DEL_TRABAJO, [t.id, t.clienteId, periodo, libro]);
  const insertada = propia.rows[0]?.id;
  if (insertada !== undefined) return leerVersion(tx, insertada, filtro);
  const previo = await tx.query<{ archivo_id: string | null }>(SQL_RESULTADO_DEL_TRABAJO, [t.id]);
  const devuelta = previo.rows[0]?.archivo_id;
  return typeof devuelta === "string" && UUID.test(devuelta) ? leerVersion(tx, devuelta, filtro) : null;
}

/** Los mismos conteos que guardó la versión: lo que `insertarVersion` escribiría ahora. */
const mismosCambios = (v: VersionArchivo, r: ArchivoPreparado["resumen"]): boolean =>
  v.modificadas === r.modificadas && v.excluidas === r.excluidas && v.agregadas === r.agregadas;

/** Por qué el previo armado no sirve para este trabajo (paso 5), o `null` si sirve. */
function rechazoPrevio(a: ArchivoPreparado, huella: string, permitirProvisional: boolean): DetalleErrorArchivo | null {
  if (!a.resultado.formato.oficial && !permitirProvisional) return "formato_no_oficial";
  if (sha256Hex(a.canon) !== huella) return "resumen_cambiado";
  if (!a.resultado.apto) return "prevalidacion_fallida";
  if (!a.generable) return a.motivo ?? "prevalidacion_fallida";
  return null;
}

function txtDe(
  libro: ParametrosGenerarArchivo["libro"],
  vigente: Preparado["vigente"],
  cabecera: CabeceraTxt,
  permitirProvisional: boolean,
  registro: RegistroFormatos | undefined,
) {
  const opciones = { permitirProvisional, ...(registro === undefined ? {} : { registro }) };
  return libro === "compras"
    ? generarTxt(vigente as readonly FilaReemplazo[], cabecera, opciones)
    : generarTxt(vigente as readonly FilaReemplazoVenta[], cabecera, opciones);
}

/** P-5 y 060 P-8: el TXT, el formato y los conteos son los que guardó la versión. */
const saleIgual = (v: VersionArchivo, txt: ReturnType<typeof txtDe>, r: ArchivoPreparado["resumen"]): boolean =>
  v.sha256Txt === sha256Hex(txt.bytes) &&
  v.formatoId === txt.formato.id &&
  v.formatoVersion === txt.formato.version &&
  mismosCambios(v, r);

/** Devuelve una versión que este trabajo no creó y lo deja en su `resultado`, en la misma transacción (ver arriba). */
async function devolverExistente(tx: Tx, t: TrabajoEnCurso, v: VersionArchivo): Promise<ResultadoGenerarArchivo> {
  const r = resultadoDe(v, false);
  await tx.query(SQL_FIJAR_RESULTADO, [t.id, JSON.stringify(r)]);
  return r;
}

/**
 * H-012b-3: ¿quedó confirmada la versión `archivoId` de este trabajo? Se pregunta en una `withTenant` NUEVA (la del trabajo
 * pudo caer después del COMMIT). `true` si existe, `false` si de verdad no, y `null` si no se pudo comprobar.
 */
async function versionConfirmada(
  db: DepsGenerarArchivo["db"],
  t: TrabajoEnCurso,
  archivoId: string,
): Promise<boolean | null> {
  try {
    return await db.withTenant({ tenantId: t.tenantId, trabajoId: t.id }, async (tx) => {
      const r = await tx.query(SQL_VERSION_CONFIRMADA, [archivoId, t.id]);
      return r.rows.length > 0;
    });
  } catch {
    return null;
  }
}

export function generarArchivo(d: DepsGenerarArchivo): Procesador {
  const ahora = d.ahora ?? (() => new Date());
  return async ({ trabajo: t }) => {
    // Defensa en profundidad: el catálogo ya validó al encolar. Sin repetir lo recibido.
    const p = ARCHIVO_GENERAR.parametros.safeParse(t.parametros);
    if (!p.success || t.creadoPor === null) throw new ErrorArchivo("parametros_invalidos");
    const { periodo, libro, estadoVisto, huella } = p.data;
    const usuario = t.creadoPor;
    const nodeEnv = "nodeEnv" in d ? d.nodeEnv : process.env.NODE_ENV;
    const permitirProvisional = permiteProvisional(nodeEnv);

    const preparar = (tx: Tx, cabecera: CabeceraTxt): Promise<Preparado> =>
      (libro === "compras" ? prepararCompras : prepararVentas)(tx, t, cabecera, permitirProvisional, d.registro);

    // H-060-7: el primer trabajo pudo devolver una versión con otra huella (P-5); el segundo la reconoce por lo que saldría ahora.
    // Solo para quien se encoló antes de que el periodo se marcara: uno posterior pidió con un estado ya viejo. Solo lee: ni versión
    // nueva ni cambio de estado. Un previo que no se puede armar tampoco coincide.
    const coincideConElPrevio = async (
      tx: Tx,
      cabecera: CabeceraTxt,
      marcadoEn: Date | null,
      v: VersionArchivo,
    ): Promise<boolean> => {
      if (marcadoEn === null) return false;
      const encolado = await tx.query<{ antes: boolean }>(SQL_ENCOLADO_ANTES, [t.id, marcadoEn]);
      if (encolado.rows[0]?.antes !== true) return false;
      try {
        const { preparado, vigente } = await preparar(tx, cabecera);
        if (rechazoPrevio(preparado, huella, permitirProvisional) !== null) return false;
        return saleIgual(v, txtDe(libro, vigente, cabecera, permitirProvisional, d.registro), preparado.resumen);
      } catch (e) {
        if (e instanceof ErrorArchivo) return false;
        throw e;
      }
    };

    let guardada: { id: string; ruta: string } | null = null;
    try {
      return await d.db.withTenant({ tenantId: t.tenantId, trabajoId: t.id }, async (tx): Promise<ResultadoGenerarArchivo> => {
        // (0) Reintento de un trabajo que ya entregó su versión (H-012b-4): la devuelve tal cual, ANTES del compare-and-set,
        // sin comparar huellas y sin tocar el estado del periodo aunque se haya reabierto (H-012b-6, decisión del usuario).
        const entregada = await versionDelTrabajo(tx, t, periodo, libro);
        if (entregada !== null) return resultadoDe(entregada, false);

        // (1) Cliente activo.
        const cliente = await tx.query<{ activo: boolean; razon_social: string | null }>(SQL_CLIENTE_ACTIVO, [t.clienteId]);
        if (cliente.rows[0]?.activo !== true) throw new ErrorArchivo("cliente_archivado");
        // Spec 043: la razón social del cliente es la del declarante (campo 2 del RCE y del RVIE); la misma cabecera que arma el previo del
        // backend, así la huella coincide. Sin ella el formato oficial no prevalida (campo obligatorio).
        const razonSocial = cliente.rows[0]?.razon_social;
        const cabecera: CabeceraTxt = {
          rucDeclarante: t.ruc,
          periodo,
          libro,
          ...(typeof razonSocial === "string" && razonSocial !== "" ? { razonSocialDeclarante: razonSocial } : {}),
        };

        // (2) Advisory del periodo y libro: serializa con descargas, escrituras de ventas y otros `archivo.generar`.
        await bloquearPeriodoLibro(tx, t.clienteId, periodo, libro);

        // (3) Estado: compare-and-set `estadoVisto` -> `generado` (FOR UPDATE), ANTES de leer las filas.
        const fijado =
          libro === "compras"
            ? await fijarEstadoPeriodo(tx, t.clienteId, periodo, estadoVisto, "generado", usuario)
            : await fijarEstadoPeriodoVentas(tx, t.clienteId, periodo, estadoVisto, "generado", usuario);
        if (fijado === null) {
          // Otra ejecución de este mismo trabajo pudo confirmar mientras se esperaba el advisory.
          const propia = await versionDelTrabajo(tx, t, periodo, libro);
          if (propia !== null) return resultadoDe(propia, false);
          // D6: el segundo de dos trabajos con el mismo previo; también si entre tanto el periodo pasó a `enviado` (H-059b-5).
          const estado =
            libro === "compras"
              ? await leerEstadoPeriodo(tx, t.clienteId, periodo)
              : await leerEstadoPeriodoVentas(tx, t.clienteId, periodo);
          const ultima = periodoCerrado(estado.estado) ? await ultimaVersion(tx, t.clienteId, periodo, libro) : null;
          if (ultima !== null && (ultima.huella === huella || (await coincideConElPrevio(tx, cabecera, estado.marcadoEn, ultima)))) {
            return devolverExistente(tx, t, ultima);
          }
          throw new ErrorArchivo("estado_invalido");
        }

        // (4) Filas y el mismo armado del previo que el backend.
        const { preparado, vigente, avisosFilas } = await preparar(tx, cabecera);

        // (5) Formato (D2), huella (P-2; antes que la prevalidación, como el 409 antes del 422) y aptitud.
        const rechazo = rechazoPrevio(preparado, huella, permitirProvisional);
        if (rechazo !== null) throw new ErrorArchivo(rechazo);

        // (6) TXT. Si sale idéntico a la última versión (mismo formato) y con los mismos cambios, no hay versión nueva (P-5). Con otros
        // cambios sí: dos repartos de una nota (060 R-3) dan el mismo TXT, y «Aceptar propuesta» lee los de la última versión (H-060-2).
        const txt = txtDe(libro, vigente, cabecera, permitirProvisional, d.registro);
        const ultima = await ultimaVersion(tx, t.clienteId, periodo, libro);
        if (ultima !== null && saleIgual(ultima, txt, preparado.resumen)) return devolverExistente(tx, t, ultima);

        // (7) ZIP -> storage -> versión. Si algo falla desde aquí, el `catch` de afuera decide si el ZIP es huérfano.
        const id = randomUUID();
        const ruta = rutaArchivo(t.tenantId, t.clienteId, id);
        const paquete = empaquetar(txt.bytes, { nombreTxt: txt.nombreTxt, nombreZip: txt.nombreZip }, ahora());
        guardada = { id, ruta };
        await d.storage.guardar(ruta, paquete.zip);
        const resumen = preparado.resumen;
        const version = await insertarVersion(tx, {
          id,
          clienteId: t.clienteId,
          periodo,
          libro,
          version: (ultima?.version ?? 0) + 1,
          formatoId: txt.formato.id,
          formatoVersion: txt.formato.version,
          provisional: txt.provisional,
          nombreTxt: txt.nombreTxt,
          nombreZip: paquete.nombreZip,
          sha256Txt: paquete.sha256Txt,
          sha256Zip: paquete.sha256Zip,
          bytesZip: paquete.zip.length,
          lineas: txt.lineas,
          huella,
          modificadas: resumen.modificadas,
          excluidas: resumen.excluidas,
          agregadas: resumen.agregadas,
          ...impactos(libro, resumen),
          avisos: conteos([...preparado.avisos, ...avisosFilas]),
          ruta,
          trabajoId: t.id,
          generadoPor: usuario,
          // 072 (R-1): las compras se generan siempre en soles; las ventas en dólares están sin comprobar (P-1, H-072-7).
          montosEnSoles: libro === "compras" ? true : null,
        });
        return resultadoDe(version, true);
      });
    } catch (e) {
      const zip = guardada as { id: string; ruta: string } | null;
      // Solo es huérfano si se confirma que su versión no existe; ante la duda se conserva (H-012b-3).
      if (zip !== null && (await versionConfirmada(d.db, t, zip.id)) === false) {
        await d.storage.eliminar(zip.ruta).catch(() => {
          // Queda sin fila que lo apunte: nadie lo ve. Solo el código, nunca la ruta.
          if (d.logger !== undefined)
            registrar(d.logger, "warn", { evento: "archivo_huerfano", codigo: "zip_no_borrado" });
        });
      }
      // D-29 (H-032-2-9): `confirmar` ganó la carrera con este trabajo; no es un corte de SUNAT ni se reintenta.
      if (esEnvioEnCurso(e)) throw new ErrorArchivo("envio_en_curso");
      throw e;
    }
  };
}
