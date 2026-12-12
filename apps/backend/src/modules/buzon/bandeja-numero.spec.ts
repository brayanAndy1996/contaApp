// Spec 046 · T4 (rojo): filtro `numero` y campo `numeroDocumento` de la bandeja (plan 046, «Contratos»; CA-11). Sin BD: `listarBandeja` y
// `leerEstadoBuzon` son dobles; el esquema de `@contapp/shared` es el real. Contrato que fijan estas pruebas para T7 (y T6 en `db`):
//  - `GET /buzon/mensajes?numero=…` y `GET /clientes/:id/buzon/mensajes?numero=…`: el parámetro es válido solo si cumple
//    `^[0-9-]{6,30}$` (dígitos y guiones, 6–30 caracteres, el patrón de `extraerNumeroDocumento`); si no, 400 `solicitud_invalida`,
//    también si se repite (arreglo) o llega vacío.
//  - El servicio lo pasa a `listarBandeja` como `filtros.numero` (texto, coincidencia exacta la resuelve la BD) y NO lo pasa si no vino.
//  - `numero` forma parte de la huella del cursor: un cursor de otro `numero` (o de ninguno) es 400 `cursor_invalido`.
//  - Cada fila de la respuesta lleva `numeroDocumento: string | null` (`FilaBandejaBuzon.numeroDocumento` → `FilaBandeja.numeroDocumento`).
//  - Mismo permiso y alcance que 024: el alcance sigue entrando a `listarBandeja` tal cual (el SQL lo aplica; ver `bandeja-numero.int.spec.ts`).
import "reflect-metadata";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@contapp/db", async (original) => ({
  ...(await original<typeof import("@contapp/db")>()),
  listarBandeja: vi.fn(),
  leerEstadoBuzon: vi.fn(async () => null),
}));
vi.mock("./apoyo.js", async (original) => ({
  ...(await original<typeof import("./apoyo.js")>()),
  exigirCliente: vi.fn(async () => undefined),
}));

import { listarBandeja, type FilaBandejaBuzon } from "@contapp/db";
import type { SesionResuelta } from "../auth/auth.service.js";
import { BandejaBuzonService } from "./bandeja.service.js";
import { aFilaBandeja } from "./mapeo.js";

const T = "0190a000-0000-7000-8000-0000000000a1";
const U = "0190a000-0000-7000-8000-0000000000b1";
const C = "0190a000-0000-7000-8000-0000000000c1";
const sesion = { tenantActivo: T, usuarioId: U } as SesionResuelta;
const alcance = { tipo: "global" } as const;

const fila = (i: number, numeroDocumento: string | null): FilaBandejaBuzon =>
  ({
    id: `0190a000-0000-7000-8000-00000000f${String(i).padStart(3, "0")}`,
    asunto: "Resolución",
    remitente: "SUNAT",
    fecha: new Date("2026-11-12T15:00:00.123Z"),
    fechaTexto: `2026-11-12T15:00:00.12300${i}Z`,
    categoria: "coactiva",
    critico: true,
    motivoCritico: "codigo",
    leidoEnSunat: false,
    contenidoObtenido: false,
    adjuntosDeclarados: 0,
    numeroDocumento,
    cliente: { id: C, razonSocial: "Acme", archivado: false },
    atencion: { estado: "pendiente", por: null, en: null },
  }) as unknown as FilaBandejaBuzon;

function armar() {
  const withTenant = vi.fn((_c: unknown, fn: (tx: unknown) => unknown) => Promise.resolve(fn({})));
  return new BandejaBuzonService({ withTenant } as never);
}
const codigo = (p: Promise<unknown>): Promise<unknown> => p.then(() => "ok", (e: { codigo?: string }) => e.codigo);
const filtrosLlamada = (n = 0): Record<string, unknown> =>
  (vi.mocked(listarBandeja).mock.calls[n] as unknown[])[2] as Record<string, unknown>;

beforeEach(() => {
  vi.mocked(listarBandeja).mockReset();
  vi.mocked(listarBandeja).mockResolvedValue({ filas: [fila(1, "0001-2026")], hayMas: false } as never);
});

