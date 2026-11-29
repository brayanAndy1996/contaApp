// Spec 035 (T3, rojo): la funcion acotada `venta_cruce_registrar` de la migracion 0089 en BD real (D-3, D-4, D-9; CA-4, CA-7, CA-8).
// Catalogo (SECURITY DEFINER de contapp_migrator, search_path fijo, EXECUTE solo contapp_worker), quien llama (42501), cliente ajeno o
// inexistente (P0002), validacion todo o nada (22023), un encabezado nuevo por llamada, montos NUMERIC(14,2) y nulos exactos, no toca
// `venta`, tope de 20 000 emitidos y auditoria `ventas.cruce_ejecutado` solo con conteos. Contrato en `venta-cruce-soporte.ts`.
// Hasta T9 fallan por funcion o tabla inexistente (42883, 42P01).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool } from "pg";
import { abrirAdmin } from "./auth-soporte";
import { type ContappDb } from "./soporte";
import { crearDb } from "./trabajos-soporte";
import {
  argsRegistrar,
  CANARIO,
  codigoDe,
  comoRolSql,
  conExecute,
  EJECUTA,
  emitido,
  EscenarioCruce,
  FIRMA,
  infoFuncion,
  llamar,
  ROLES_FUNCION,
  SQL_REGISTRAR,
  TOPE,
  variosEmitidos,
  type ArgsRegistrar,
  type ClientePrueba,
  type Llamada,
} from "./venta-cruce-soporte";

let admin: Pool;
let ec: EscenarioCruce;
let backend: ContappDb;
let worker: ContappDb;
let X: string;
let Y: string;
let ux: string; // contador activo de X
let cy: ClientePrueba; // cliente de Y

beforeAll(async () => {
  admin = abrirAdmin(8);
  ec = new EscenarioCruce(admin);
  X = (await ec.estudio()).id;
  Y = (await ec.estudio()).id;
  ux = await ec.usuarioDe(X);
  cy = await ec.cliente(Y);
  backend = crearDb("contapp_backend", 4);
  worker = crearDb("contapp_worker", 4);
});
afterAll(async () => {
  await ec?.limpiar();
  await Promise.all(
    [backend?.close(), worker?.close(), ec?.cerrar()].map((p) =>
      p?.catch(() => undefined),
    ),
  );
  await admin?.end();
});

// ---- Ayudas --------------------------------------------------------------------------------------------------------------------
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function filas(r: Llamada): any[] {
  if (!r.ok) throw new Error(`${r.code}: ${r.message}`);
  return r.rows;
}
const cod = (r: Llamada) => codigoDe(r);

interface Esc {
  c: ClientePrueba;
  job: string;
}
/** Cliente nuevo de X con un trabajo `sol.ventas.cruzar` en ejecucion para `periodo` (por omision 202610). */
async function escenario(periodo = "202610"): Promise<Esc> {
  const c = await ec.cliente(X);
  return { c, job: await ec.jobCruce(X, c, { periodo }) };
}
const registrar = (e: Esc, a: ArgsRegistrar = {}, revertir = false) =>
  llamar(
    worker,
    { tenantId: X, trabajoId: e.job },
    SQL_REGISTRAR,
    argsRegistrar(e.c, e.job, a),
    { revertir },
  );
/** Dos filas validas y la `mala` en medio: si la funcion valida todo o nada, no queda ni la primera. */
const conFilaMala = (mala: Record<string, unknown>) => [
  emitido({ numero: "290" }),
  mala,
  emitido({ numero: "292" }),
];

