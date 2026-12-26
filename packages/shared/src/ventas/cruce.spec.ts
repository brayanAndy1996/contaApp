import { describe, expect, it } from "vitest";
import { cruceVentasSchema, solicitudCruceSchema, type CruceVentasDto } from "./cruce.js";
import * as ventas from "./index.js";

// Spec 035 · T1 (rojo). DTO del cruce con SOL (spec 035 D-6; plan 035, Contratos: API; CA-1, CA-3, CA-5, CA-8).
// Contrato fijado por estas pruebas (packages/shared/src/ventas/cruce.ts, reexportado por ventas/index.ts):
//  - `cruceVentasSchema` (zod) con `CruceVentasDto = z.infer<typeof cruceVentasSchema>` =
//      {estado: "sin_cruce"} | {estado: "listo", ejecutadoEn, conteos: {emitidos, vigentes, anulados, faltantes}, faltantes: EmitidoDto[], anulados: EmitidoDto[]}.
//  - `EmitidoDto` = campos del puerto en cadenas + `clave` (`tipo|SERIE|numero`): tipo, serie, numero, clave, fechaEmision (AAAA-MM-DD),
//    tipoDocReceptor|null, docReceptor, nombreReceptor|null, moneda, tipoCambio|null (3 decimales), baseGravada|igv|exonerada|inafecta|isc|
//    icbper|otros (cadena|null: null = SOL no lo da), total (cadena), estado ("vigente"|"anulado"), fuente ("portal"|"sistema_propio").
//    NINGÚN monto es `number` (los montos viajan siempre como cadenas decimales, 013); las claves desconocidas se descartan (z.object).
//  - `solicitudCruceSchema`: respuesta del POST = {trabajoId: uuid}.
const ID = "11111111-1111-4111-8111-111111111111";

const emitido = (o: Record<string, unknown> = {}) => ({
  tipo: "03",
  serie: "B001",
  numero: "291",
  clave: "03|B001|291",
  fechaEmision: "2026-10-04",
  tipoDocReceptor: "1",
  docReceptor: "12345678",
  nombreReceptor: "CLIENTE DE PRUEBA",
  moneda: "PEN",
  tipoCambio: null,
  baseGravada: "100.00",
  igv: "18.00",
  exonerada: null,
  inafecta: null,
  isc: null,
  icbper: null,
  otros: null,
  total: "118.00",
  estado: "vigente",
  fuente: "portal",
  ...o,
});
const listo = (o: Record<string, unknown> = {}) => ({
  estado: "listo",
  ejecutadoEn: "2026-11-29T15:00:00.000Z",
  conteos: { emitidos: 4, vigentes: 3, anulados: 1, faltantes: 1 },
  faltantes: [emitido()],
  anulados: [emitido({ serie: "F001", numero: "9", clave: "01|F001|9", tipo: "01", estado: "anulado" })],
  ...o,
});
const ok = (v: unknown) => cruceVentasSchema.safeParse(v).success;

describe("CruceVentasDto (035 D-6): sin_cruce y listo", () => {
  it("acepta sin_cruce", () => {
    expect(ok({ estado: "sin_cruce" })).toBe(true);
  });
  it("acepta listo con faltantes y anulados", () => {
    const r = cruceVentasSchema.safeParse(listo());
    expect(r.success).toBe(true);
    const dto = r.data as CruceVentasDto;
    expect(dto.estado).toBe("listo");
  });
  it("acepta listo sin faltantes ni anulados (vacío: «Todo lo emitido en SOL está en la propuesta»)", () => {
    expect(ok(listo({ conteos: { emitidos: 3, vigentes: 3, anulados: 0, faltantes: 0 }, faltantes: [], anulados: [] }))).toBe(true);
  });
  it("acepta la nota de crédito en negativo, USD con tipo de cambio de 3 decimales y receptor sin nombre ni documento tipado", () => {
    expect(ok(listo({ faltantes: [emitido({ tipo: "07", serie: "F001", numero: "5", clave: "07|F001|5", baseGravada: "-50.00", igv: "-9.00", total: "-59.00" })] }))).toBe(true);
    expect(ok(listo({ faltantes: [emitido({ tipo: "01", serie: "F002", numero: "3", clave: "01|F002|3", moneda: "USD", tipoCambio: "3.752", total: "0.18" })] }))).toBe(true);
    expect(ok(listo({ faltantes: [emitido({ tipoDocReceptor: null, nombreReceptor: null, docReceptor: "-" })] }))).toBe(true);
  });
  it.each(["sin_cruce", "listo"])("rechaza el estado %s mal escrito o ausente", () => {
    for (const malo of [{}, { estado: "Listo" }, { estado: "pendiente" }, { estado: "listo " }, { estado: null }, { estado: 1 }]) expect(ok(malo)).toBe(false);
  });
  it("listo exige fecha, conteos, faltantes y anulados", () => {
    for (const quitar of ["ejecutadoEn", "conteos", "faltantes", "anulados"]) {
      const v = listo() as Record<string, unknown>;
      delete v[quitar];
      expect(ok(v), `sin ${quitar}`).toBe(false);
    }
  });
  it("los conteos son enteros no negativos", () => {
    for (const c of [{ emitidos: -1 }, { vigentes: 1.5 }, { anulados: "1" }, { faltantes: null }]) {
      expect(ok(listo({ conteos: { emitidos: 4, vigentes: 3, anulados: 1, faltantes: 1, ...c } }))).toBe(false);
    }
  });
});

