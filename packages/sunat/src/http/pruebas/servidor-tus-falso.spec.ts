import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { leerMetadatosTus } from "./ayudas-escritura.js";
import { RUTA_UPLOAD_TUS, TICKET_TUS_POR_DEFECTO, iniciarServidorTusFalso, type ServidorTusFalso } from "./servidor-tus-falso.js";

// El doble de pruebas del servidor TUS (spec 032, T1) tiene que ser fiel al protocolo: si no, las pruebas del cliente
// pasarían o fallarían por culpa del doble. Esta suite está en verde desde T1.
let srv: ServidorTusFalso;
beforeEach(async () => {
  srv = await iniciarServidorTusFalso();
});
afterEach(async () => {
  await srv.cerrar();
});

const META = "filename " + Buffer.from("a.zip").toString("base64") + ",numRuc " + Buffer.from("20700000002").toString("base64");

async function crear(extra: Record<string, string> = {}, longitud = 5): Promise<Response> {
  return fetch(`${srv.origen}${RUTA_UPLOAD_TUS}`, {
    method: "POST",
    headers: { "tus-resumable": "1.0.0", "upload-length": String(longitud), "upload-metadata": META, ...extra },
  });
}

describe("servidor TUS falso", () => {
  it("creación válida: 201, Location del mismo host y metadatos decodificados en orden", async () => {
    const r = await crear();
    expect(r.status).toBe(201);
    expect(r.headers.get("location")?.startsWith(`${srv.origen}${RUTA_UPLOAD_TUS}/`)).toBe(true);
    expect(srv.creaciones[0]!.metadatos.map((m) => [m.clave, m.valor])).toEqual([
      ["filename", "a.zip"],
      ["numRuc", "20700000002"],
    ]);
    expect(leerMetadatosTus(srv.creaciones[0]!.cabeceras["upload-metadata"]!)).toEqual([
      ["filename", "a.zip"],
      ["numRuc", "20700000002"],
    ]);
  });

  it("sin Tus-Resumable → 412; sin Upload-Length → 400; sin Upload-Metadata → 400", async () => {
    expect((await crear({ "tus-resumable": "0.2.2" })).status).toBe(412);
    const sinLongitud = await fetch(`${srv.origen}${RUTA_UPLOAD_TUS}`, { method: "POST", headers: { "tus-resumable": "1.0.0", "upload-metadata": META } });
    expect(sinLongitud.status).toBe(400);
    const sinMeta = await fetch(`${srv.origen}${RUTA_UPLOAD_TUS}`, { method: "POST", headers: { "tus-resumable": "1.0.0", "upload-length": "5" } });
    expect(sinMeta.status).toBe(400);
  });

  it("PATCH válido guarda los bytes crudos y responde con el ticket; HEAD informa el offset", async () => {
    const loc = (await crear()).headers.get("location")!;
    const cuerpo = Uint8Array.from([0, 1, 2, 250, 255]);
    const r = await fetch(loc, {
      method: "PATCH",
      headers: { "tus-resumable": "1.0.0", "content-type": "application/offset+octet-stream", "upload-offset": "0" },
      body: cuerpo,
    });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ numTicket: TICKET_TUS_POR_DEFECTO });
    expect(Buffer.compare(srv.parches[0]!.cuerpo, Buffer.from(cuerpo))).toBe(0);
    const h = await fetch(loc, { method: "HEAD", headers: { "tus-resumable": "1.0.0" } });
    expect(h.headers.get("upload-offset")).toBe("5");
    expect(h.headers.get("upload-length")).toBe("5");
  });

  it("PATCH con tipo, offset o longitud erróneos → 415, 409, 400; subida desconocida → 404", async () => {
    const loc = (await crear()).headers.get("location")!;
    const base = { "tus-resumable": "1.0.0", "content-type": "application/offset+octet-stream", "upload-offset": "0" };
    const cuerpo = Uint8Array.from([1, 2, 3, 4, 5]);
    expect((await fetch(loc, { method: "PATCH", headers: { ...base, "content-type": "application/zip" }, body: cuerpo })).status).toBe(415);
    expect((await fetch(loc, { method: "PATCH", headers: { ...base, "upload-offset": "3" }, body: cuerpo })).status).toBe(409);
    expect((await fetch(loc, { method: "PATCH", headers: base, body: Uint8Array.from([1, 2]) })).status).toBe(400);
    expect((await fetch(srv.urlSubida("no-existe"), { method: "PATCH", headers: base, body: cuerpo })).status).toBe(404);
  });

  it("programar: la respuesta programada reemplaza la lógica por defecto y la última se repite", async () => {
    srv.programar({ creacion: [{ estado: 503 }, { estado: 201, cabeceras: { location: srv.urlSubida("x") } }] });
    expect((await crear()).status).toBe(503);
    expect((await crear({ "tus-resumable": "basura" })).status).toBe(201);
    expect((await crear()).status).toBe(201);
  });

  it("cortar y cortarTrasBytes destruyen el socket (el cliente ve un error de red) y el log guarda lo recibido", async () => {
    const loc = (await crear({}, 2_000_000)).headers.get("location")!;
    srv.programar({ parche: [{ cortarTrasBytes: 100 }] });
    await expect(
      fetch(loc, {
        method: "PATCH",
        headers: { "tus-resumable": "1.0.0", "content-type": "application/offset+octet-stream", "upload-offset": "0" },
        body: new Uint8Array(2_000_000),
      }),
    ).rejects.toThrow();
    expect(srv.parches[0]!.cuerpo.length).toBeGreaterThanOrEqual(100);
    expect(srv.parches[0]!.cuerpo.length).toBeLessThan(2_000_000);
  });

  it("rutas fuera del protocolo → 404 y quedan en sinGuion", async () => {
    const r = await fetch(`${srv.origen}/otra`, { method: "GET" });
    expect(r.status).toBe(404);
    expect(srv.sinGuion).toHaveLength(1);
  });

  it("reiniciar vacía el log, el programa y las subidas", async () => {
    srv.programar({ creacion: [{ estado: 500 }], ticket: "T" });
    await crear();
    srv.reiniciar();
    expect(srv.peticiones).toHaveLength(0);
    expect((await crear()).status).toBe(201);
  });
});
