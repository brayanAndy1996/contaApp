/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 032 (T5, rojo): historial, detalle, reporte y «Verificar en SUNAT» de los envíos (R-2, R-6, R-8, P-8, P-9, P-11; CA-5, CA-6, CA-11,
// CA-12; plan 032 «Contratos: HTTP», D-4, D-5, D-7). Contrato, bajo `/clientes/:clienteId/periodos/:periodo/{compras|ventas}/envios`:
//  - `GET …/envios` (`clientes.ver`, cliente asignado; también archivado): 200 arreglo de `envioVistaSchema` del (cliente, periodo, libro) de la
//    ruta, el más reciente primero, con EXACTAMENTE las 15 claves del DTO y sin ruta de storage, SHA-256, estudio ni archivo. Vacío = `[]`.
//    `Cache-Control: no-store`.
//  - `GET …/envios/:envioId`: 200 `envioDetalleSchema` = vista + { errores: ≤ 200 { cod, mensaje, linea }, erroresOmitidos, hayReporte }.
//    `hayReporte` es verdadero solo si el reporte está en el almacenamiento del estudio (clave de D-10: `envios/{tenant}/{cliente}/{envioId}.zip`).
//  - `GET …/envios/:envioId/reporte` (`clientes.ver`): el ZIP del reporte como ADJUNTO (`application/zip`, `nosniff`, `no-store`); sin reporte
//    o con un id ajeno, mal formado o con intento de salirse de la ruta: 404 `no_encontrado` sin bytes.
//  - `POST …/envios/:envioId/verificar` (`sire.enviar`): solo `incierto`, `sin_respuesta` o `estado_desconocido` (D-7) → 202
//    `confirmarEnvioRespuestaSchema` { envioId, jobId } y encola `sire.ticket.consultar` `{ envioId }` (cola y canal `sire`, interactivo, a nombre
//    de quien pulsó, publicado en Redis); en cualquier otro estado 409 `estado_no_verificable` sin trabajo. El backend NO cambia el estado del
//    envío (lo hace el worker). Pulsar dos veces con el trabajo vivo devuelve el mismo `jobId` (008 D8).
//  - Un envío de otro cliente, periodo, libro o estudio, inexistente o con id mal formado: 404 `no_encontrado` (CA-12). Sin permiso: 403; cliente
//    no asignado: 404 antes que el permiso (012b D9); sin sesión 401.
// Rojo: el módulo `envios` aún no existe (T11): toda ruta responde 404 de ruta inexistente (y la siembra de `envio_sire` y de la bandera
// `tenant.escritura_sire` falla hasta la migración de T8).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  abrirEscenarioEnvios,
  cumple,
  ESTADOS_FINALES,
  PERIODO,
  rutaEnvios,
  type EscenarioEnvios,
  type EstadoEnvio,
} from "../../../test/soporte-envios.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

let S: EscenarioEnvios;
beforeAll(async () => {
  S = await abrirEscenarioEnvios();
});
afterAll(async () => {
  await S?.cerrar();
});

const enRedis = (tenantId: string, id: string) => S.v.b.redis.zscore(S.v.b.claves.pend("sire", tenantId), id) as Promise<string | null>;
const rechazo = (r: { status: number; body: any; text: string }, status: number, codigo: string) => {
  expect(r.status, r.text).toBe(status);
  expect(r.body).toEqual({ codigo });
};
const CLAVES_VISTA = [
  "actualizadoEn",
  "autor",
  "codEstadoSunat",
  "creadoEn",
  "creadoPor",
  "id",
  "libro",
  "nombreArchivo",
  "numTicket",
  "operacion",
  "periodo",
  "proximaConsulta",
  "sinCoincidenciaEn",
  "estado",
  "version",
].sort();
const ZIP_PK = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const tickets = (n: number) => `2026${String(n).padStart(10, "0")}`;
/** Fija `creado_en` a hace `minutos` minutos para que el orden del historial no dependa del reloj de la siembra. */
const hace = (id: string, minutos: number) => S.X.sql("update envio_sire set creado_en = now() - ($2::int * interval '1 minute') where id = $1", [id, minutos]);

