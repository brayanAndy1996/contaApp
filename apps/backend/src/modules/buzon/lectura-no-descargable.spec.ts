// Spec 046 · T14-2 (decisión del usuario 2026-12-10, opción a): un adjunto `no_descargable` (SOL real solo da nombre y tamaño)
// sale en el detalle con `descargable: false`; pedir su descarga responde 409 `no_descargable` sin tocar el storage ni auditar.
import "reflect-metadata";
import { HttpStatus } from "@nestjs/common";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@contapp/db", async (original) => ({
  ...(await original<typeof import("@contapp/db")>()),
  leerMensajeBuzon: vi.fn(),
  leerAdjuntoBuzon: vi.fn(),
  detalleAtencion: vi.fn(),
  auditarBuzon: vi.fn(),
}));
vi.mock("./apoyo.js", async (original) => ({
  ...(await original<typeof import("./apoyo.js")>()),
  exigirCliente: vi.fn(async () => undefined),
}));

import { auditarBuzon, detalleAtencion, leerAdjuntoBuzon, leerMensajeBuzon } from "@contapp/db";
import { detalleMensajeSchema } from "@contapp/shared";
import type { SesionResuelta } from "../auth/auth.service.js";
import { BuzonError } from "./errores.js";
import { LecturaBuzonService } from "./lectura.service.js";

const T = "0190a000-0000-7000-8000-0000000000a1";
const U = "0190a000-0000-7000-8000-0000000000b1";
const C = "0190a000-0000-7000-8000-0000000000c1";
const M = "0190a000-0000-7000-8000-0000000000d1";
const A1 = "0190a000-0000-7000-8000-0000000000f1";
const A2 = "0190a000-0000-7000-8000-0000000000f2";
const A3 = "0190a000-0000-7000-8000-0000000000f3";
const sesion = { tenantActivo: T, usuarioId: U } as SesionResuelta;
const global = { tipo: "global" } as const;
const sinArchivo = { mime: null, sha256: null, ruta: null };
const ND = { id: A1, idSunat: "4321", nombre: "anexo.pdf", tamano: 87_040, omitido: "no_descargable", ...sinArchivo };
const ND_SIN_TAMANO = { id: A2, idSunat: "sin-id-2", nombre: "otro.zip", tamano: null, omitido: "no_descargable", ...sinArchivo };
const GUARDADO = {
  id: A3,
  idSunat: "A1",
  nombre: "a.pdf",
  mime: "application/pdf",
  tamano: 20,
  sha256: "ab".repeat(32),
  ruta: `buzon/${T}/${C}/0190a000-0000-7000-8000-0000000000e9.pdf`,
  omitido: null,
};
const MENSAJE = {
  id: M,
  asunto: "Aviso",
  remitente: "SUNAT",
  fecha: new Date("2026-11-10T15:00:00Z"),
  categoria: "otro",
  critico: false,
  motivoCritico: null,
  leidoEnSunat: true,
  contenidoObtenido: false,
  adjuntosDeclarados: 3,
  contenidoRuta: null,
  adjuntos: [ND, ND_SIN_TAMANO, GUARDADO],
};

function armar() {
  const withTenant = vi.fn((_c: unknown, fn: (tx: unknown) => unknown) => Promise.resolve(fn({})));
  const storage = { leer: vi.fn(), guardar: vi.fn(), eliminar: vi.fn() };
  return { svc: new LecturaBuzonService({ withTenant } as never, storage as never), storage };
}

beforeEach(() => vi.resetAllMocks());

describe("046 T14-2 · detalle con adjuntos no descargables", () => {
  it("cada adjunto dice si se descarga: no_descargable con su nombre y tamaño declarado (0 si no lo hay), el guardado sí", async () => {
    vi.mocked(leerMensajeBuzon).mockResolvedValue(MENSAJE as never);
    vi.mocked(detalleAtencion).mockResolvedValue({ estado: "pendiente", por: null, en: null, comentario: null, historial: [] } as never);
    const { svc } = armar();
    const d = await svc.detalle(sesion, global, C, M);
    expect(d.adjuntos).toEqual([
      { id: A1, nombre: "anexo.pdf", mime: null, tamano: 87_040, omitido: "no_descargable", descargable: false },
      { id: A2, nombre: "otro.zip", mime: null, tamano: 0, omitido: "no_descargable", descargable: false },
      { id: A3, nombre: "a.pdf", mime: "application/pdf", tamano: 20, omitido: null, descargable: true },
    ]);
    expect(detalleMensajeSchema.safeParse(d).success).toBe(true);
    expect(JSON.stringify(d)).not.toMatch(/4321|sin-id-2/); // el id de SUNAT nunca sale
  });
});

describe("046 T14-2 · descarga de un adjunto no descargable", () => {
  it("409 no_descargable sin leer el storage ni auditar una descarga", async () => {
    vi.mocked(leerAdjuntoBuzon).mockResolvedValue(ND as never);
    const { svc, storage } = armar();
    const e = await svc.descargar(sesion, global, C, M, A1).then(
      () => null,
      (x: unknown) => x,
    );
    expect(e).toBeInstanceOf(BuzonError);
    expect((e as BuzonError).codigo).toBe("no_descargable");
    expect((e as BuzonError).getStatus()).toBe(HttpStatus.CONFLICT);
    expect((e as BuzonError).getResponse()).toEqual({ codigo: "no_descargable" });
    expect(storage.leer).not.toHaveBeenCalled();
    expect(auditarBuzon).not.toHaveBeenCalled();
  });

  it("un omitido de 023 (mime, tamano, tope_mensaje) sigue siendo 404 no_encontrado", async () => {
    vi.mocked(leerAdjuntoBuzon).mockResolvedValue({ ...ND, tamano: null, omitido: "mime" } as never);
    const { svc, storage } = armar();
    const codigo = await svc.descargar(sesion, global, C, M, A1).then(
      () => "ok",
      (x: { codigo?: string }) => x.codigo,
    );
    expect(codigo).toBe("no_encontrado");
    expect(storage.leer).not.toHaveBeenCalled();
  });
});
