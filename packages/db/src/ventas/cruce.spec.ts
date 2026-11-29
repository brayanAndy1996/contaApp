// Spec 035 (T3, rojo): repositorio del cruce de ventas con SOL (D-3, D-4; CA-4, CA-7, CA-8). Dos partes: con una `tx` falsa (traduccion
// de errores, SQL y parametros, guardas de entrada) y contra la BD real (el worker registra por la funcion de 0089 y el backend lee con
// la RLS del estudio). La parte real necesita DATABASE_URL y MIGRATIONS_DATABASE_URL: si faltan, FALLA (no se salta).
//
// CONTRATO que fijan estas pruebas (lo implementa T9 en `packages/db/src/ventas/cruce.ts`; todo con la `tx` de withTenant):
//   registrarCruce(tx, {clienteId, periodo, trabajoId, emitidos}) -> id del encabezado nuevo   (worker)
//       llama a `venta_cruce_registrar($1::uuid, $2::bpchar, $3::uuid, $4::jsonb)` con el arreglo en snake_case como cadena JSON; los
//       montos y el tipo de cambio van tal cual (cadenas o null). Una llamada, una sola consulta. Repetir crea otro encabezado.
//   leerUltimoCruce(tx, clienteId, periodo) -> CruceLeido | null   (backend)
//       el encabezado mas reciente del cliente y periodo (por `ejecutado_en desc, id desc`) y todas sus filas; `null` si no hay (y sin
//       consulta si `clienteId` no es uuid). Solo lectura. Montos como cadenas con su escala, fecha «AAAA-MM-DD».
//   VentasRepoError { codigo }: de todo error de `pg` solo se conserva el SQLSTATE o "desconocido" (el mismo de 013).
//   Guardas (22023 sin ir a la BD): `emitidos` que no es arreglo, mas de 20 000 emitidos, o un monto que no es cadena ni null (nunca number).
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { errorPg, txFalso } from "../trabajos/soporte-prueba";
import {
  abrirArnes,
  sembrarTrabajo,
  UUID,
  type Arnes,
  type ClienteSembrado,
  type Estudio,
} from "../prorrata/soporte-prueba";
import type { Tx } from "../with-tenant";
import { leerUltimoCruce, registrarCruce, type EmitidoNuevo } from "./cruce";
import { VentasRepoError } from "./errores";

const CLIENTE = "00000000-0000-4000-8000-0000000000c1";
const TRABAJO = "00000000-0000-4000-8000-0000000000e1";
const CRUCE = "00000000-0000-4000-8000-0000000000d1";

/** Un emitido valido (la boleta B001-291 del caso real); `o` pisa los valores por omision. */
function emitido(o: Partial<EmitidoNuevo> = {}): EmitidoNuevo {
  return {
    tipo: "03",
    serie: "B001",
    numero: "291",
    clave: "03|B001|291",
    fechaEmision: "2026-10-15",
    tipoDocReceptor: "1",
    docReceptor: "12345678",
    nombreReceptor: "Cliente de prueba",
    moneda: "PEN",
    tipoCambio: null,
    baseGravada: "100.00",
    igv: "18.00",
    exonerada: "0.00",
    inafecta: "0.00",
    isc: null,
    icbper: null,
    otros: null,
    total: "118.00",
    estado: "vigente",
    fuente: "portal",
    ...o,
  };
}

/** Las filas de la BD (snake_case) que corresponden a `emitido()`: lo que devolveria la consulta de lectura. */
const filaBd = (e: EmitidoNuevo = emitido()) => ({
  tipo: e.tipo,
  serie: e.serie,
  numero: e.numero,
  clave: e.clave,
  fecha_emision: e.fechaEmision,
  tipo_doc_receptor: e.tipoDocReceptor,
  doc_receptor: e.docReceptor,
  nombre_receptor: e.nombreReceptor,
  moneda: e.moneda,
  tipo_cambio: e.tipoCambio,
  base_gravada: e.baseGravada,
  igv: e.igv,
  exonerada: e.exonerada,
  inafecta: e.inafecta,
  isc: e.isc,
  icbper: e.icbper,
  otros: e.otros,
  total: e.total,
  estado: e.estado,
  fuente: e.fuente,
});

const entrada = (emitidos: EmitidoNuevo[] = [emitido()]) => ({
  clienteId: CLIENTE,
  periodo: "202610",
  trabajoId: TRABAJO,
  emitidos,
});

