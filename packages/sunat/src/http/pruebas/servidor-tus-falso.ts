/**
 * Servidor TUS 1.0 FALSO para las pruebas de la escritura al SIRE (spec 032, T1). Solo pruebas: nunca se importa desde
 * producción. `node:http` en 127.0.0.1 (puerto efímero); no sale a internet ni duerme. Modelo: `servidor-sire-falso.ts` (041).
 * A diferencia de aquél, guarda el cuerpo de cada petición como BYTES (el ZIP debe poder compararse byte a byte).
 *
 * ── Arranque ─────────────────────────────────────────────────────────────────────────────────────────────────
 *   const tus = await iniciarServidorTusFalso();
 *   tus.origen                      // "http://127.0.0.1:PUERTO" (sin barra final)
 *   tus.urlSubida("abc")            // `${origen}${RUTA_UPLOAD_TUS}/abc`: una `Location` válida del MISMO host
 *   await tus.cerrar();             // en `afterEach`; destruye lo que siga colgado
 *
 * ── Comportamiento por defecto (protocolo TUS 1.0, solo núcleo + creación) ──────────────────────────────────
 *   POST  {RUTA_UPLOAD_TUS}        exige `Tus-Resumable: 1.0.0` (si no, 412), `Upload-Length` entero ≥ 0 y `Upload-Metadata`
 *                                  (si no, 400). Responde 201 con `Location` absoluta del mismo host y `Tus-Resumable`.
 *   PATCH {RUTA_UPLOAD_TUS}/{id}   exige `Tus-Resumable`, `Content-Type: application/offset+octet-stream` (415) y
 *                                  `Upload-Offset` igual al offset guardado (409); el cuerpo debe medir `Upload-Length` (400);
 *                                  id desconocido → 404. Responde 200 `{"numTicket": ticket}` y `Upload-Offset`.
 *   HEAD  {RUTA_UPLOAD_TUS}/{id}   200 con `Upload-Offset` y `Upload-Length` (404 si el id no existe).
 *   Cualquier otra ruta/método → 404 y queda en `sinGuion`.
 *
 * ── Programar respuestas (cortes, 4xx/5xx, Location hostil) ──────────────────────────────────────────────────
 *   tus.programar({ ticket?: "…", creacion?: GuionTus[], parche?: GuionTus[], head?: GuionTus[] })
 *   Cada lista se consume EN ORDEN, una respuesta por petición de esa fase, y la ÚLTIMA se repite. Una respuesta programada
 *   REEMPLAZA por completo la lógica por defecto de esa petición (sin validaciones TUS). Sin lista (o agotada la fase sin
 *   programa) rige el comportamiento por defecto. `reiniciar()` vacía log, programa y subidas.
 *
 *   interface RespuestaTus {
 *     estado?: number;                       // por defecto 200
 *     json?: unknown;  texto?: string;       // cuerpo
 *     cabeceras?: Record<string,string>;     // p. ej. { location: tus.urlSubida("x"), "tus-resumable": "1.0.0" }
 *     hasta?: Promise<void>;                 // retiene la respuesta (sin dormir)
 *     colgar?: true;                         // nunca responde
 *     cortar?: true;                         // lee TODA la petición y destruye el socket sin responder
 *     cortarTrasBytes?: number;              // destruye el socket en cuanto llegaron ≥ N bytes del cuerpo (corte A MITAD de la subida)
 *   }
 *
 * ── Log ──────────────────────────────────────────────────────────────────────────────────────────────────────
 *   tus.peticiones / tus.creaciones (con `metadatos` decodificados, en orden de llegada) / tus.parches / tus.heads / tus.sinGuion
 *   Guarda lo que el cliente ENVIÓ (incluido `authorization`): úsalo solo con canarios sintéticos y nunca lo imprimas.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo, Socket } from "node:net";

/** Ruta de creación de la subida de la propuesta (`…/rvierce/receptorpropuesta/web/propuesta/upload`). */
export const RUTA_UPLOAD_TUS = "/v1/contribuyente/migeigv/libros/rvierce/receptorpropuesta/web/propuesta/upload";
export const TICKET_TUS_POR_DEFECTO = "202610000099";

export interface PeticionTus {
  n: number;
  metodo: string;
  ruta: string;
  /** Nombres en minúsculas. */
  cabeceras: Record<string, string>;
  /** Bytes crudos del cuerpo (los recibidos si el corte fue a mitad). */
  cuerpo: Buffer;
}

export interface MetadatoTus {
  clave: string;
  /** El texto base64 tal como llegó. */
  base64: string;
  /** El valor decodificado (UTF-8). */
  valor: string;
}

export interface CreacionTus extends PeticionTus {
  /** `Upload-Metadata` partido por comas, en el orden en que llegó. */
  metadatos: MetadatoTus[];
}