describe("CruceVentasDto: los montos viajan como cadenas (013), nunca number", () => {
  it.each(["baseGravada", "igv", "exonerada", "inafecta", "isc", "icbper", "otros", "total"])("rechaza %s como number en un faltante", (campo) => {
    expect(ok(listo({ faltantes: [emitido({ [campo]: 118 })] }))).toBe(false);
  });
  it.each(["baseGravada", "igv", "exonerada", "inafecta", "isc", "icbper", "otros", "total"])("rechaza %s como number en un anulado", (campo) => {
    expect(ok(listo({ anulados: [emitido({ estado: "anulado", [campo]: 0 })] }))).toBe(false);
  });
  it("rechaza el tipo de cambio como number", () => {
    expect(ok(listo({ faltantes: [emitido({ moneda: "USD", tipoCambio: 3.752 })] }))).toBe(false);
  });
  it("el total no admite null (los componentes sí: SOL puede no darlos)", () => {
    expect(ok(listo({ faltantes: [emitido({ total: null })] }))).toBe(false);
    expect(ok(listo({ faltantes: [emitido({ baseGravada: null })] }))).toBe(true);
  });
  it.each(["1e3", "NaN", "Infinity", "1,000.00", " 1.00", "1.00 ", "", "0x10", "1.234", "01.00", ".5"])("rechaza el monto %j", (monto) => {
    expect(ok(listo({ faltantes: [emitido({ total: monto })] }))).toBe(false);
  });
  it("rechaza moneda, estado, fuente o fecha fuera de catálogo", () => {
    for (const o of [{ moneda: "EUR" }, { estado: "pendiente" }, { fuente: "otro" }, { fechaEmision: "2026-13-01" }, { fechaEmision: "04/10/2026" }]) {
      expect(ok(listo({ faltantes: [emitido(o)] })), JSON.stringify(o)).toBe(false);
    }
  });
});

describe("CruceVentasDto: forma estricta", () => {
  it("descarta claves desconocidas del encabezado y de cada emitido (no se cuela nada)", () => {
    const r = cruceVentasSchema.parse(listo({ clave: "CANARIO", faltantes: [emitido({ claveSol: "CANARIO" })] })) as Record<string, unknown>;
    expect(JSON.stringify(r)).not.toContain("CANARIO");
  });
  it("no acepta el `trabajoId` ni el `tenantId` como campos del DTO", () => {
    const r = cruceVentasSchema.parse(listo({ trabajoId: ID, tenantId: ID })) as Record<string, unknown>;
    expect(r).not.toHaveProperty("trabajoId");
    expect(r).not.toHaveProperty("tenantId");
  });
  it("un <script> en el nombre viaja como texto, sin transformarse", () => {
    const nombre = "<script>alert(1)</script>";
    const r = cruceVentasSchema.parse(listo({ faltantes: [emitido({ nombreReceptor: nombre })] })) as { faltantes: { nombreReceptor: string }[] };
    expect(r.faltantes[0]?.nombreReceptor).toBe(nombre);
  });
});

describe("solicitudCruceSchema: respuesta del POST (202)", () => {
  it("acepta {trabajoId} uuid y descarta el resto", () => {
    const r = solicitudCruceSchema.safeParse({ trabajoId: ID, extra: 1 });
    expect(r.success).toBe(true);
    expect(r.data).toEqual({ trabajoId: ID });
  });
  it.each([{}, { trabajoId: "no-es-uuid" }, { trabajoId: 7 }, { trabajoId: null }, null])("rechaza %j", (malo) => {
    expect(solicitudCruceSchema.safeParse(malo).success).toBe(false);
  });
});

describe("ventas/index.ts reexporta el cruce", () => {
  it("expone cruceVentasSchema y solicitudCruceSchema desde el índice de ventas", () => {
    expect((ventas as Record<string, unknown>).cruceVentasSchema).toBeDefined();
    expect((ventas as Record<string, unknown>).solicitudCruceSchema).toBeDefined();
  });
});

// Spec 059a · T1 (R-4, CA-2; P-4 aprobada). `cruceVentasSchema` (listo) gana `excluidas: z.array(emitidoDtoSchema).default([])`:
// emitidos vigentes en SOL que están en la propuesta como venta excluida. `conteos` no cambia.
describe("059 · CruceVentasDto.excluidas", () => {
  const excluidasDe = (v: unknown): unknown => (cruceVentasSchema.parse(v) as { excluidas?: unknown }).excluidas;
  const f001 = emitido({ tipo: "01", serie: "F001", numero: "11", clave: "01|F001|11", tipoDocReceptor: "6", docReceptor: "20700000011" });

  it("conserva los emitidos excluidos con la forma de un emitido", () => {
    expect(excluidasDe(listo({ excluidas: [f001] }))).toEqual([f001]);
  });

  it("sin la clave queda la lista vacía (una respuesta anterior sigue valiendo)", () => {
    expect(excluidasDe(listo())).toEqual([]);
  });

  it("sus montos también son cadenas, nunca number", () => {
    expect(ok(listo({ excluidas: [emitido({ total: 236 })] }))).toBe(false);
    expect(ok(listo({ excluidas: [emitido({ igv: 36 })] }))).toBe(false);
    expect(ok(listo({ excluidas: "F001-11" }))).toBe(false);
  });

  it("los conteos no ganan claves", () => {
    const r = cruceVentasSchema.parse(listo({ conteos: { emitidos: 4, vigentes: 3, anulados: 1, faltantes: 1, excluidas: 1 } }));
    expect((r as { conteos: object }).conteos).toEqual({ emitidos: 4, vigentes: 3, anulados: 1, faltantes: 1 });
  });
});
