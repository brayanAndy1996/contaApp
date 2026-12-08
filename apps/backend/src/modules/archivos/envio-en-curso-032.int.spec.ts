// Spec 032 (T5, rojo): R-7 en archivos. Con un envío NO final (P-11: pendiente, subiendo, en_proceso, incierto, sin_respuesta,
// estado_desconocido) del (cliente, periodo, libro), `POST /clientes/:clienteId/periodos/:periodo/{compras|ventas}/archivos` (generar otra
// versión, 012b) es 409 `{ codigo: "envio_en_curso" }`: no encola `archivo.generar` ni cambia nada. Contrato (spec 032 R-7, CA-8; plan
// «Archivos» y D-2):
//  - Orden de las comprobaciones de 012b con un paso nuevo: 403 → 400 → 409 `cliente_archivado` → 409 `envio_en_curso` (NUEVO) → 409
//    `estado_invalido` → … El periodo de un envío en curso siempre está `generado`, así que `estado_invalido` taparía el motivo real: por eso
//    `envio_en_curso` va antes. Con un envío final, o sin envío, el resto del orden queda como hasta hoy (p. ej. `estado_invalido`).
//  - El envío de otro libro, periodo o cliente no bloquea. La versión nueva que el worker inserte con un envío en curso la rechaza el trigger
//    de BD (D-2: lo prueba T2); aquí solo el 409 del backend.
// Rojo: la siembra de `envio_sire` y de la bandera falla hasta T8 y el 409 de R-7 llega con T11.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  abrirEscenarioEnvios,
  ESTADOS_FINALES,
  ESTADOS_NO_FINALES,
  rutaArchivos,
  type EscenarioEnvios,
  type Libro,
  type Listo,
} from "../../../test/soporte-envios.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

let S: EscenarioEnvios;
beforeAll(async () => {
  S = await abrirEscenarioEnvios();
});
afterAll(async () => {
  await S?.cerrar();
});

/** Cuerpo de generar con una huella cualquiera: `envio_en_curso` va antes de `estado_invalido` y de `resumen_cambiado`. */
const CUERPO = { estadoVisto: "revisado", huella: "f".repeat(64) };
const generar = (l: Pick<Listo, "c" | "periodo">, libro: Libro, cuerpo: unknown = CUERPO) =>
  S.v.llamar(S.contador, "POST", rutaArchivos(l.c.id, l.periodo, libro), cuerpo);
const conTicket = (estado: string) => (["pendiente", "subiendo", "incierto"].includes(estado) ? null : "20260000012345");
/** Nada se encoló ni se agregó una versión. */
async function sinEfectos(l: Listo, versiones: number): Promise<void> {
  expect(await S.A.sql("select 1 from job_registro where cliente_id = $1 and tipo = 'archivo.generar' and estado <> 'completado'", [l.c.id])).toEqual([]);
  expect(await S.A.versionesBd(l.c.id)).toHaveLength(versiones);
  expect(await S.X.estadoPeriodo(l)).toBe("generado");
}

describe.each(["compras", "ventas"] as const)("R-7 · generar el archivo de %s mientras hay un envío no final", (libro) => {
  it.each(ESTADOS_NO_FINALES)("con un envío %s: 409 envio_en_curso, sin trabajo ni versión nueva", async (estado) => {
    const l = await S.listo({ libro });
    await S.X.envio(S.E, l, { estado, numTicket: conTicket(estado) });
    const r = await generar(l, libro);
    expect(r.status, r.text).toBe(409);
    expect(r.body).toEqual({ codigo: "envio_en_curso" });
    await sinEfectos(l, 1);
  });

  it.each(ESTADOS_FINALES)("con un envío %s (final): ya no es envio_en_curso (sigue el orden de 012b: periodo generado = estado_invalido)", async (estado) => {
    const l = await S.listo({ libro });
    await S.X.envio(S.E, l, { estado, numTicket: estado === "sin_errores" || estado === "con_errores" ? "20260000012345" : null });
    const r = await generar(l, libro);
    expect(r.status, r.text).toBe(409);
    expect(r.body).toEqual({ codigo: "estado_invalido" });
    await sinEfectos(l, 1);
  });

  it("un incierto ya verificado sin coincidencia (D-4) sigue siendo envío en curso (P-11): 409 envio_en_curso", async () => {
    const l = await S.listo({ libro });
    await S.X.envio(S.E, l, { estado: "incierto", sinCoincidencia: true });
    const r = await generar(l, libro);
    expect(r.status, r.text).toBe(409);
    expect(r.body).toEqual({ codigo: "envio_en_curso" });
  });

  it("un envío no final del otro libro, de otro periodo o de otro cliente no bloquea", async () => {
    const l = await S.listo({ libro });
    const otroLibro: Libro = libro === "compras" ? "ventas" : "compras";
    const delOtroLibro = await S.listo({ existente: l.c, libro: otroLibro });
    const otroPeriodo = await S.listo({ existente: l.c, libro, periodo: "202609" });
    const otroCliente = await S.listo({ libro });
    await S.X.envio(S.E, delOtroLibro, { estado: "en_proceso", numTicket: "20260000000001" });
    await S.X.envio(S.E, otroPeriodo, { estado: "en_proceso", numTicket: "20260000000002" });
    await S.X.envio(S.E, otroCliente, { estado: "en_proceso", numTicket: "20260000000003" });
    const r = await generar(l, libro);
    expect(r.body).toEqual({ codigo: "estado_invalido" }); // el periodo está generado; no es envio_en_curso
  });

  it("antes de envio_en_curso van el permiso (403), el cuerpo (400) y el cliente archivado (409 cliente_archivado)", async () => {
    const l = await S.listo({ libro });
    await S.X.envio(S.E, l, { estado: "en_proceso", numTicket: "20260000012345" });
    const asistente = await S.v.llamar(S.asistente, "POST", rutaArchivos(l.c.id, l.periodo, libro), CUERPO);
    expect(asistente.status, asistente.text).toBe(403);
    expect(asistente.body).toEqual({ codigo: "permiso_denegado" });
    const malo = await generar(l, libro, { estadoVisto: "revisado" });
    expect(malo.status, malo.text).toBe(400);
    expect(malo.body).toEqual({ codigo: "solicitud_invalida" });
    const archivado = await S.listo({ libro, cliente: { archivado: true } });
    await S.X.envio(S.E, archivado, { estado: "en_proceso", numTicket: "20260000012346" });
    const r = await generar(archivado, libro);
    expect(r.body).toEqual({ codigo: "cliente_archivado" });
  });

  it("con el envío en curso, el previo sigue siendo de solo lectura (200) y no cambia nada", async () => {
    const l = await S.listo({ libro });
    await S.X.envio(S.E, l, { estado: "en_proceso", numTicket: "20260000012345" });
    const r = await S.v.llamar(S.contador, "GET", `${rutaArchivos(l.c.id, l.periodo, libro)}/previo`);
    expect(r.status, r.text).toBe(200);
    await sinEfectos(l, 1);
  });
});
