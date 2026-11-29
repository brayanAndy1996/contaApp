import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { claveDedupe, definicionDe, registrarTipo, rolesPermitidos, SOL_VENTAS_CRUZAR, TipoInvalidoError } from "./index.js";

// Spec 035 · T1 (rojo). Cola del cruce de ventas con SOL (spec 035 D-3; plan 035, Contratos: Cola; CA-4, CA-6).
// Forma exacta del tipo nuevo (packages/queue/src/catalogo.ts, exportado como `SOL_VENTAS_CRUZAR`):
//  - `sol.ventas.cruzar`: cola `sol`, canal `sol`, credencial `sol`, permiso `sire.descargar`, idempotente; parámetros `{periodo: AAAAMM}` ESTRICTOS.
//    El cliente sale del trabajo. Dedupe por (tipo, cliente, parámetros): dos pedidos del mismo cliente y periodo comparten trabajo; otro periodo
//    u otro cliente, no.
//  - `registrarTipo` rechaza cambiar cola, canal, credencial, permiso o idempotencia. Se registra con cualquier NODE_ENV.
//  - Los tipos previos (011–026) no cambian.
const TIPO = "sol.ventas.cruzar";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("catálogo 035: sol.ventas.cruzar", () => {
  it("tiene la forma exacta del plan", () => {
    expect(definicionDe(TIPO)).toMatchObject({
      tipo: TIPO,
      cola: "sol",
      canal: "sol",
      credencial: "sol",
      permiso: "sire.descargar",
      idempotente: true,
    });
  });

  it("se exporta como SOL_VENTAS_CRUZAR y es la misma definición registrada", () => {
    expect(SOL_VENTAS_CRUZAR.tipo).toBe(TIPO);
    expect(definicionDe(TIPO)).toBe(SOL_VENTAS_CRUZAR);
  });

  it("lo piden los mismos roles que `sire.propuesta.descargar` (P-5: permiso sire.descargar)", () => {
    const roles = rolesPermitidos(definicionDe(TIPO).permiso);
    expect(roles).not.toBeNull();
    expect([...roles!].sort()).toEqual([...rolesPermitidos(definicionDe("sire.propuesta.descargar").permiso)!].sort());
    expect(roles).not.toContain("lectura");
  });

  it.each(["production", "development", "test", ""])("queda registrado con NODE_ENV=%j", async (valor) => {
    vi.stubEnv("NODE_ENV", valor);
    vi.resetModules();
    const m = await import("./index.js");
    expect(m.definicionDe(TIPO)).toMatchObject({ cola: "sol", canal: "sol", credencial: "sol", permiso: "sire.descargar", idempotente: true });
  });

  it.each(["cola", "canal", "credencial", "permiso", "permiso a null", "idempotente"])("registrarTipo rechaza cambiar %s", (que) => {
    const d = definicionDe(TIPO);
    const cambios = {
      cola: { cola: "sire" },
      canal: { canal: "sire" },
      credencial: { credencial: "sire_api" },
      permiso: { permiso: "buzon.ver" },
      "permiso a null": { permiso: null },
      idempotente: { idempotente: false },
    } as Record<string, object>;
    expect(() => registrarTipo({ ...d, ...cambios[que] } as typeof d)).toThrow(TipoInvalidoError);
    expect(definicionDe(TIPO)).toMatchObject({ cola: "sol", canal: "sol", credencial: "sol", permiso: "sire.descargar", idempotente: true });
  });

  it("volver a registrar la misma forma no falla", () => {
    expect(() => registrarTipo(definicionDe(TIPO))).not.toThrow();
  });

  it("comparte cola, canal y credencial con el buzón y las declaraciones: el bloqueo por RUC de 008 los serializa", () => {
    for (const otro of ["sol.buzon.revisar", "sol.declaraciones.descargar"]) {
      expect(definicionDe(TIPO).canal).toBe(definicionDe(otro).canal);
      expect(definicionDe(TIPO).cola).toBe(definicionDe(otro).cola);
      expect(definicionDe(TIPO).credencial).toBe(definicionDe(otro).credencial);
    }
  });
});