// =================================================================================================
describe("0089 · venta_cruce_registrar en el catalogo (CA-7)", () => {
  it(`${FIRMA}: SECURITY DEFINER de contapp_migrator, search_path fijo, sin PUBLIC; solo ${EJECUTA} la ejecuta`, async () => {
    const i = await infoFuncion(admin, FIRMA).catch(() => {
      throw new Error(`falta la funcion ${FIRMA} (migracion 0089)`);
    });
    expect(i).toEqual({
      secdef: true,
      config: ["search_path=pg_catalog, pg_temp"],
      dueno: "contapp_migrator",
      duenoSuper: false,
      duenoBypass: false,
    });
    expect(await conExecute(admin, FIRMA, ROLES_FUNCION)).toEqual([EJECUTA]);
  });

  it("devuelve uuid", async () => {
    const r = await admin.query(
      "select pg_get_function_result(to_regprocedure($1)) as r",
      [`public.${FIRMA}`],
    );
    expect(r.rows[0]?.r, `falta la funcion ${FIRMA}`).toBe("uuid");
  });
});

// =================================================================================================
describe("0089 · quien llama: estudio en la sesion y rol (42501)", () => {
  let e: Esc;
  beforeAll(async () => {
    e = await escenario();
  });

  it("sin estudio en la sesion, el rol equivocado (backend) y contapp_app dan 42501", async () => {
    const valores = argsRegistrar(e.c, e.job);
    const sinEstudio = await comoRolSql(
      admin,
      EJECUTA,
      { tenantId: null },
      SQL_REGISTRAR,
      valores,
    );
    expect(sinEstudio.ok ? "ok" : sinEstudio.code, "sin estudio").toBe("42501");
    for (const rol of ["contapp_backend", "contapp_app"]) {
      const x = await comoRolSql(
        admin,
        rol,
        { tenantId: X, userId: ux },
        SQL_REGISTRAR,
        valores,
      );
      expect(x.ok ? "ok" : x.code, `rol ${rol}`).toBe("42501");
    }
    expect(await ec.totales(e.c.id)).toEqual({
      venta_cruce: 0,
      venta_cruce_emitido: 0,
    });
  });

  it("el backend, por withTenant, tampoco puede ejecutarla (sin EXECUTE)", async () => {
    const r = await llamar(
      backend,
      { tenantId: X, userId: ux },
      SQL_REGISTRAR,
      argsRegistrar(e.c, e.job),
    );
    expect(cod(r)).toBe("42501");
  });
});

// =================================================================================================
describe("0089 · cliente ajeno o inexistente (P0002), sin filas", () => {
  it("un cliente de otro estudio da P0002 y no escribe nada en ninguno de los dos estudios", async () => {
    const e = await escenario();
    const antesX = await ec.totalesDelEstudio(X);
    const antesY = await ec.totalesDelEstudio(Y);
    const r = await llamar(
      worker,
      { tenantId: X, trabajoId: e.job },
      SQL_REGISTRAR,
      argsRegistrar(cy, e.job),
    );
    expect(cod(r)).toBe("P0002");
    expect(await ec.totalesDelEstudio(X)).toEqual(antesX);
    expect(await ec.totalesDelEstudio(Y)).toEqual(antesY);
    expect(await ec.cruces(cy.id)).toEqual([]);
  });

  it("el worker de otro estudio con un cliente del estudio X da P0002 y no escribe", async () => {
    const e = await escenario();
    const antes = await ec.totales(e.c.id);
    const r = await llamar(
      worker,
      { tenantId: Y },
      SQL_REGISTRAR,
      argsRegistrar(e.c, e.job),
    );
    expect(cod(r)).toBe("P0002");
    expect(await ec.totales(e.c.id)).toEqual(antes);
  });

  it("un cliente inexistente da P0002", async () => {
    const e = await escenario();
    const r = await llamar(
      worker,
      { tenantId: X, trabajoId: e.job },
      SQL_REGISTRAR,
      argsRegistrar("00000000-0000-4000-8000-0000000000cc", e.job),
    );
    expect(cod(r)).toBe("P0002");
  });
});

