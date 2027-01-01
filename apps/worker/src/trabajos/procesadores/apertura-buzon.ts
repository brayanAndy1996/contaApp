// Apertura de UN mensaje del buzón SOL ya capturado (spec 023 D-3/D-4/D-10, 046 T14-2, 075 D-4): pasos (2)-(4) de `abrir-mensaje`,
// compartidos por el botón (`sol.buzon.abrir`) y las aperturas automáticas de la revisión (`sol.buzon.revisar`). No descifra ni
// cierra la sesión: recibe la credencial ya armada (la misma sesión del adaptador) y quien llama hace el `finally`.
//  (2) `obtenerMensaje` con los topes del dominio SIN transacción (008 D6); `lecturaCompleta: true` solo si el que llama la leyó
//      vigente (075 D-3/D-4); si no, la opción no se manda.
//  (3) El HTML pasa a texto plano (`htmlATextoPlano`); el texto se guarda tal cual. Adjuntos con `prepararAdjuntos` (nombre
//      saneado, MIME por firma, topes por adjunto y por mensaje).
//  (4) Storage primero, con rutas `buzon/{estudio}/{cliente}/{uuid}.{ext}` (el nombre nunca va en la ruta); luego UNA transacción
//      que inserta los adjuntos (guardados y omitidos) y DESPUÉS fija el contenido (el trigger de auditoría de 0056 cuenta lo ya
//      insertado). Si algo falla, se borra lo escrito (mejor esfuerzo) y el error sigue a quien llama, salvo que el COMMIT
//      haya podido aplicarse (H-023-2-6): si la transacción falló, antes de borrar se relee la fila y, si ya referencia el
//      contenido escrito (o no se puede saber), el storage se conserva. Un error de datos de PostgreSQL (clases 22 y 23) sale
//      como `ErrorDatos`, que no se reintenta: cada `obtenerMensaje` puede marcar el mensaje como leído en SUNAT (RF-126, H-023-1-3).
// Un adjunto con id de SUNAT inválido (vacío, NUL o más de 64 caracteres) se descarta sin contarlo; con ids repetidos queda uno
// por id (el guardado antes que el omitido). Resultado: solo conteos de lo que se guardó en BD (D-10, H-023-1-2). 046 T14-2: un
// adjunto `descargable: false` (SOL real) se guarda como `no_descargable` (nombre y tamaño declarado; sin `numId`, id interno
// `sin-id-N`) y cuenta como omitido; nunca se pide su archivo.
import { createHash, randomUUID } from "node:crypto";
import {
  guardarContenidoBuzon,
  leerMensajeBuzon,
  type AdjuntoGuardarBuzon,
  type ContappDb,
} from "@contapp/db";
import {
  TOPE_ADJUNTO_BYTES,
  TOPE_MENSAJE_BYTES,
  htmlATextoPlano,
  idSunatValido,
  prepararAdjuntos,
  sanearNombreAdjunto,
} from "@contapp/domain";
import { rutaBuzon, type StorageProvider } from "@contapp/storage";
import { ErrorDatos, type AdjuntoSol, type CredencialSol, type SolPortal } from "@contapp/sunat";
import type { TrabajoEnCurso } from "../ejecutor.js";

export interface DepsAperturaBuzon {
  db: Pick<ContappDb, "withTenant">;
  solPortal: Pick<SolPortal, "obtenerMensaje">;
  storage: StorageProvider;
}

export interface ResultadoAbrirMensaje {
  adjuntos: number;
  omitidos: number;
  marcoLeido: boolean;
}

export interface MensajeAAbrir {
  /** Id de ContApp (`buzon_mensaje.id`). */
  mensajeId: string;
  /** Id de SUNAT, el que pide el portal. */
  idSunat: string;
}

export interface OpcionesApertura {
  /** 075: autorización de lectura completa vigente, leída por quien llama. Solo `true` la manda al portal. */
  lecturaCompleta: boolean;
  /**
   * 075 D-5: quien llama sabe así si el fallo fue del adaptador (`portalRespondio` false) o propio, de storage o BD, después
   * de que el portal respondió (true).
   */
  seguimiento?: { portalRespondio: boolean; /** `performance.now()` al responder el portal. */ respondioEn?: number };
}