describe("GET …/envios · historial del periodo y libro", () => {
  it("200 con un arreglo de envioVistaSchema, el más reciente primero, con las 15 claves exactas del DTO", async () => {
    const l = await S.listo();
    const a = await S.X.envio(S.E, l, { estado: "cancelado" });
    const b = await S.X.envio(S.E, l, { estado: "con_errores", numTicket: tickets(1), codEstadoSunat: "03" });
    const c = await S.X.envio(S.E, l, { estado: "en_proceso", numTicket: tickets(2), codEstadoSunat: "02", creadoPor: S.admin.id });
    await hace(a, 30);
    await hace(b, 20);
    await hace(c, 10);
    const r = await S.listar(S.dueno, l);
    expect(r.status, r.text).toBe(200);
    expect(r.headers["cache-control"]).toMatch(/no-store/);
    expect(Array.isArray(r.body)).toBe(true);
    expect(r.body.map((x: any) => x.id)).toEqual([c, b, a]);
    for (const x of r.body) {
      expect(cumple("envioVistaSchema", x), JSON.stringify(x)).toBe(true);
      expect(Object.keys(x).sort()).toEqual(CLAVES_VISTA);
    }
  });

  it("cada envío trae lo guardado: estado, ticket, código de SUNAT, nombre oficial, versión y autor", async () => {
    const l = await S.listo();
    const id = await S.X.envio(S.E, l, { estado: "en_proceso", numTicket: tickets(3), codEstadoSunat: "02", creadoPor: S.admin.id });
    const [x] = (await S.listar(S.dueno, l)).body;
    expect(x).toMatchObject({
      id,
      libro: "compras",
      periodo: PERIODO,
      operacion: "reemplazar",
      estado: "en_proceso",
      numTicket: tickets(3),
      codEstadoSunat: "02",
      nombreArchivo: l.version.nombreZip,
      version: 1,
      creadoPor: S.admin.id,
      proximaConsulta: null,
      sinCoincidenciaEn: null,
    });
    expect(x.autor.id).toBe(S.admin.id);
    expect(Number.isNaN(Date.parse(x.creadoEn))).toBe(false);
    expect(Number.isNaN(Date.parse(x.actualizadoEn))).toBe(false);
  });

  it("D-4: un incierto verificado sin coincidencia expone sinCoincidenciaEn; sin verificar, null", async () => {
    const verificado = await S.listo();
    await S.X.envio(S.E, verificado, { estado: "incierto", sinCoincidencia: true });
    const sinVerificar = await S.listo();
    await S.X.envio(S.E, sinVerificar, { estado: "incierto" });
    const a = (await S.listar(S.dueno, verificado)).body[0];
    const b = (await S.listar(S.dueno, sinVerificar)).body[0];
    expect(Number.isNaN(Date.parse(a.sinCoincidenciaEn))).toBe(false);
    expect(b.sinCoincidenciaEn).toBeNull();
    expect(a.numTicket).toBeNull();
  });

  it("un envío de aceptar o preliminar no tiene versión ni nombre de archivo (null)", async () => {
    const l = await S.listo({ estadoPeriodo: "enviado" });
    await S.X.envio(S.E, l, { operacion: "aceptar", estado: "sin_errores", numTicket: tickets(4), archivoId: null });
    const [x] = (await S.listar(S.dueno, l)).body;
    expect(x).toMatchObject({ operacion: "aceptar", version: null, nombreArchivo: null });
    expect(cumple("envioVistaSchema", x), JSON.stringify(x)).toBe(true);
  });

  it("solo los envíos de ESTE cliente, periodo y libro: los de otro libro, periodo o cliente no aparecen", async () => {
    const l = await S.listo();
    const ventas = await S.listo({ existente: l.c, libro: "ventas" });
    const otroPeriodo = await S.listo({ existente: l.c, periodo: "202609" });
    const otroCliente = await S.listo();
    const mio = await S.X.envio(S.E, l, { estado: "con_errores", numTicket: tickets(5) });
    for (const o of [ventas, otroPeriodo, otroCliente]) await S.X.envio(S.E, o, { estado: "en_proceso", numTicket: tickets(6) });
    expect((await S.listar(S.dueno, l)).body.map((x: any) => x.id)).toEqual([mio]);
  });

  it("sin envíos: 200 y arreglo vacío", async () => {
    const l = await S.listo();
    const r = await S.listar(S.dueno, l);
    expect(r.status, r.text).toBe(200);
    expect(r.body).toEqual([]);
  });

  it("nunca filtra la ruta del almacenamiento, el SHA-256 completo, el estudio ni el archivo (CA-11, CA-12)", async () => {
    const l = await S.listo();
    await S.X.envio(S.E, l, { estado: "en_proceso", numTicket: tickets(7) });
    const r = await S.listar(S.dueno, l);
    expect(r.text).not.toContain(l.version.ruta);
    expect(r.text).not.toContain(l.version.id);
    expect(r.text).not.toContain(S.E.tenantId);
    expect(r.text).not.toMatch(/[0-9a-f]{64}/);
    expect(r.text).not.toMatch(/sha256|archivoId|tenant/i);
  });

  it("CA-12 · lo ve quien tiene clientes.ver con el cliente asignado (contador, asistente, lectura) y también el Dueño y el Administrador", async () => {
    const l = await S.listo();
    await S.X.envio(S.E, l, { estado: "con_errores", numTicket: tickets(8) });
    for (const a of [S.dueno, S.admin, S.contador, S.asistente, S.lectura]) {
      const r = await S.listar(a, l);
      expect(r.status, `${a.rol}: ${r.text}`).toBe(200);
      expect(r.body).toHaveLength(1);
    }
  });

  it("CA-12 · sin el cliente asignado: 404; de otro estudio: 404; sin sesión: 401; cliente archivado: 200", async () => {
    const l = await S.listo();
    await S.X.envio(S.E, l, { estado: "con_errores", numTicket: tickets(9) });
    rechazo(await S.listar(S.asistenteAjeno, l), 404, "no_encontrado");
    rechazo(await S.listar(S.F.titular, l), 404, "no_encontrado");
    expect((await S.v.sinSesion("GET", rutaEnvios(l.c.id, PERIODO, "compras"))).status).toBe(401);
    const archivado = await S.listo({ cliente: { archivado: true } });
    expect((await S.listar(S.dueno, archivado)).status).toBe(200);
  });
});