async function falla(p: Promise<unknown>): Promise<VentasRepoError> {
  try {
    await p;
  } catch (e) {
    if (!(e instanceof VentasRepoError)) throw e;
    return e;
  }
  throw new Error("se esperaba un VentasRepoError y no fallo");
}

// =================================================================================================
describe("registrarCruce con tx falsa (D-3)", () => {
  it("hace una sola consulta: venta_cruce_registrar con cliente, periodo, trabajo y la lista como JSON, y devuelve el id del encabezado", async () => {
    const { tx, llamadas } = txFalso({ rows: [{ id: CRUCE }] });
    const id = await registrarCruce(
      tx,
      entrada([
        emitido(),
        emitido({
          tipo: "07",
          serie: "BC01",
          numero: "7",
          clave: "07|BC01|7",
          total: "-118.00",
          baseGravada: "-100.00",
          igv: "-18.00",
        }),
      ]),
    );
    expect(id).toBe(CRUCE);
    expect(llamadas).toHaveLength(1);
    expect(llamadas[0]!.texto).toMatch(/venta_cruce_registrar/);
    expect(llamadas[0]!.texto).toMatch(/\$4::jsonb/);
    const [cliente, periodo, trabajo, json] = llamadas[0]!.valores;
    expect([cliente, periodo, trabajo]).toEqual([CLIENTE, "202610", TRABAJO]);
    expect(typeof json).toBe("string");
    const lista = JSON.parse(json as string);
    expect(lista).toHaveLength(2);
    expect(lista[1]).toEqual({
      tipo: "07",
      serie: "BC01",
      numero: "7",
      clave: "07|BC01|7",
      fecha_emision: "2026-10-15",
      tipo_doc_receptor: "1",
      doc_receptor: "12345678",
      nombre_receptor: "Cliente de prueba",
      moneda: "PEN",
      tipo_cambio: null,
      base_gravada: "-100.00",
      igv: "-18.00",
      exonerada: "0.00",
      inafecta: "0.00",
      isc: null,
      icbper: null,
      otros: null,
      total: "-118.00",
      estado: "vigente",
      fuente: "portal",
    });
  });

  it("los montos y el tipo de cambio viajan como cadenas, sin pasar por number (3.752 y 999999999999.99 exactos); null sigue null", async () => {
    const { tx, llamadas } = txFalso({ rows: [{ id: CRUCE }] });
    await registrarCruce(
      tx,
      entrada([
        emitido({
          moneda: "USD",
          tipoCambio: "3.752",
          baseGravada: "999999999999.99",
          igv: null,
          total: "999999999999.99",
        }),
      ]),
    );
    const json = llamadas[0]!.valores[3] as string;
    expect(json).toContain('"tipo_cambio":"3.752"');
    expect(json).toContain('"base_gravada":"999999999999.99"');
    expect(json).toContain('"igv":null');
    expect(json).not.toMatch(/"(total|base_gravada|igv|tipo_cambio)":\s*-?\d/);
  });

  it("una lista vacia es valida: se llama a la funcion con []", async () => {
    const { tx, llamadas } = txFalso({ rows: [{ id: CRUCE }] });
    await registrarCruce(tx, entrada([]));
    expect(JSON.parse(llamadas[0]!.valores[3] as string)).toEqual([]);
  });

  it("no pone el RUC ni la credencial en la consulta: solo ids, periodo y la lista", async () => {
    const { tx, llamadas } = txFalso({ rows: [{ id: CRUCE }] });
    await registrarCruce(tx, entrada());
    expect(llamadas[0]!.valores).toHaveLength(4);
  });
});

