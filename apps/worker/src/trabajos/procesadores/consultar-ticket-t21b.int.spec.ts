import type { ContappDb } from "@contapp/db";
import type { EstadoTicketSire } from "@contapp/sunat";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  armar,
  ctxEnvio,
  envioDe,
  intentar,
  limpiarEnvios,
  TIPO_CONSULTAR,
  type Armado,
  type BaseBd,
  type FabricaProcesador,
} from "../../../test/envios.js";
import { loggerEspia } from "../../../test/soporte.js";
import { Escenario, crearDbAdmin, crearDbRol } from "../../../test/trabajos.js";
import { consultarTicket } from "./consultar-ticket.js";

// Spec 032 · T21b (3), plan D-32: `cod_estado_sunat` guarda el ÚLTIMO código que dio SUNAT, también el del estado final, para
// distinguir 04 de 06 en el detalle (`codEstadoSunat`). En proceso: 01/02/05 (como antes). Final: el `codigo` de `sin_errores`
// (04/06), 03 en `con_errores` y el `codigo` legible de `desconocido`. Sin código (respuesta ilegible o un puerto que no lo da) se
// conserva el anterior. Sin migración: `envio_sire_transicionar` ya guarda `coalesce(p_cod, cod_estado_sunat)` en cualquier estado.

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

let admin: ContappDb;
let backend: ContappDb;
let dbWorker: ContappDb;
let e: Escenario;
let bd: BaseBd;

beforeAll(() => {
  admin = crearDbAdmin();
  backend = crearDbRol("contapp_backend");
  dbWorker = crearDbRol("contapp_worker", 8);
  e = new Escenario(admin);
  bd = { e, backend, admin, dbWorker };
});

afterAll(async () => {
  await limpiarEnvios(admin, e?.estudios ?? []).catch(() => undefined);
  await e?.limpiar();
  await Promise.all([backend?.close(), dbWorker?.close(), admin?.close()]);
});

const fabrica = consultarTicket as unknown as FabricaProcesador;
const TK = "TK-032-T21B";
const correr = (a: Armado) => intentar(a.proc, ctxEnvio(a.w.m, a.w.envioId, TIPO_CONSULTAR));

/** Envío `en_proceso` que primero ve 02 y luego `final`: dos consultas (dos trabajos). */
async function hastaElFinal(final: EstadoTicketSire): Promise<{ estado: string; cod_estado_sunat: string | null }> {
  const a = await armar(bd, fabrica, { estado: "en_proceso", numTicket: TK }, loggerEspia);
  a.puerto.interno.guionarTicket(TK, { estado: "en_proceso", codigo: "02" }, final);
  expect((await correr(a)).error).toBeUndefined();
  expect(await envioDe(admin, a.w.envioId)).toMatchObject({ estado: "en_proceso", cod_estado_sunat: "02" });
  expect((await correr(a)).error).toBeUndefined();
  return envioDe(admin, a.w.envioId);
}

describe("T21b · código final de SUNAT en `cod_estado_sunat`", () => {
  it.each(["04", "06"] as const)("sin_errores %s: guarda ese código (ya no el 02 del último en proceso)", async (codigo) => {
    expect(await hastaElFinal({ estado: "sin_errores", codigo })).toMatchObject({ estado: "sin_errores", cod_estado_sunat: codigo });
  });

  it("con_errores: guarda 03", async () => {
    expect(await hastaElFinal({ estado: "con_errores", reportes: [] })).toMatchObject({ estado: "con_errores", cod_estado_sunat: "03" });
  });

  it("desconocido con código legible: guarda ese código", async () => {
    expect(await hastaElFinal({ estado: "desconocido", codigo: "07" })).toMatchObject({
      estado: "estado_desconocido",
      cod_estado_sunat: "07",
    });
  });

  it("sin código (desconocido ilegible o sin_errores sin código): conserva el anterior", async () => {
    expect(await hastaElFinal({ estado: "desconocido" })).toMatchObject({ estado: "estado_desconocido", cod_estado_sunat: "02" });
    expect(await hastaElFinal({ estado: "sin_errores" })).toMatchObject({ estado: "sin_errores", cod_estado_sunat: "02" });
  });
});