// =================================================================================================
describe("venta_cruce_registrar · registrar (D-3, D-4, CA-4, CA-7)", () => {
  it("inserta el encabezado con sus conteos y una fila por emitido; devuelve el uuid del encabezado", async () => {
    const e = await escenario();
    const r = await registrar(e, {
      emitidos: [
        emitido({ numero: "291" }),
        emitido({ tipo: "07", serie: "BC01", numero: "7", total: "-118.00" }),
        emitido({ numero: "400", estado: "anulado", fuente: "sistema_propio" }),
      ],
    });
    const id = filas(r)[0].id as string;
    expect(id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    const cs = await ec.cruces(e.c.id);
    expect(cs).toHaveLength(1);
    expect(cs[0]).toMatchObject({
      id,
      tenant_id: X,
      cliente_id: e.c.id,
      periodo: "202610",
      trabajo_id: e.job,
      emitidos: 3,
      vigentes: 2,
      anulados: 1,
    });
    expect(cs[0]!.ejecutado_en).toBeInstanceOf(Date);
    const es = await ec.emitidosDe(id);
    expect(es).toHaveLength(3);
    for (const f of es) expect(f.tenant_id).toBe(X);
    expect(es.map((f) => `${f.tipo}-${f.serie}-${f.numero}`).sort()).toEqual([
      "03-B001-291",
      "03-B001-400",
      "07-BC01-7",
    ]);
  });

  it("guarda cada campo tal cual: clave, fecha, receptor, moneda, tipo de cambio de 3 decimales, estado y fuente", async () => {
    const e = await escenario();
    const id = filas(
      await registrar(e, {
        emitidos: [
          emitido({
            tipo: "01",
            serie: "F001",
            numero: "00291",
            clave: "01|F001|291",
            fecha: "2026-10-31",
            tipoDocReceptor: "6",
            docReceptor: "20999888777",
            nombreReceptor: "Zapaterias del Sur SAC",
            moneda: "USD",
            tipoCambio: "3.752",
            baseGravada: "1000.00",
            igv: "180.00",
            total: "1180.00",
            estado: "anulado",
            fuente: "sistema_propio",
          }),
        ],
      }),
    )[0].id as string;
    const [f] = await ec.emitidosDe(id);
    expect(f).toMatchObject({
      tipo: "01",
      serie: "F001",
      numero: "00291",
      clave: "01|F001|291",
      fecha_txt: "2026-10-31",
      tipo_doc_receptor: "6",
      doc_receptor: "20999888777",
      nombre_receptor: "Zapaterias del Sur SAC",
      moneda: "USD",
      tipo_cambio: "3.752",
      base_gravada: "1000.00",
      igv: "180.00",
      total: "1180.00",
      estado: "anulado",
      fuente: "sistema_propio",
    });
  });

  it("montos exactos con signo y 12 enteros; los componentes que SOL no da quedan NULL (no 0.00); un 0.00 que SOL si da queda 0.00", async () => {
    const e = await escenario();
    const id = filas(
      await registrar(e, {
        emitidos: [
          emitido({
            numero: "1",
            baseGravada: "999999999999.99",
            igv: "-250.50",
            exonerada: "0.00",
            inafecta: null,
            isc: null,
            icbper: "0.50",
            otros: null,
            total: "123456789012.34",
          }),
          emitido({
            tipo: "07",
            numero: "2",
            baseGravada: "-100.00",
            igv: "-18.00",
            exonerada: null,
            inafecta: null,
            total: "-118.00",
          }),
        ],
      }),
    )[0].id as string;
    const es = await ec.emitidosDe(id);
    const a = es.find((f) => f.numero === "1")!;
    const b = es.find((f) => f.numero === "2")!;
    expect(a).toMatchObject({
      base_gravada: "999999999999.99",
      igv: "-250.50",
      exonerada: "0.00",
      inafecta: null,
      isc: null,
      icbper: "0.50",
      otros: null,
      total: "123456789012.34",
      tipo_cambio: null,
    });
    expect(b).toMatchObject({
      base_gravada: "-100.00",
      igv: "-18.00",
      exonerada: null,
      inafecta: null,
      total: "-118.00",
    });
  });

  it("normaliza a la escala de la columna: «118» queda 118.00 y «3.75» queda 3.750 (sin perder ni inventar decimales)", async () => {
    const e = await escenario();
    const id = filas(
      await registrar(e, {
        emitidos: [
          emitido({
            moneda: "USD",
            tipoCambio: "3.75",
            baseGravada: "100",
            igv: "18.5",
            total: "118.5",
          }),
        ],
      }),
    )[0].id as string;
    const [f] = await ec.emitidosDe(id);
    expect(f).toMatchObject({
      tipo_cambio: "3.750",
      base_gravada: "100.00",
      igv: "18.50",
      total: "118.50",
    });
  });

  it("una lista vacia es valida: encabezado con 0, 0, 0 y ninguna fila (todo lo emitido ya esta en la propuesta)", async () => {
    const e = await escenario();
    const id = filas(await registrar(e, { emitidos: [] }))[0].id as string;
    expect((await ec.cruces(e.c.id))[0]).toMatchObject({
      id,
      emitidos: 0,
      vigentes: 0,
      anulados: 0,
    });
    expect(await ec.emitidosDe(id)).toEqual([]);
  });

  it("dos llamadas dejan dos encabezados distintos, cada uno con sus propias filas (repetir el cruce no pisa el anterior)", async () => {
    const e = await escenario();
    const a = filas(
      await registrar(e, { emitidos: [emitido({ numero: "291" })] }),
    )[0].id as string;
    const b = filas(
      await registrar(e, {
        emitidos: [emitido({ numero: "291" }), emitido({ numero: "293" })],
      }),
    )[0].id as string;
    expect(a).not.toBe(b);
    const cs = await ec.cruces(e.c.id);
    expect(cs.map((c) => c.id).sort()).toEqual([a, b].sort());
    expect(await ec.emitidosDe(a)).toHaveLength(1);
    expect(await ec.emitidosDe(b)).toHaveLength(2);
    expect(await ec.totales(e.c.id)).toEqual({
      venta_cruce: 2,
      venta_cruce_emitido: 3,
    });
  });

  it("escribe solo en el cliente pedido: otro cliente del mismo estudio y otro periodo del mismo cliente quedan intactos", async () => {
    const e = await escenario();
    const otro = await ec.cliente(X);
    await ec.cruce(X, otro);
    const antesOtro = await ec.totales(otro.id);
    filas(await registrar(e, { periodo: "202609" }));
    filas(await registrar(e, { periodo: "202610" }));
    expect(await ec.totales(otro.id)).toEqual(antesOtro);
    expect((await ec.cruces(e.c.id)).map((c) => c.periodo).sort()).toEqual([
      "202609",
      "202610",
    ]);
  });

  it("no toca ventas, exclusiones, estado del periodo ni propuestas: ni crea ni cambia filas", async () => {
    const e = await escenario();
    await ec.venta(X, e.c, { periodo: "202610", numero: "290" });
    await ec.venta(X, e.c, {
      periodo: "202610",
      numero: "292",
      origen: "manual",
    });
    const antes = await ec.contadoresAjenos(X);
    const filasVenta = (
      await admin.query(
        "select id, clave, total, origen from venta where cliente_id = $1 order by clave",
        [e.c.id],
      )
    ).rows;
    expect(filas(await registrar(e, { emitidos: [emitido()] }))).toHaveLength(
      1,
    );
    expect(await ec.contadoresAjenos(X)).toEqual(antes);
    expect(
      (
        await admin.query(
          "select id, clave, total, origen from venta where cliente_id = $1 order by clave",
          [e.c.id],
        )
      ).rows,
    ).toEqual(filasVenta);
  });

  it("corre sin SAVEPOINT y confirma con la transaccion del worker (la fila queda para el backend del estudio)", async () => {
    const e = await escenario();
    const id = filas(await registrar(e))[0].id as string;
    const visto = await backend.withTenant({ tenantId: X, userId: ux }, (tx) =>
      tx.query("select emitidos from venta_cruce where id = $1", [id]),
    );
    expect(visto.rows).toEqual([{ emitidos: 1 }]);
  });
});

// =================================================================================================
describe("venta_cruce_registrar · todo o nada: entrada invalida da 22023 y no escribe (CA-4)", () => {
  /** Cada caso es una lista con una fila mala entre dos buenas, o un `emitidos` que no es una lista. */
  const casos: [string, () => unknown][] = [
    [
      "total nulo",
      () => conFilaMala({ ...emitido({ numero: "291" }), total: null }),
    ],
    [
      "total ausente",
      () => {
        const f = emitido({ numero: "291" });
        delete f.total;
        return conFilaMala(f);
      },
    ],
    [
      "total que no es decimal",
      () => conFilaMala(emitido({ numero: "291", total: "abc" })),
    ],
    ["total vacio", () => conFilaMala(emitido({ numero: "291", total: "" }))],
    [
      "monto con 3 decimales (no se redondea en silencio)",
      () => conFilaMala(emitido({ numero: "291", baseGravada: "1.234" })),
    ],
    [
      "monto fuera de NUMERIC(14,2)",
      () => conFilaMala(emitido({ numero: "291", total: "1000000000000.00" })),
    ],
    [
      "monto con notacion cientifica",
      () => conFilaMala(emitido({ numero: "291", igv: "1e3" })),
    ],
    [
      "tipo de cambio con 4 decimales",
      () =>
        conFilaMala(
          emitido({ numero: "291", moneda: "USD", tipoCambio: "3.7521" }),
        ),
    ],
    [
      "tipo de cambio fuera de NUMERIC(7,3)",
      () =>
        conFilaMala(
          emitido({ numero: "291", moneda: "USD", tipoCambio: "10000.000" }),
        ),
    ],
    [
      "estado fuera de vigente|anulado",
      () => conFilaMala(emitido({ numero: "291", estado: "activo" as never })),
    ],
    [
      "fuente fuera de portal|sistema_propio",
      () => conFilaMala(emitido({ numero: "291", fuente: "sol" as never })),
    ],
    [
      "moneda fuera de PEN|USD",
      () => conFilaMala(emitido({ numero: "291", moneda: "EUR" as never })),
    ],
    [
      "fecha que no existe",
      () => conFilaMala(emitido({ numero: "291", fecha: "2026-13-45" })),
    ],
    [
      "fecha que no es fecha",
      () => conFilaMala(emitido({ numero: "291", fecha: "ayer" })),
    ],
    [
      "tipo ausente",
      () => conFilaMala({ ...emitido({ numero: "291" }), tipo: null }),
    ],
    [
      "serie ausente",
      () => conFilaMala({ ...emitido({ numero: "291" }), serie: null }),
    ],
    [
      "numero ausente",
      () => conFilaMala({ ...emitido({ numero: "291" }), numero: null }),
    ],
    [
      "clave ausente",
      () => conFilaMala({ ...emitido({ numero: "291" }), clave: null }),
    ],
    [
      "documento del receptor ausente",
      () => conFilaMala({ ...emitido({ numero: "291" }), doc_receptor: null }),
    ],
    ["un elemento que no es objeto (numero)", () => conFilaMala(5 as never)],
    [
      "un elemento que no es objeto (texto)",
      () => conFilaMala("B001-291" as never),
    ],
    ["un elemento nulo", () => conFilaMala(null as never)],
    ["emitidos que es un objeto y no una lista", () => ({ ...emitido() })],
    ["emitidos que es un texto JSON", () => "B001-291"],
    ["emitidos nulo (NULL de SQL)", () => null],
  ];
  for (const [nombre, hacer] of casos) {
    it(`${nombre}: 22023 y no queda encabezado, fila ni auditoria`, async () => {
      const e = await escenario();
      const aud = (await ec.filas(X, "ventas.cruce_ejecutado")).length;
      const r = await registrar(e, { emitidos: hacer() });
      expect(cod(r)).toBe("22023");
      expect(await ec.totales(e.c.id)).toEqual({
        venta_cruce: 0,
        venta_cruce_emitido: 0,
      });
      expect((await ec.filas(X, "ventas.cruce_ejecutado")).length).toBe(aud);
    });
  }

  it("periodo mal formado (mes 13, texto, vacio) da 22023 y no escribe", async () => {
    const e = await escenario();
    for (const periodo of ["202613", "202600", "abcdef", "2026-1"]) {
      const r = await registrar(e, { periodo });
      expect(cod(r), periodo).toBe("22023");
    }
    expect(await ec.totales(e.c.id)).toEqual({
      venta_cruce: 0,
      venta_cruce_emitido: 0,
    });
  });

  it("una llamada mala despues de una buena no toca lo ya guardado", async () => {
    const e = await escenario();
    const id = filas(await registrar(e))[0].id as string;
    expect(
      cod(
        await registrar(e, {
          emitidos: conFilaMala({ ...emitido(), total: null }),
        }),
      ),
    ).toBe("22023");
    expect(await ec.totales(e.c.id)).toEqual({
      venta_cruce: 1,
      venta_cruce_emitido: 1,
    });
    expect((await ec.cruces(e.c.id))[0]!.id).toBe(id);
  });
});

// =================================================================================================
describe("venta_cruce_registrar · tope de 20 000 emitidos (D-3, CA-4)", () => {
  /** `n` emitidos generados en SQL (la lista no viaja por el cable). */
  const SQL_N = `select public.venta_cruce_registrar($1::uuid, '202610'::char(6), $2::uuid,
    (select coalesce(jsonb_agg(jsonb_build_object(
       'tipo', '01', 'serie', 'F001', 'numero', g::text, 'clave', '01|F001|' || g::text, 'fecha_emision', '2026-10-15',
       'tipo_doc_receptor', '6', 'doc_receptor', '20000000001', 'nombre_receptor', null::text, 'moneda', 'PEN',
       'tipo_cambio', null::text, 'base_gravada', '100.00', 'igv', '18.00', 'exonerada', '0.00', 'inafecta', '0.00',
       'isc', null::text, 'icbper', null::text, 'otros', null::text, 'total', '118.00', 'estado', 'vigente', 'fuente', 'portal')),
       '[]'::jsonb) from generate_series(1, $3::int) g)) as id`;
  const conN = (e: Esc, n: number) =>
    llamar(worker, { tenantId: X, trabajoId: e.job }, SQL_N, [
      e.c.id,
      e.job,
      n,
    ]);

  it("20 001 emitidos dan 22023 y no escriben nada", async () => {
    const e = await escenario();
    expect(cod(await conN(e, TOPE + 1))).toBe("22023");
    expect(await ec.totales(e.c.id)).toEqual({
      venta_cruce: 0,
      venta_cruce_emitido: 0,
    });
  }, 120_000);

  it("20 000 emitidos entran (el tope es inclusivo) con sus conteos", async () => {
    const e = await escenario();
    const id = filas(await conN(e, TOPE))[0].id as string;
    expect((await ec.cruces(e.c.id))[0]).toMatchObject({
      id,
      emitidos: TOPE,
      vigentes: TOPE,
      anulados: 0,
    });
    expect((await ec.totales(e.c.id)).venta_cruce_emitido).toBe(TOPE);
  }, 120_000);

  it("la lista generada con variosEmitidos (soporte) es de N distintos: sanidad del soporte", () => {
    const l = variosEmitidos(5);
    expect(new Set(l.map((f) => f.clave)).size).toBe(5);
  });
});

// =================================================================================================
describe("venta_cruce_registrar · auditoria ventas.cruce_ejecutado solo con conteos (D-9, CA-8)", () => {
  it("audita una fila por llamada con actor trabajo, el cliente, entidad venta_cruce y datos de solo conteos", async () => {
    const e = await escenario();
    const args: ArgsRegistrar = {
      emitidos: [
        emitido({
          numero: "291",
          docReceptor: CANARIO.docReceptor,
          nombreReceptor: CANARIO.nombre,
          baseGravada: CANARIO.base,
          igv: CANARIO.igv,
          total: CANARIO.total,
        }),
        emitido({ numero: "292", estado: "anulado" }),
      ],
    };
    const ids: string[] = [];
    const { filas: aud } = await ec.capturar(
      X,
      "ventas.cruce_ejecutado",
      async () => {
        ids.push(filas(await registrar(e, args))[0].id);
        ids.push(filas(await registrar(e, args))[0].id);
      },
    );
    expect(aud).toHaveLength(2);
    for (const [i, f] of aud.entries()) {
      expect(f.actor_tipo).toBe("trabajo");
      expect(f.trabajo_id).toBe(e.job);
      expect(f.cliente_id).toBe(e.c.id);
      expect(f.entidad).toBe("venta_cruce");
      expect(f.entidad_id).toBe(ids[i]);
      const claves = Object.keys(f.datos).sort();
      expect(claves).toEqual(
        expect.arrayContaining(["anulados", "emitidos", "vigentes"]),
      );
      for (const k of claves)
        expect(["anulados", "emitidos", "periodo", "vigentes"]).toContain(k);
      expect(f.datos.emitidos).toBe(2);
      expect(f.datos.vigentes).toBe(1);
      expect(f.datos.anulados).toBe(1);
      const t = JSON.stringify(f.datos);
      for (const p of [
        e.c.ruc,
        CANARIO.docReceptor,
        CANARIO.nombre,
        CANARIO.total,
        CANARIO.base,
        CANARIO.igv,
        "B001",
        "291",
        "118",
      ])
        expect(t, p).not.toContain(p);
      expect(t, "montos").not.toMatch(/\d+\.\d{2}/);
    }
  });

  it("un rechazo (22023 o P0002) no deja auditoria", async () => {
    const e = await escenario();
    const antes = (await ec.filas(X, "ventas.cruce_ejecutado")).length;
    expect(
      cod(await registrar(e, { emitidos: [{ ...emitido(), total: null }] })),
    ).toBe("22023");
    expect(
      cod(
        await llamar(
          worker,
          { tenantId: X, trabajoId: e.job },
          SQL_REGISTRAR,
          argsRegistrar(cy, e.job),
        ),
      ),
    ).toBe("P0002");
    expect((await ec.filas(X, "ventas.cruce_ejecutado")).length).toBe(antes);
  });

  it("el encabezado y la auditoria no guardan el documento ni el nombre del receptor ni el RUC del cliente", async () => {
    const e = await escenario();
    const id = filas(
      await registrar(e, {
        emitidos: [
          emitido({
            docReceptor: CANARIO.docReceptor,
            nombreReceptor: CANARIO.nombre,
          }),
        ],
      }),
    )[0].id as string;
    const enc = JSON.stringify((await ec.cruces(e.c.id))[0]);
    expect(enc).not.toContain(CANARIO.docReceptor);
    expect(enc).not.toContain(CANARIO.nombre);
    expect(enc).not.toContain(e.c.ruc);
    const aud = JSON.stringify(
      (await ec.filas(X, "ventas.cruce_ejecutado")).filter(
        (f) => f.entidad_id === id,
      ),
    );
    expect(aud).not.toContain(CANARIO.docReceptor);
    expect(aud).not.toContain(CANARIO.nombre);
  });
});