describe("registrarCruce: guardas de entrada (22023 sin ir a la BD)", () => {
  it("emitidos que no es un arreglo da 22023 sin consultar", async () => {
    for (const malo of [null, undefined, {}, "x", 5]) {
      const { tx, llamadas } = txFalso({ rows: [{ id: CRUCE }] });
      const e = await falla(
        registrarCruce(tx, { ...entrada(), emitidos: malo as never }),
      );
      expect(e.codigo).toBe("22023");
      expect(llamadas).toHaveLength(0);
    }
  });

  it("mas de 20 000 emitidos da 22023 sin consultar; 20 000 si se envian", async () => {
    const f = emitido();
    const { tx, llamadas } = txFalso({ rows: [{ id: CRUCE }] });
    const e = await falla(
      registrarCruce(tx, entrada(new Array<EmitidoNuevo>(20_001).fill(f))),
    );
    expect(e.codigo).toBe("22023");
    expect(llamadas).toHaveLength(0);
    const ok = txFalso({ rows: [{ id: CRUCE }] });
    await registrarCruce(
      ok.tx,
      entrada(new Array<EmitidoNuevo>(20_000).fill(f)),
    );
    expect(ok.llamadas).toHaveLength(1);
  });

  it("un monto o tipo de cambio que es number (no cadena) da 22023 sin consultar", async () => {
    for (const campo of [
      "baseGravada",
      "igv",
      "total",
      "tipoCambio",
      "otros",
    ]) {
      const { tx, llamadas } = txFalso({ rows: [{ id: CRUCE }] });
      const e = await falla(
        registrarCruce(
          tx,
          entrada([emitido({ [campo]: 118 } as Partial<EmitidoNuevo>)]),
        ),
      );
      expect(e.codigo, campo).toBe("22023");
      expect(llamadas, campo).toHaveLength(0);
    }
  });

  it("un total ausente (undefined o null) da 22023 sin consultar", async () => {
    for (const total of [undefined, null]) {
      const { tx, llamadas } = txFalso({ rows: [{ id: CRUCE }] });
      const e = await falla(
        registrarCruce(
          tx,
          entrada([emitido({ total } as unknown as Partial<EmitidoNuevo>)]),
        ),
      );
      expect(e.codigo).toBe("22023");
      expect(llamadas).toHaveLength(0);
    }
  });
});

// =================================================================================================
describe("leerUltimoCruce con tx falsa", () => {
  const cabecera = (o: Record<string, unknown> = {}) => ({
    id: CRUCE,
    periodo: "202610",
    trabajo_id: TRABAJO,
    ejecutado_en: new Date("2026-11-29T15:00:00Z"),
    emitidos: 2,
    vigentes: 1,
    anulados: 1,
    ...o,
  });

  it("lee el encabezado mas reciente y sus filas con dos consultas de solo lectura; mapea a camelCase con montos en cadena", async () => {
    const a = emitido();
    const b = emitido({
      tipo: "07",
      serie: "BC01",
      numero: "7",
      clave: "07|BC01|7",
      total: "-118.00",
      estado: "anulado",
      fuente: "sistema_propio",
      moneda: "USD",
      tipoCambio: "3.752",
    });
    const { tx, llamadas } = txFalso(
      { rows: [cabecera()] },
      { rows: [filaBd(a), filaBd(b)] },
    );
    const c = await leerUltimoCruce(tx, CLIENTE, "202610");
    expect(llamadas).toHaveLength(2);
    expect(llamadas[0]!.valores).toEqual([CLIENTE, "202610"]);
    expect(llamadas[1]!.valores).toEqual([CRUCE]);
    for (const l of llamadas) {
      expect(l.texto).not.toMatch(/\b(insert|update|delete)\b/i);
      expect(l.texto).toMatch(/venta_cruce/);
    }
    expect(llamadas[0]!.texto).toMatch(/order by[^]*ejecutado_en\s+desc/i);
    expect(llamadas[0]!.texto).toMatch(/limit 1/i);
    expect(llamadas[1]!.texto).toMatch(/venta_cruce_emitido/);
    expect(c).not.toBeNull();
    expect(c).toMatchObject({
      id: CRUCE,
      periodo: "202610",
      trabajoId: TRABAJO,
      emitidos: 2,
      vigentes: 1,
      anulados: 1,
    });
    expect(c!.ejecutadoEn).toEqual(new Date("2026-11-29T15:00:00Z"));
    expect(c!.filas).toHaveLength(2);
    expect(c!.filas[0]).toEqual(a);
    expect(c!.filas[1]).toEqual(b);
    expect(typeof c!.filas[1]!.total).toBe("string");
    expect(typeof c!.filas[1]!.tipoCambio).toBe("string");
  });

  it("sin encabezado devuelve null y no hace la segunda consulta", async () => {
    const { tx, llamadas } = txFalso({ rows: [] });
    expect(await leerUltimoCruce(tx, CLIENTE, "202610")).toBeNull();
    expect(llamadas).toHaveLength(1);
  });

  it("un cliente que no es uuid devuelve null sin consultar", async () => {
    const { tx, llamadas } = txFalso({ rows: [cabecera()] });
    expect(await leerUltimoCruce(tx, "no-es-uuid", "202610")).toBeNull();
    expect(llamadas).toHaveLength(0);
  });

  it("un cruce sin emitidos devuelve filas vacias", async () => {
    const { tx } = txFalso(
      { rows: [cabecera({ emitidos: 0, vigentes: 0, anulados: 0 })] },
      { rows: [] },
    );
    const c = await leerUltimoCruce(tx, CLIENTE, "202610");
    expect(c).toMatchObject({ emitidos: 0, filas: [] });
  });
});