/** Extensión del contenido guardado (siempre texto plano). */
const EXT_CONTENIDO = "txt";

const sha256 = (b: Uint8Array): Buffer =>
  createHash("sha256").update(b).digest();

/** (046 T14-2) ¿Adjunto solo de metadatos (el portal no da sus bytes)? */
const aSoloMetadatos = (a: AdjuntoSol): a is Extract<AdjuntoSol, { descargable: false }> => "descargable" in a;

/** Prefijo del id interno de un adjunto no descargable sin `numId` (los de SUNAT son numéricos: no chocan). */
const PREFIJO_SIN_ID = "sin-id-";

/** El `numId` de SUNAT o, si no lo da, un id interno por su posición (1, 2…): la BD exige un id por adjunto del mensaje. */
const idNoDescargable = (idSunat: string, posicion: number): string =>
  idSunat === "" ? `${PREFIJO_SIN_ID}${posicion + 1}` : idSunat;

/** Tamaño declarado por SUNAT (KB) en bytes; `null` si no lo da o no es un tamaño posible. */
function bytesDeclarados(kb: number | null): number | null {
  if (kb === null || !Number.isFinite(kb) || kb < 0) return null;
  const bytes = Math.round(kb * 1024);
  return Number.isSafeInteger(bytes) ? bytes : null;
}

/** Error de datos de PostgreSQL (clase 22, excepción de datos; clase 23, violación de restricción). */
const esErrorDatosPg = (e: unknown): boolean =>
  /^2[23][0-9A-Z]{3}$/.test(String((Object(e) as { code?: unknown }).code));