describe("catálogo 035: parámetros = {periodo} estricto", () => {
  const ok = (v: unknown) => definicionDe(TIPO).parametros.safeParse(v).success;

  it.each(["202601", "202610", "202612"])("acepta el periodo %s y lo devuelve tal cual", (periodo) => {
    const r = definicionDe(TIPO).parametros.safeParse({ periodo });
    expect(r.success).toBe(true);
    expect(r.data).toEqual({ periodo });
  });

  it.each([
    ["mes 13", "202613"],
    ["mes 00", "202600"],
    ["con guion", "2026-10"],
    ["corto", "20261"],
    ["largo", "2026101"],
    ["vacío", ""],
    ["con espacio", " 202610"],
    ["con salto de línea", "202610\n"],
    ["número", 202610],
    ["null", null],
    ["lista", ["202610"]],
    ["objeto", {}],
    ["texto", "octubre"],
  ])("rechaza el periodo %s", (_c, periodo) => {
    expect(ok({ periodo })).toBe(false);
  });

  it("exige periodo", () => {
    expect(ok({})).toBe(false);
    for (const malo of [null, undefined, "202610", 202610, [], [{ periodo: "202610" }], true]) expect(ok(malo)).toBe(false);
  });

  it.each([
    ["clienteId", { clienteId: randomUUID() }],
    ["tenantId", { tenantId: randomUUID() }],
    ["ruc", { ruc: "20100070970" }],
    ["clave", { clave: "CANARIO" }],
    ["claveSol", { claveSol: "CANARIO", usuarioSol: "CANARIO" }],
    ["emitidos", { emitidos: [{ total: "118.00" }] }],
    ["libro", { libro: "ventas" }],
    ["constructor", { constructor: 1 }],
  ])("es estricto: rechaza la clave extra %s (no hay dónde llevar un secreto, un cliente ni datos de SOL)", (_c, extra) => {
    expect(ok({ periodo: "202610", ...extra })).toBe(false);
  });
});

describe("catálogo 035: deduplicación (008 D8; CA-4: repetir el cruce crea un encabezado nuevo solo cuando el anterior terminó)", () => {
  const cliente = randomUUID();
  const otro = randomUUID();
  const clave = (tipo: string, c: string, p: unknown) => claveDedupe(tipo, c, p).toString("hex");

  it("dos pedidos del mismo cliente y periodo comparten clave, sin importar quién los pida", () => {
    const p1 = definicionDe(TIPO).parametros.parse({ periodo: "202610" });
    const p2 = definicionDe(TIPO).parametros.parse({ periodo: "202610" });
    expect(clave(TIPO, cliente, p1)).toBe(clave(TIPO, cliente, p2));
  });
  it("otro periodo del mismo cliente tiene otra clave", () => {
    expect(clave(TIPO, cliente, { periodo: "202610" })).not.toBe(clave(TIPO, cliente, { periodo: "202609" }));
  });
  it("el mismo periodo de otro cliente tiene otra clave", () => {
    expect(clave(TIPO, cliente, { periodo: "202610" })).not.toBe(clave(TIPO, otro, { periodo: "202610" }));
  });
  it("no comparte clave con la descarga de declaraciones ni con el buzón del mismo cliente y periodo", () => {
    expect(clave(TIPO, cliente, { periodo: "202610" })).not.toBe(clave("sol.declaraciones.descargar", cliente, { periodo: "202610" }));
    expect(clave(TIPO, cliente, { periodo: "202610" })).not.toBe(clave("sol.buzon.revisar", cliente, {}));
  });
});

describe("catálogo 035: no toca a los tipos previos", () => {
  it.each([
    ["cliente.consultar_ruc", "xml", "ninguno", null, "clientes.crear"],
    ["credencial.verificar_sol", "sol", "sol", null, "credenciales.editar"],
    ["credencial.verificar_sire", "sire", "sire", null, "credenciales.editar"],
    ["sire.propuesta.descargar", "sire", "sire", "sire_api", "sire.descargar"],
    ["xml.obtener", "xml", "ninguno", null, "sire.clasificar"],
    ["sol.buzon.revisar", "sol", "sol", "sol", "buzon.ver"],
    ["sol.buzon.abrir", "sol", "sol", "sol", "buzon.marcar_leido"],
    ["reglas.historial.importar", "sire", "sire", "sire_api", "reglas.gestionar"],
    ["sol.declaraciones.descargar", "sol", "sol", "sol", "prorrata.gestionar"],
  ])("%s conserva su forma", (tipo, cola, canal, credencial, permiso) => {
    expect(definicionDe(tipo)).toMatchObject({ cola, canal, credencial, permiso, idempotente: true });
  });
});