// =================================================================================================
describe.each([
  ["registrarCruce", (tx: never) => registrarCruce(tx, entrada())],
  ["leerUltimoCruce", (tx: never) => leerUltimoCruce(tx, CLIENTE, "202610")],
] as const)("traduccion de errores: %s", (_nombre, llamar) => {
  const CANARIO = "CANARIO-DOC-20999888777-NOMBRE-CANARIO-035-MONTO-987654.32";
  it.each(["P0002", "22023", "42501", "23514", "40001", "42P01", "42883"])(
    "conserva solo el SQLSTATE %s",
    async (codigo) => {
      const { tx } = txFalso(errorPg(codigo, CANARIO));
      const e = await falla(llamar(tx));
      expect(e.codigo).toBe(codigo);
      expect(e.message).not.toContain(CANARIO);
      expect(
        JSON.stringify({ ...e, message: e.message, stack: undefined }),
      ).not.toContain(CANARIO);
      expect(
        Object.keys(e).filter((k) =>
          [
            "detail",
            "where",
            "constraint",
            "table",
            "column",
            "cause",
          ].includes(k),
        ),
      ).toEqual([]);
    },
  );

  it("un error sin SQLSTATE sale como «desconocido», sin filtrar el mensaje", async () => {
    const { tx } = txFalso(new Error(`fallo con ${CANARIO}`));
    const e = await falla(llamar(tx));
    expect(e.codigo).toBe("desconocido");
    expect(e.message).not.toContain(CANARIO);
  });
});