describe("GET …/envios/:envioId · detalle con errores", () => {
  it("200 con la forma de envioDetalleSchema: la vista más errores, erroresOmitidos y hayReporte", async () => {
    const l = await S.listo();
    const id = await S.X.envio(S.E, l, { estado: "con_errores", numTicket: tickets(10), codEstadoSunat: "03" });
    await S.X.sql(
      `insert into envio_sire_error (tenant_id, envio_id, cod, mensaje, linea) values
         ($1, $2, '1026', 'Periodo no corresponde al archivo', 2), ($1, $2, '1139', 'Código de libro inválido', null)`,
      [S.E.tenantId, id],
    );
    const r = await S.detalle(S.contador, l, id);
    expect(r.status, r.text).toBe(200);
    expect(r.headers["cache-control"]).toMatch(/no-store/);
    expect(cumple("envioDetalleSchema", r.body), r.text).toBe(true);
    expect(Object.keys(r.body).sort()).toEqual([...CLAVES_VISTA, "errores", "erroresOmitidos", "hayReporte"].sort());
    expect(r.body).toMatchObject({ id, estado: "con_errores", numTicket: tickets(10), erroresOmitidos: 0, hayReporte: false });
    const ordenados = [...r.body.errores].sort((a: any, b: any) => a.cod.localeCompare(b.cod));
    expect(ordenados).toEqual([
      { cod: "1026", mensaje: "Periodo no corresponde al archivo", linea: 2 },
      { cod: "1139", mensaje: "Código de libro inválido", linea: null },
    ]);
  });

  it("R-8: hasta 200 errores (el tope de la BD) y ni uno más en la respuesta", async () => {
    const l = await S.listo();
    const id = await S.X.envio(S.E, l, { estado: "con_errores", numTicket: tickets(11), codEstadoSunat: "03" });
    await S.X.sembrarErrores(S.E, id, 200);
    const r = await S.detalle(S.dueno, l, id);
    expect(r.status, r.text).toBe(200);
    expect(r.body.errores).toHaveLength(200);
    expect(r.body.erroresOmitidos).toBe(0);
    expect(cumple("envioDetalleSchema", r.body)).toBe(true);
  });

  it("un envío rechazado muestra sus errores y no tiene ticket", async () => {
    const l = await S.listo();
    const id = await S.X.envio(S.E, l, { estado: "rechazado" });
    await S.X.sql(
      "insert into envio_sire_error (tenant_id, envio_id, cod, mensaje, linea) values ($1, $2, '1024', 'El archivo fue previamente enviado', null)",
      [S.E.tenantId, id],
    );
    const r = await S.detalle(S.dueno, l, id);
    expect(r.body).toMatchObject({ estado: "rechazado", numTicket: null });
    expect(r.body.errores).toEqual([{ cod: "1024", mensaje: "El archivo fue previamente enviado", linea: null }]);
  });

  it("P-8 · hayReporte es verdadero solo si el reporte está en el almacenamiento", async () => {
    const l = await S.listo();
    const id = await S.X.envio(S.E, l, { estado: "con_errores", numTicket: tickets(12), codEstadoSunat: "03" });
    expect((await S.detalle(S.dueno, l, id)).body.hayReporte).toBe(false);
    S.X.sembrarReporte(S.E, l.c.id, id, Buffer.concat([ZIP_PK, Buffer.from("reporte sintetico")]));
    expect((await S.detalle(S.dueno, l, id)).body.hayReporte).toBe(true);
  });

  it("el texto de SUNAT sale como dato JSON, sin cabeceras ni cuerpo crudo ni la ruta del reporte (R-8, CA-11)", async () => {
    const l = await S.listo();
    const id = await S.X.envio(S.E, l, { estado: "con_errores", numTicket: tickets(13), codEstadoSunat: "03" });
    await S.X.sql(
      "insert into envio_sire_error (tenant_id, envio_id, cod, mensaje, linea) values ($1, $2, '1001', $3, 1)",
      [S.E.tenantId, id, "<script>alert(1)</script> línea inválida"],
    );
    S.X.sembrarReporte(S.E, l.c.id, id, ZIP_PK);
    const r = await S.detalle(S.dueno, l, id);
    expect(String(r.headers["content-type"])).toMatch(/application\/json/);
    expect(r.body.errores[0].mensaje).toBe("<script>alert(1)</script> línea inválida");
    expect(r.text).not.toMatch(/reporte\.zip|envios\//);
    expect(r.text).not.toContain(S.E.tenantId);
  });

  it("CA-12 · un envío de otro cliente, periodo, libro o estudio, inexistente o mal formado: 404 no_encontrado", async () => {
    const l = await S.listo();
    const ventas = await S.listo({ existente: l.c, libro: "ventas" });
    const otroPeriodo = await S.listo({ existente: l.c, periodo: "202609" });
    const otroCliente = await S.listo();
    const f = await S.listoF();
    const ajenos = [
      await S.X.envio(S.E, ventas, { estado: "con_errores", numTicket: tickets(14) }),
      await S.X.envio(S.E, otroPeriodo, { estado: "con_errores", numTicket: tickets(15) }),
      await S.X.envio(S.E, otroCliente, { estado: "con_errores", numTicket: tickets(16) }),
      await S.X.envio(S.F, f, { estado: "con_errores", numTicket: tickets(17) }),
      randomUUID(),
      "no-es-uuid",
    ];
    for (const id of ajenos) rechazo(await S.detalle(S.dueno, l, id), 404, "no_encontrado");
  });

  it("sin el cliente asignado: 404; el Dueño de otro estudio: 404; sin sesión: 401", async () => {
    const l = await S.listo();
    const id = await S.X.envio(S.E, l, { estado: "con_errores", numTicket: tickets(18) });
    rechazo(await S.detalle(S.asistenteAjeno, l, id), 404, "no_encontrado");
    rechazo(await S.detalle(S.F.titular, l, id), 404, "no_encontrado");
    expect((await S.v.sinSesion("GET", `${rutaEnvios(l.c.id, PERIODO, "compras")}/${id}`)).status).toBe(401);
  });
});

describe("GET …/envios/:envioId/reporte · el reporte de errores como adjunto (P-8, D-10)", () => {
  const REPORTE = Buffer.concat([ZIP_PK, Buffer.from("reporte de errores sintetico")]);

  it("200 con los bytes guardados, application/zip, adjunto, nosniff y no-store", async () => {
    const l = await S.listo();
    const id = await S.X.envio(S.E, l, { estado: "con_errores", numTicket: tickets(20), codEstadoSunat: "03" });
    S.X.sembrarReporte(S.E, l.c.id, id, REPORTE);
    const r = await S.reporte(S.dueno, l, id);
    expect(r.status, r.texto.slice(0, 200)).toBe(200);
    expect(Buffer.compare(r.bytes, REPORTE)).toBe(0);
    expect(String(r.headers["content-type"])).toMatch(/^application\/zip/);
    expect(String(r.headers["content-disposition"])).toMatch(/^attachment; filename="[A-Za-z0-9._-]+\.zip"$/);
    expect(r.headers["x-content-type-options"]).toBe("nosniff");
    expect(r.headers["cache-control"]).toMatch(/no-store/);
  });

  it("lo descarga quien tiene clientes.ver con el cliente asignado (lectura incluido)", async () => {
    const l = await S.listo();
    const id = await S.X.envio(S.E, l, { estado: "con_errores", numTicket: tickets(21), codEstadoSunat: "03" });
    S.X.sembrarReporte(S.E, l.c.id, id, REPORTE);
    for (const a of [S.contador, S.asistente, S.lectura]) {
      const r = await S.reporte(a, l, id);
      expect(r.status, `${a.rol}: ${r.texto.slice(0, 100)}`).toBe(200);
    }
  });

  it("sin reporte guardado: 404 no_encontrado y sin bytes", async () => {
    const l = await S.listo();
    const id = await S.X.envio(S.E, l, { estado: "con_errores", numTicket: tickets(22), codEstadoSunat: "03" });
    const r = await S.reporte(S.dueno, l, id);
    expect(r.status).toBe(404);
    expect(r.json).toEqual({ codigo: "no_encontrado" });
  });

  it("CA-12 · el reporte de un envío de otro cliente, libro o estudio, inexistente o con intento de salirse de la ruta: 404", async () => {
    const l = await S.listo();
    const otroCliente = await S.listo();
    const ventas = await S.listo({ existente: l.c, libro: "ventas" });
    const f = await S.listoF();
    const ajenos = [
      await S.X.envio(S.E, otroCliente, { estado: "con_errores", numTicket: tickets(23) }),
      await S.X.envio(S.E, ventas, { estado: "con_errores", numTicket: tickets(24) }),
      await S.X.envio(S.F, f, { estado: "con_errores", numTicket: tickets(25) }),
    ];
    S.X.sembrarReporte(S.E, otroCliente.c.id, ajenos[0]!, REPORTE);
    S.X.sembrarReporte(S.E, ventas.c.id, ajenos[1]!, REPORTE);
    S.X.sembrarReporte(S.F, f.c.id, ajenos[2]!, REPORTE);
    for (const id of [...ajenos, randomUUID(), "no-es-uuid", "..%2F..%2F..%2Fetc%2Fpasswd", "%2e%2e%2f%2e%2e"]) {
      const r = await S.reporte(S.dueno, l, id);
      expect(r.status, id).toBe(404);
      expect(r.json).toEqual({ codigo: "no_encontrado" });
      expect(r.bytes.length).toBeLessThan(100);
    }
  });

  it("sin el cliente asignado: 404; de otro estudio: 404; sin sesión: 401", async () => {
    const l = await S.listo();
    const id = await S.X.envio(S.E, l, { estado: "con_errores", numTicket: tickets(26) });
    S.X.sembrarReporte(S.E, l.c.id, id, REPORTE);
    expect((await S.reporte(S.asistenteAjeno, l, id)).status).toBe(404);
    expect((await S.reporte(S.F.titular, l, id)).status).toBe(404);
    expect((await S.v.sinSesion("GET", `${rutaEnvios(l.c.id, PERIODO, "compras")}/${id}/reporte`)).status).toBe(401);
  });
});

describe("POST …/envios/:envioId/verificar · «Verificar en SUNAT» (CA-5, D-7)", () => {
  it.each(["incierto", "sin_respuesta", "estado_desconocido"] as const)("%s: 202 { envioId, jobId } y encola sire.ticket.consultar con { envioId }", async (estado) => {
    const l = await S.listo();
    const id = await S.X.envio(S.E, l, { estado, numTicket: estado === "incierto" ? null : tickets(30) });
    const r = await S.verificar(S.dueno, l, id);
    expect(r.status, r.text).toBe(202);
    expect(cumple("confirmarEnvioRespuestaSchema", r.body), r.text).toBe(true);
    expect(r.body.envioId).toBe(id);
    expect(Object.keys(r.body).sort()).toEqual(["envioId", "jobId"]);
    expect(r.headers["cache-control"]).toMatch(/no-store/);
    const trabajos = await S.X.trabajos(l.c.id);
    expect(trabajos).toHaveLength(1);
    expect(trabajos[0]).toMatchObject({
      id: r.body.jobId,
      tenant_id: S.E.tenantId,
      cliente_id: l.c.id,
      tipo: "sire.ticket.consultar",
      cola: "sire",
      canal: "sire",
      prioridad: "interactivo",
      estado: "en_cola",
      creado_por: S.dueno.id,
      ruc: l.c.ruc,
    });
    expect(trabajos[0].parametros).toEqual({ envioId: id });
    expect(await enRedis(S.E.tenantId, r.body.jobId)).not.toBeNull();
  });

  it("el backend no cambia el estado del envío ni lo toca: eso lo hace el worker (D-3)", async () => {
    const l = await S.listo();
    const id = await S.X.envio(S.E, l, { estado: "incierto" });
    const antes = await S.X.filaEnvio(id);
    expect((await S.verificar(S.dueno, l, id)).status).toBe(202);
    expect(await S.X.filaEnvio(id)).toEqual(antes);
  });

  it("dos pulsaciones con el trabajo vivo devuelven el mismo jobId y dejan un solo trabajo (008 D8), también a la vez", async () => {
    const l = await S.listo();
    const id = await S.X.envio(S.E, l, { estado: "sin_respuesta", numTicket: tickets(31) });
    const [a, b] = [await S.verificar(S.dueno, l, id), await S.verificar(S.dueno, l, id)];
    expect([a.status, b.status]).toEqual([202, 202]);
    expect(b.body.jobId).toBe(a.body.jobId);
    expect(await S.X.trabajos(l.c.id)).toHaveLength(1);

    const l2 = await S.listo();
    const id2 = await S.X.envio(S.E, l2, { estado: "incierto" });
    const rs = await Promise.all([S.verificar(S.dueno, l2, id2), S.verificar(S.admin, l2, id2)]);
    expect(rs.map((r) => r.status)).toEqual([202, 202]);
    expect(rs[1]!.body.jobId).toBe(rs[0]!.body.jobId);
    expect(await S.X.trabajos(l2.c.id)).toHaveLength(1);
  });

  const NO_VERIFICABLES: EstadoEnvio[] = ["pendiente", "subiendo", "en_proceso", ...ESTADOS_FINALES];
  it.each(NO_VERIFICABLES)("%s: 409 estado_no_verificable y no se encola nada", async (estado) => {
    const l = await S.listo();
    const id = await S.X.envio(S.E, l, { estado, numTicket: ["pendiente", "subiendo"].includes(estado) ? null : tickets(32) });
    rechazo(await S.verificar(S.dueno, l, id), 409, "estado_no_verificable");
    expect(await S.X.trabajos(l.c.id)).toEqual([]);
  });

  it.each(["contador", "asistente", "lectura"] as const)("%s (asignado) recibe 403 permiso_denegado y no se encola nada", async (rol) => {
    const l = await S.listo();
    const id = await S.X.envio(S.E, l, { estado: "incierto" });
    rechazo(await S.verificar(S[rol], l, id), 403, "permiso_denegado");
    expect(await S.X.trabajos(l.c.id)).toEqual([]);
  });

  it("CA-12 · envío de otro cliente, periodo, libro o estudio, inexistente o mal formado: 404; sin cliente asignado: 404; sin sesión: 401", async () => {
    const l = await S.listo();
    const otroCliente = await S.listo();
    const ventas = await S.listo({ existente: l.c, libro: "ventas" });
    const f = await S.listoF();
    const ajenos = [
      await S.X.envio(S.E, otroCliente, { estado: "incierto" }),
      await S.X.envio(S.E, ventas, { estado: "incierto" }),
      await S.X.envio(S.F, f, { estado: "incierto" }),
      randomUUID(),
      "no-es-uuid",
    ];
    for (const id of ajenos) rechazo(await S.verificar(S.dueno, l, id), 404, "no_encontrado");
    const mio = await S.X.envio(S.E, l, { estado: "incierto" });
    rechazo(await S.verificar(S.asistenteAjeno, l, mio), 404, "no_encontrado");
    rechazo(await S.verificar(S.F.titular, l, mio), 404, "no_encontrado");
    expect((await S.v.sinSesion("POST", `${rutaEnvios(l.c.id, PERIODO, "compras")}/${mio}/verificar`, {})).status).toBe(401);
    for (const x of [l, otroCliente, ventas]) expect(await S.X.trabajos(x.c.id)).toEqual([]);
    expect(await S.X.trabajos(f.c.id)).toEqual([]);
  });

  it("el trabajo de «verificar» no lleva SHA-256, nombre de archivo ni ruta: solo { envioId } (CA-11)", async () => {
    const l = await S.listo();
    const id = await S.X.envio(S.E, l, { estado: "incierto" });
    await S.verificar(S.dueno, l, id);
    const t = (await S.X.trabajos(l.c.id))[0];
    expect(JSON.stringify(t.parametros)).not.toContain(l.version.sha256Zip);
    expect(JSON.stringify(t.parametros)).not.toContain(l.version.nombreZip);
    expect(Object.keys(t.parametros)).toEqual(["envioId"]);
  });
});