export interface RespuestaTus {
  estado?: number;
  json?: unknown;
  texto?: string;
  cabeceras?: Record<string, string>;
  hasta?: Promise<void>;
  colgar?: true;
  cortar?: true;
  cortarTrasBytes?: number;
}

export type GuionTus = RespuestaTus | ((peticion: PeticionTus) => RespuestaTus | Promise<RespuestaTus>);

export interface ProgramaTus {
  ticket?: string;
  creacion?: GuionTus[];
  parche?: GuionTus[];
  head?: GuionTus[];
}

export interface ServidorTusFalso {
  readonly origen: string;
  readonly peticiones: readonly PeticionTus[];
  readonly creaciones: readonly CreacionTus[];
  readonly parches: readonly PeticionTus[];
  readonly heads: readonly PeticionTus[];
  readonly sinGuion: readonly PeticionTus[];
  urlSubida(id?: string): string;
  programar(programa: ProgramaTus): void;
  reiniciar(): void;
  cerrar(): Promise<void>;
}

type Fase = "creacion" | "parche" | "head";

interface Cola {
  respuestas: GuionTus[];
  usadas: number;
}

const TOPE_CUERPO = 64 * 1_048_576;

function aCabeceras(req: IncomingMessage): Record<string, string> {
  const r: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.headers)) {
    if (v !== undefined) r[k.toLowerCase()] = Array.isArray(v) ? v.join(", ") : v;
  }
  return r;
}

async function leer(req: IncomingMessage, corteEn?: number): Promise<{ cuerpo: Buffer; cortado: boolean }> {
  const trozos: Buffer[] = [];
  let total = 0;
  try {
    for await (const t of req) {
      const b = Buffer.isBuffer(t) ? t : Buffer.from(t as string);
      if (total < TOPE_CUERPO) trozos.push(b);
      total += b.length;
      if (corteEn !== undefined && total >= corteEn) {
        req.socket.destroy();
        return { cuerpo: Buffer.concat(trozos), cortado: true };
      }
    }
  } catch {
    return { cuerpo: Buffer.concat(trozos), cortado: true };
  }
  return { cuerpo: Buffer.concat(trozos), cortado: false };
}

function decodificarMetadatos(cabecera: string | undefined): MetadatoTus[] {
  if (cabecera === undefined || cabecera.trim() === "") return [];
  return cabecera.split(",").map((par) => {
    const [clave = "", base64 = ""] = par.trim().split(/\s+/, 2);
    return { clave, base64, valor: Buffer.from(base64, "base64").toString("utf8") };
  });
}

function escribir(res: ServerResponse, r: RespuestaTus): void {
  const cabeceras: Record<string, string> = { ...(r.cabeceras ?? {}) };
  let cuerpo: Buffer | undefined;
  if (r.json !== undefined) {
    cuerpo = Buffer.from(JSON.stringify(r.json), "utf8");
    cabeceras["content-type"] ??= "application/json";
  } else if (r.texto !== undefined) {
    cuerpo = Buffer.from(r.texto, "utf8");
    cabeceras["content-type"] ??= "text/plain; charset=utf-8";
  }
  if (cuerpo !== undefined) cabeceras["content-length"] = String(cuerpo.length);
  res.writeHead(r.estado ?? 200, cabeceras);
  res.end(cuerpo);
}