describe("046 · numero: validación (400 solicitud_invalida)", () => {
  it("control: un número con la forma esperada se acepta y llega a listarBandeja", async () => {
    expect(await codigo(armar().listar(sesion, alcance, { numero: "0001-2026" }))).toBe("ok");
    expect(filtrosLlamada()).toMatchObject({ numero: "0001-2026" });
  });

  it.each([
    "",
    "12345",
    "1".repeat(31),
    "abc-1234",
    "0001 2026",
    "0001-2026; drop table",
    "%0001-2026",
    "0001/2026",
    "٠٠٠١-٢٠٢٦",
  ])("global: numero=%j es 400 solicitud_invalida y no consulta la BD", async (numero) => {
    expect(await codigo(armar().listar(sesion, alcance, { numero: "0001-2026" }))).toBe("ok"); // control: el parámetro existe
    vi.mocked(listarBandeja).mockClear();
    expect(await codigo(armar().listar(sesion, alcance, { numero }))).toBe("solicitud_invalida");
    expect(listarBandeja).not.toHaveBeenCalled();
  });

  it("repetido (arreglo) o de tipo no texto: 400 solicitud_invalida", async () => {
    expect(await codigo(armar().listar(sesion, alcance, { numero: "0001-2026" }))).toBe("ok");
    for (const numero of [["0001-2026", "0002-2026"], 123456, null, { $ne: "x" }])
      expect(await codigo(armar().listar(sesion, alcance, { numero }))).toBe("solicitud_invalida");
  });

  it("la ruta del cliente acepta el mismo parámetro y aplica la misma validación", async () => {
    expect(await codigo(armar().listarDeCliente(sesion, alcance, C, { numero: "0001-2026" }))).toBe("ok");
    expect(filtrosLlamada()).toMatchObject({ numero: "0001-2026", clienteId: C });
    expect(await codigo(armar().listarDeCliente(sesion, alcance, C, { numero: "abc" }))).toBe("solicitud_invalida");
  });
});

describe("046 · numero: filtro y alcance", () => {
  it("sin numero, filtros no lleva la clave (no filtra por número)", async () => {
    await armar().listar(sesion, alcance, {});
    expect(filtrosLlamada()).not.toHaveProperty("numero");
  });

  it("el alcance del actor entra a listarBandeja sin cambios, con y sin numero", async () => {
    const asignado = { tipo: "asignado", usuarioId: U } as never;
    await armar().listar(sesion, asignado, { numero: "0001-2026" });
    expect((vi.mocked(listarBandeja).mock.calls[0] as unknown[])[1]).toBe(asignado);
  });

  it("numero se combina con los demás filtros (categoria, leido) sin sustituirlos", async () => {
    await armar().listar(sesion, alcance, { numero: "0001-2026", categoria: "coactiva", leido: "no" });
    expect(filtrosLlamada()).toMatchObject({ numero: "0001-2026", categoria: "coactiva", leido: false });
  });
});

describe("046 · numero: cursor", () => {
  async function cursorDe(query: Record<string, string>): Promise<string> {
    vi.mocked(listarBandeja).mockResolvedValueOnce({ filas: [fila(1, "0001-2026"), fila(2, "0001-2026")], hayMas: true } as never);
    const r = await armar().listar(sesion, alcance, { ...query, limite: "2" });
    expect(r.siguiente).not.toBeNull();
    return r.siguiente as string;
  }

  it("el cursor de un numero sirve con el mismo numero", async () => {
    const cursor = await cursorDe({ numero: "0001-2026" });
    expect(await codigo(armar().listar(sesion, alcance, { numero: "0001-2026", cursor }))).toBe("ok");
  });

  it.each([
    ["otro número", { numero: "0002-2026" }],
    ["sin número", {}],
  ])("el cursor de numero=0001-2026 con %s es 400 cursor_invalido", async (_n, otra) => {
    const cursor = await cursorDe({ numero: "0001-2026" });
    expect(await codigo(armar().listar(sesion, alcance, { ...otra, cursor }))).toBe("cursor_invalido");
  });

  it("el cursor sin numero tampoco sirve con numero", async () => {
    const cursor = await cursorDe({});
    expect(await codigo(armar().listar(sesion, alcance, { numero: "0001-2026", cursor }))).toBe("cursor_invalido");
  });
});

describe("046 · numeroDocumento en la fila", () => {
  it("aFilaBandeja copia el número de la fila de BD", () => {
    expect(aFilaBandeja(fila(1, "0001-2026"))).toMatchObject({ numeroDocumento: "0001-2026" });
  });

  it("sin número, la fila lleva numeroDocumento: null (la clave existe)", () => {
    const f = aFilaBandeja(fila(1, null));
    expect(f).toHaveProperty("numeroDocumento", null);
  });

  it("la respuesta de la bandeja incluye numeroDocumento en cada fila", async () => {
    vi.mocked(listarBandeja).mockResolvedValue({ filas: [fila(1, "0001-2026"), fila(2, null)], hayMas: false } as never);
    const r = await armar().listar(sesion, alcance, {});
    expect(r.mensajes.map((m) => (m as { numeroDocumento?: unknown }).numeroDocumento)).toEqual(["0001-2026", null]);
  });
});