/** Pide el mensaje al portal con la credencial (y la sesión) de quien llama y guarda contenido y adjuntos. */
export async function obtenerYGuardarMensaje(
  d: DepsAperturaBuzon,
  t: Pick<TrabajoEnCurso, "id" | "tenantId" | "clienteId">,
  cred: CredencialSol,
  m: MensajeAAbrir,
  o: OpcionesApertura,
): Promise<ResultadoAbrirMensaje> {
  const ctx = { tenantId: t.tenantId, trabajoId: t.id };
  const { mensajeId } = m;

  // (2) Portal, sin transacción abierta.
  const recibido = await d.solPortal.obtenerMensaje(cred, m.idSunat, {
    maxBytesAdjunto: TOPE_ADJUNTO_BYTES,
    maxBytesMensaje: TOPE_MENSAJE_BYTES,
    ...(Object.hasOwn(o, "lecturaCompleta") && o.lecturaCompleta === true ? { lecturaCompleta: true } : {}),
  });
  if (o.seguimiento) {
    o.seguimiento.portalRespondio = true;
    // 075 T14-b: desde aquí cuenta la inactividad de la sesión del portal (reloj monótono, como el `setTimeout` del adaptador).
    o.seguimiento.respondioEn = performance.now();
  }

  // (3) Contenido y adjuntos preparados por el dominio.
  const texto =
    recibido.contenido.formato === "html"
      ? htmlATextoPlano(recibido.contenido.cuerpo)
      : recibido.contenido.cuerpo;
  const bytesTexto = Buffer.from(texto, "utf8");
  // H-023-1-3: el id que la BD no admite se descarta antes de preparar (no cuenta ni consume el tope del mensaje).
  // 046 T14-2 (decisión del usuario, opción a): un adjunto solo de metadatos (`descargable: false`: el portal real no lo
  // descarga nunca) se guarda como `no_descargable`, con nombre saneado y tamaño declarado; sin bytes, storage ni tope.
  const conId = recibido.adjuntos.map((a, i) => (aSoloMetadatos(a) ? { ...a, idSunat: idNoDescargable(a.idSunat, i) } : a));
  const recibidos = conId.filter(
    (a): a is Exclude<AdjuntoSol, { descargable: false }> => !aSoloMetadatos(a) && idSunatValido(a.idSunat),
  );
  const noDescargables = conId.filter(
    (a): a is Extract<AdjuntoSol, { descargable: false }> => aSoloMetadatos(a) && idSunatValido(a.idSunat),
  );
  const { guardar, omitidos } = prepararAdjuntos(recibidos);

  // (4) Storage y luego una transacción; si algo falla, se borra lo escrito salvo que la fila ya lo referencie.
  const escritas: string[] = [];
  let contenidoRuta: string | null = null;
  let enTransaccion = false;
  const escribir = async (ext: string, bytes: Uint8Array): Promise<string> => {
    const ruta = rutaBuzon(t.tenantId, t.clienteId, randomUUID(), ext);
    escritas.push(ruta);
    await d.storage.guardar(ruta, bytes);
    return ruta;
  };
  let adjuntos: AdjuntoGuardarBuzon[];
  try {
    contenidoRuta = await escribir(EXT_CONTENIDO, bytesTexto);
    const rutaContenido = contenidoRuta;
    const porId = new Map<string, AdjuntoGuardarBuzon>();
    for (const a of guardar) {
      if (porId.has(a.idSunat)) continue; // id repetido: cuenta el primero
      porId.set(a.idSunat, {
        idSunat: a.idSunat,
        nombre: a.nombre,
        mime: a.mime,
        tamano: a.bytes.byteLength,
        sha256: sha256(a.bytes),
        ruta: await escribir(a.ext, a.bytes),
        omitido: null,
      });
    }
    for (const a of omitidos)
      if (!porId.has(a.idSunat))
        porId.set(a.idSunat, {
          idSunat: a.idSunat,
          nombre: a.nombre,
          mime: null,
          tamano: null,
          sha256: null,
          ruta: null,
          omitido: a.motivo,
        });
    for (const a of noDescargables)
      if (!porId.has(a.idSunat))
        porId.set(a.idSunat, {
          idSunat: a.idSunat,
          nombre: sanearNombreAdjunto(a.nombre),
          mime: null,
          tamano: bytesDeclarados(a.tamanoKb),
          sha256: null,
          ruta: null,
          omitido: "no_descargable",
        });
    // En el orden en que llegaron.
    adjuntos = [...new Set(conId.map((a) => a.idSunat))].flatMap(
      (id) => porId.get(id) ?? [],
    );
    enTransaccion = true;
    const aGuardar = adjuntos;
    await d.db.withTenant(ctx, (tx) =>
      guardarContenidoBuzon(tx, {
        clienteId: t.clienteId,
        mensajeId,
        contenidoRuta: rutaContenido,
        contenidoBytes: bytesTexto.byteLength,
        marcoLeido: recibido.marcaLeido,
        adjuntos: aGuardar,
      }),
    );
  } catch (e) {
    // H-023-2-6: la respuesta del COMMIT pudo perderse con el COMMIT hecho. Se borra solo si la BD dice que la fila no
    // referencia lo escrito; si no se puede consultar, se conserva (un archivo huérfano antes que una fila rota).
    const borrar =
      !enTransaccion ||
      (await d.db
        .withTenant(ctx, (tx) => leerMensajeBuzon(tx, t.clienteId, mensajeId))
        .then(
          (f) => f === null || f.contenidoRuta !== contenidoRuta,
          () => false,
        ));
    if (borrar)
      await Promise.all(
        escritas.map((ruta) =>
          d.storage.eliminar(ruta).catch(() => undefined),
        ),
      );
    // Sin la causa: el detalle de PostgreSQL puede repetir el nombre de un adjunto (D-10).
    if (esErrorDatosPg(e)) throw new ErrorDatos();
    throw e;
  }
  // H-023-1-2: lo que quedó en BD tras deduplicar por id.
  return {
    adjuntos: adjuntos.filter((a) => a.ruta !== null).length,
    omitidos: adjuntos.filter((a) => a.omitido !== null).length,
    marcoLeido: recibido.marcaLeido,
  };
}