export async function iniciarServidorTusFalso(): Promise<ServidorTusFalso> {
  const peticiones: PeticionTus[] = [];
  const creaciones: CreacionTus[] = [];
  const parches: PeticionTus[] = [];
  const heads: PeticionTus[] = [];
  const sinGuion: PeticionTus[] = [];
  const subidas = new Map<string, { longitud: number; offset: number }>();
  const sockets = new Set<Socket>();
  let colas: Record<Fase, Cola> = nuevasColas();
  let ticket = TICKET_TUS_POR_DEFECTO;
  let contador = 0;
  let origen = "";

  function nuevasColas(): Record<Fase, Cola> {
    return {
      creacion: { respuestas: [], usadas: 0 },
      parche: { respuestas: [], usadas: 0 },
      head: { respuestas: [], usadas: 0 },
    };
  }

  function siguiente(fase: Fase): GuionTus | undefined {
    const c = colas[fase];
    if (c.respuestas.length === 0) return undefined;
    const i = Math.min(c.usadas, c.respuestas.length - 1);
    c.usadas += 1;
    return c.respuestas[i];
  }

  function clasificar(metodo: string, ruta: string): Fase | null {
    if (metodo === "POST" && ruta === RUTA_UPLOAD_TUS) return "creacion";
    if (ruta.startsWith(`${RUTA_UPLOAD_TUS}/`)) {
      if (metodo === "PATCH") return "parche";
      if (metodo === "HEAD") return "head";
    }
    return null;
  }

  function porDefecto(fase: Fase, p: PeticionTus): RespuestaTus {
    const h = p.cabeceras;
    if (h["tus-resumable"] !== "1.0.0") return { estado: 412, cabeceras: { "tus-version": "1.0.0" } };
    if (fase === "creacion") {
      const longitud = h["upload-length"];
      if (longitud === undefined || !/^\d+$/.test(longitud)) return { estado: 400, json: { error: "upload-length" } };
      if (h["upload-metadata"] === undefined) return { estado: 400, json: { error: "upload-metadata" } };
      contador += 1;
      const id = `subida-${contador}`;
      subidas.set(id, { longitud: Number(longitud), offset: 0 });
      return { estado: 201, cabeceras: { location: `${origen}${RUTA_UPLOAD_TUS}/${id}`, "tus-resumable": "1.0.0" } };
    }
    const id = p.ruta.slice(RUTA_UPLOAD_TUS.length + 1);
    const s = subidas.get(id);
    if (s === undefined) return { estado: 404 };
    if (fase === "head") {
      return {
        estado: 200,
        cabeceras: {
          "upload-offset": String(s.offset),
          "upload-length": String(s.longitud),
          "tus-resumable": "1.0.0",
          "cache-control": "no-store",
        },
      };
    }
    if ((h["content-type"] ?? "").toLowerCase() !== "application/offset+octet-stream") return { estado: 415 };
    if (h["upload-offset"] !== String(s.offset)) return { estado: 409 };
    if (p.cuerpo.length !== s.longitud) return { estado: 400, json: { error: "longitud" } };
    s.offset += p.cuerpo.length;
    return {
      estado: 200,
      json: { numTicket: ticket },
      cabeceras: { "upload-offset": String(s.offset), "tus-resumable": "1.0.0" },
    };
  }

  async function manejar(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const metodo = (req.method ?? "GET").toUpperCase();
    const ruta = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    const fase = clasificar(metodo, ruta);
    const elegida = fase === null ? undefined : siguiente(fase);
    const corteEn = typeof elegida === "object" ? elegida.cortarTrasBytes : undefined;

    const { cuerpo, cortado } = await leer(req, corteEn);
    const peticion: PeticionTus = { n: peticiones.length + 1, metodo, ruta, cabeceras: aCabeceras(req), cuerpo };
    peticiones.push(peticion);
    if (fase === "creacion") {
      creaciones.push({ ...peticion, metadatos: decodificarMetadatos(peticion.cabeceras["upload-metadata"]) });
    } else if (fase === "parche") parches.push(peticion);
    else if (fase === "head") heads.push(peticion);
    if (cortado) return;

    if (fase === null) {
      sinGuion.push(peticion);
      escribir(res, { estado: 404, json: { error: "sin_ruta" } });
      return;
    }
    const respuesta = elegida === undefined ? porDefecto(fase, peticion) : typeof elegida === "function" ? await elegida(peticion) : elegida;
    if (respuesta.cortar === true) {
      req.socket.destroy();
      return;
    }
    if (respuesta.colgar === true) return; // `cerrar()` destruye el socket
    if (respuesta.hasta !== undefined) await respuesta.hasta;
    if (req.socket.destroyed || res.destroyed) return;
    escribir(res, respuesta);
  }

  const servidor: Server = createServer((req, res) => {
    void manejar(req, res).catch(() => {
      if (!res.destroyed) res.destroy();
    });
  });
  servidor.on("connection", (s) => {
    sockets.add(s);
    s.on("close", () => sockets.delete(s));
  });
  await new Promise<void>((resolver, rechazar) => {
    servidor.once("error", rechazar);
    servidor.listen(0, "127.0.0.1", () => resolver());
  });
  origen = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;

  return {
    origen,
    peticiones,
    creaciones,
    parches,
    heads,
    sinGuion,
    urlSubida: (id = "subida-externa") => `${origen}${RUTA_UPLOAD_TUS}/${id}`,
    programar(programa) {
      if (programa.ticket !== undefined) ticket = programa.ticket;
      for (const fase of ["creacion", "parche", "head"] as const) {
        const lista = programa[fase];
        if (lista !== undefined) colas[fase] = { respuestas: lista, usadas: 0 };
      }
    },
    reiniciar() {
      peticiones.length = 0;
      creaciones.length = 0;
      parches.length = 0;
      heads.length = 0;
      sinGuion.length = 0;
      subidas.clear();
      colas = nuevasColas();
      ticket = TICKET_TUS_POR_DEFECTO;
      contador = 0;
    },
    async cerrar() {
      for (const s of sockets) s.destroy();
      await new Promise<void>((resolver) => servidor.close(() => resolver()));
    },
  };
}