// =================================================================================================
// Contra la BD real. `sembrarEstudio` no conoce las tablas de 0089: la limpieza de esta suite las borra antes (sin disparadores).
describe("registrar y leer contra la BD real (CA-4, CA-7)", () => {
  let h: Arnes;
  const estudios: Estudio[] = [];

  beforeAll(async () => {
    h = await abrirArnes();
    estudios.push(h.A, h.B);
  }, 60_000);

  afterAll(async () => {
    if (h === undefined) return;
    await borrarCruces(
      h.admin,
      estudios.map((e) => e.tenantId),
    );
    await h.cerrar();
  });

  async function borrarCruces(admin: Pool, tenants: string[]): Promise<void> {
    const c = await admin.connect();
    try {
      await c.query("SET session_replication_role = replica");
      await c
        .query(
          "delete from venta_cruce_emitido where tenant_id = any($1::uuid[])",
          [tenants],
        )
        .catch(() => undefined);
      await c
        .query("delete from venta_cruce where tenant_id = any($1::uuid[])", [
          tenants,
        ])
        .catch(() => undefined);
    } finally {
      c.release(true);
    }
  }

  const registrarComoWorker = async (
    e: Estudio,
    c: ClienteSembrado,
    emitidos: EmitidoNuevo[],
    periodo = "202610",
  ): Promise<string> => {
    const trabajoId = await sembrarTrabajo(
      h.admin,
      e,
      c,
      periodo,
      "sol.ventas.cruzar",
    );
    return h.worker.withTenant({ tenantId: e.tenantId, trabajoId }, (tx: Tx) =>
      registrarCruce(tx, { clienteId: c.id, periodo, trabajoId, emitidos }),
    );
  };

  it("el worker registra y el backend lee el cruce exacto: montos con signo y escala, tipo de cambio de 3 decimales, nulos y fecha", async () => {
    const c = await h.A.nuevoCliente();
    const filas = [
      emitido(),
      emitido({
        tipo: "07",
        serie: "BC01",
        numero: "7",
        clave: "07|BC01|7",
        baseGravada: "-100.00",
        igv: "-18.00",
        total: "-118.00",
      }),
      emitido({
        tipo: "01",
        serie: "F001",
        numero: "00291",
        clave: "01|F001|291",
        moneda: "USD",
        tipoCambio: "3.752",
        tipoDocReceptor: "6",
        docReceptor: "20999888777",
        nombreReceptor: "<script>alert(1)</script>",
        exonerada: null,
        inafecta: null,
        estado: "anulado",
        fuente: "sistema_propio",
      }),
    ];
    const id = await registrarComoWorker(h.A, c, filas);
    expect(id).toMatch(UUID);
    const leido = await h.comoDueno((tx) =>
      leerUltimoCruce(tx, c.id, "202610"),
    );
    expect(leido).not.toBeNull();
    expect(leido).toMatchObject({
      id,
      periodo: "202610",
      emitidos: 3,
      vigentes: 2,
      anulados: 1,
    });
    expect(leido!.ejecutadoEn).toBeInstanceOf(Date);
    expect(leido!.trabajoId).toMatch(UUID);
    expect(leido!.filas).toHaveLength(3);
    const clave = (f: { clave: string }) => f.clave;
    const porClave = Object.fromEntries(leido!.filas.map((f) => [clave(f), f]));
    expect(porClave["03|B001|291"]).toEqual(filas[0]);
    expect(porClave["07|BC01|7"]).toEqual(filas[1]);
    expect(porClave["01|F001|291"]).toEqual({
      ...filas[2],
      exonerada: null,
      inafecta: null,
    });
  });

  it("repetir el cruce deja dos encabezados y leerUltimoCruce devuelve el mas reciente con sus propias filas", async () => {
    const c = await h.A.nuevoCliente();
    const primero = await registrarComoWorker(h.A, c, [emitido()]);
    const segundo = await registrarComoWorker(h.A, c, [
      emitido(),
      emitido({ numero: "293", clave: "03|B001|293" }),
    ]);
    expect(segundo).not.toBe(primero);
    const n = await h.admin.query(
      "select count(*)::int as n from venta_cruce where cliente_id = $1",
      [c.id],
    );
    expect(n.rows[0].n).toBe(2);
    const ultimo = await h.comoDueno((tx) =>
      leerUltimoCruce(tx, c.id, "202610"),
    );
    expect(ultimo!.id).toBe(segundo);
    expect(ultimo!.filas).toHaveLength(2);
  });

  it("sin cruce del cliente y periodo devuelve null; otro periodo no mezcla", async () => {
    const c = await h.A.nuevoCliente();
    expect(
      await h.comoDueno((tx) => leerUltimoCruce(tx, c.id, "202610")),
    ).toBeNull();
    await registrarComoWorker(h.A, c, [emitido()], "202609");
    expect(
      await h.comoDueno((tx) => leerUltimoCruce(tx, c.id, "202610")),
    ).toBeNull();
    expect(
      (await h.comoDueno((tx) => leerUltimoCruce(tx, c.id, "202609")))!
        .emitidos,
    ).toBe(1);
  });

  it("el backend de otro estudio no ve el cruce (RLS) aunque exista", async () => {
    const c = await h.A.nuevoCliente();
    await registrarComoWorker(h.A, c, [emitido()]);
    expect(
      await h.comoDueno((tx) => leerUltimoCruce(tx, c.id, "202610"), h.B),
    ).toBeNull();
    const crudo = await h.admin.query(
      "select count(*)::int as n from venta_cruce where cliente_id = $1",
      [c.id],
    );
    expect(crudo.rows[0].n).toBe(1);
  });

  it("registrar con un cliente de otro estudio da P0002 y no escribe", async () => {
    const ajeno = await h.B.nuevoCliente();
    const trabajoId = await sembrarTrabajo(
      h.admin,
      h.A,
      await h.A.nuevoCliente(),
      "202610",
      "sol.ventas.cruzar",
    );
    const e = await falla(
      h.worker.withTenant({ tenantId: h.A.tenantId, trabajoId }, (tx: Tx) =>
        registrarCruce(tx, {
          clienteId: ajeno.id,
          periodo: "202610",
          trabajoId,
          emitidos: [emitido()],
        }),
      ),
    );
    expect(e.codigo).toBe("P0002");
    const n = await h.admin.query(
      "select count(*)::int as n from venta_cruce where cliente_id = $1",
      [ajeno.id],
    );
    expect(n.rows[0].n).toBe(0);
  });

  it("una fila invalida da 22023 desde la BD (no solo desde la guarda) y no guarda nada", async () => {
    const c = await h.A.nuevoCliente();
    const e = await falla(
      registrarComoWorker(h.A, c, [
        emitido(),
        emitido({ numero: "292", clave: "03|B001|292", baseGravada: "1.234" }),
      ]),
    );
    expect(e.codigo).toBe("22023");
    const n = await h.admin.query(
      "select count(*)::int as n from venta_cruce where cliente_id = $1",
      [c.id],
    );
    expect(n.rows[0].n).toBe(0);
  });
});
