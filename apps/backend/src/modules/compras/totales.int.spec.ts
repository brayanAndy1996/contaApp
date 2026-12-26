// Spec 058a (T4, rojo): GET /clientes/:clienteId/periodos/:periodo/compras/totales (R-2; CA-1, CA-2, CA-12, CA-13).
// Contrato (plan «Contratos» y «Backend»; `totalesComprasSchema` de `@contapp/shared`):
//  - 200 `{ n, casilleros, porConfirmar, sinConvertir }` de TODO lo filtrado (mismos filtros que el listado; cursor, límite y orden
//    no cuentan), con la misma suma que el resumen: en soles; las excluidas solo en `vista=excluidas`; las «por confirmar»,
//    convertidas y contadas; la que no tiene tipo de cambio no suma y se cuenta en `sinConvertir`.
//  - Permiso `clientes.ver`; errores como el resumen (422 `resumen_fuera_de_rango`). Menos de 1 s con 5.000 filas.
import { convertirAPen, MontosComprobante, TipoCambio } from "@contapp/domain";
import { totalesComprasSchema } from "@contapp/shared";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  abrirBancoReglas,
  base,
  montos,
  PERIODO,
  type Actor,
  type BancoReglas,
  type Estudio,
  type Montos,
} from "../../../test/soporte-reglas.js";
import {
  centimos,
  COLUMNAS,
  deCentimos,
  hallazgoIscSinXml,
} from "../../../test/soporte-compras.js";
import { BAJO_COBERTURA, medirMediana } from "../../../test/tiempos.js";

vi.setConfig({ testTimeout: 240_000, hookTimeout: 180_000 });

let v: BancoReglas;
let E: Estudio;
let F: Estudio;
let contador: Actor;
let lectura: Actor;
let asistente: Actor;

beforeAll(async () => {
  v = await abrirBancoReglas();
  E = await v.estudio();
  F = await v.estudio();
  const p = v.b.c.p.b;
  contador = await p.miembro(E.tenantId, "contador");
  lectura = await p.miembro(E.tenantId, "lectura");
  asistente = await p.miembro(E.tenantId, "asistente");
});
afterAll(async () => {
  await v?.cerrar();
});

type Cliente = { id: string; ruc: string };
const nuevoCliente = (o: Record<string, unknown> = {}) =>
  v.cliente(E, { responsable: contador.id, colaboradores: [lectura.id], ...o });
const u = (): string => E.titular.id;
const totales = (
  c: Cliente,
  query = "",
  a: Actor = contador,
  periodo = PERIODO,
) => v.llamar(a, "GET", `${base(c.id, periodo)}/totales${query}`);
const resumen = (c: Cliente) =>
  v.llamar(contador, "GET", `${base(c.id)}/resumen`);
const listado = (c: Cliente, query = "") =>
  v.llamar(contador, "GET", `${base(c.id)}${query}`);

/** Exige 200 y la forma del contrato; devuelve el cuerpo. */
async function ok(c: Cliente, query = "") {
  const r = await totales(c, query);
  expect(r.status, r.text).toBe(200);
  expect(totalesComprasSchema.safeParse(r.body).success, r.text).toBe(true);
  expect(Object.keys(r.body).sort()).toEqual([
    "casilleros",
    "n",
    "porConfirmar",
    "sinConvertir",
  ]);
  return r.body as {
    n: number;
    casilleros: Montos;
    porConfirmar: number;
    sinConvertir: number;
  };
}

const CLAVES = [...COLUMNAS, "total"] as const;
const sumar = (filas: Montos[]): Montos =>
  Object.fromEntries(
    CLAVES.map((k) => [
      k,
      deCentimos(filas.reduce((s, f) => s + centimos(f[k]), 0n)),
    ]),
  ) as Montos;

const EXCLUIR = [
  { excluida: true, motivo: "gasto ajeno al giro", accion: "excluir" },
];

/** Las filas de CA-1: factura, nota de crédito, USD del SIRE (ya en soles) y una excluida de 236.00. */
async function casoCA1(o: { porConfirmar?: boolean; sinTc?: boolean } = {}) {
  const c = await nuevoCliente();
  const propuestaId = await v.sembrarPropuesta(E.tenantId, c.id, {
    libro: "compras",
    nuevas: 6,
    usuarioId: u(),
  });
  const sire = (serie: string, extra: Record<string, unknown>) =>
    v.sembrarCompra(E.tenantId, c.id, {
      serie,
      numero: "1",
      propuestaId,
      usuarioId: u(),
      ...extra,
    });
  await sire("F001", { montos: { biDg: "100.00", igvDg: "18.00" } });
  await sire("FC01", {
    tipoDoc: "07",
    montos: { biDg: "-50.00", igvDg: "-9.00" },
  });
  await sire("F002", {
    moneda: "USD",
    tipoCambio: "3.700",
    montos: { biDg: "370.00", igvDg: "66.60" },
  });
  await sire("F003", {
    montos: { biDg: "200.00", igvDg: "36.00" },
    versiones: EXCLUIR,
  });
  let porConfirmar = "";
  if (o.porConfirmar === true) {
    porConfirmar = await v.sembrarCompra(E.tenantId, c.id, {
      serie: "E001",
      numero: "1",
      origen: "agregada",
      moneda: "USD",
      tipoCambio: "3.750",
      montos: { biDg: "100.00", igvDg: "18.00" },
      usuarioId: u(),
    });
  }
  if (o.sinTc === true)
    await sire("F004", {
      moneda: "USD",
      tipoCambio: null,
      montos: { biDg: "100.00", igvDg: "18.00" },
    });
  return { c, porConfirmar };
}

describe("CA-1 · totales al pie con las cifras de la spec", () => {
  it("factura, nota, USD del SIRE y excluida: 420.00, 75.60 y 495.60; en «Excluidas», 236.00", async () => {
    const { c } = await casoCA1();
    const r = await ok(c);
    expect(r.casilleros).toEqual(montos({ biDg: "420.00", igvDg: "75.60" }));
    expect(r.casilleros.total).toBe("495.60");
    expect(r).toMatchObject({ n: 3, porConfirmar: 0, sinConvertir: 0 });

    const x = await ok(c, "?vista=excluidas");
    expect(x.casilleros).toEqual(montos({ biDg: "200.00", igvDg: "36.00" }));
    expect(x.casilleros.total).toBe("236.00");
    expect(x).toMatchObject({ n: 1, porConfirmar: 0, sinConvertir: 0 });
  });

  it("con una «por confirmar» de 100.00 + 18.00 y TC 3.750: 795.00, 143.10, 938.10 y 1 por confirmar", async () => {
    const { c } = await casoCA1({ porConfirmar: true });
    const r = await ok(c);
    expect(r.casilleros).toEqual(montos({ biDg: "795.00", igvDg: "143.10" }));
    expect(r.casilleros.total).toBe("938.10");
    expect(r).toMatchObject({ n: 4, porConfirmar: 1, sinConvertir: 0 });
  });

  it("una en dólares sin tipo de cambio no suma y se avisa", async () => {
    const { c } = await casoCA1({ porConfirmar: true, sinTc: true });
    const r = await ok(c);
    expect(r.casilleros).toEqual(montos({ biDg: "795.00", igvDg: "143.10" }));
    expect(r).toMatchObject({ porConfirmar: 1, sinConvertir: 1 });
  });

  it("una excluida por confirmar y otra sin TC, en «Excluidas»: la primera convertida y contada, la segunda no suma", async () => {
    const c = await nuevoCliente();
    const sembrar = (serie: string, extra: Record<string, unknown>) =>
      v.sembrarCompra(E.tenantId, c.id, {
        serie,
        numero: "1",
        usuarioId: u(),
        versiones: EXCLUIR,
        ...extra,
      });
    await sembrar("E001", {
      origen: "agregada",
      moneda: "USD",
      tipoCambio: "3.750",
      montos: { biDg: "100.00", igvDg: "18.00" },
    });
    await sembrar("F001", {
      moneda: "USD",
      tipoCambio: null,
      montos: { biDg: "50.00" },
    });
    const r = await ok(c, "?vista=excluidas");
    expect(r.casilleros).toEqual(montos({ biDg: "375.00", igvDg: "67.50" }));
    expect(r).toMatchObject({ porConfirmar: 1, sinConvertir: 1 });
    expect((await ok(c)).casilleros).toEqual(montos());
  });
});

/** CA-1 con todo, más una fila con los 10 casilleros y otra sin IGV. */
async function casoCA2() {
  const x = await casoCA1({ porConfirmar: true, sinTc: true });
  const sembrar = (serie: string, m: Partial<Montos>) =>
    v.sembrarCompra(E.tenantId, x.c.id, {
      serie,
      numero: "9",
      usuarioId: u(),
      montos: m,
    });
  await sembrar("F009", {
    biDg: "10.01",
    igvDg: "1.80",
    biDgng: "20.02",
    igvDgng: "3.60",
    biDng: "30.03",
    igvDng: "5.41",
    noGravado: "4.04",
    isc: "5.05",
    icbper: "0.50",
    otrosTributos: "6.06",
  });
  await sembrar("B009", { noGravado: "800.00" });
  return x;
}

async function exigirIgualAlResumen(c: Cliente): Promise<Montos> {
  const res = (await resumen(c)).body;
  const todo = await ok(c);
  expect(todo.casilleros).toEqual(res.casilleros.vigente);
  expect(Object.keys(todo.casilleros).sort()).toEqual([...CLAVES].sort());
  expect(todo.sinConvertir).toBe(res.filasSinConvertir.length);
  // «Con IGV» más «Sin IGV» es lo que se ve en pantalla sin filtros.
  const con = await ok(c, "?vista=con_igv");
  const sin = await ok(c, "?vista=sin_igv");
  expect(con.casilleros).toEqual(res.conIgv.casilleros);
  expect(sin.casilleros).toEqual(res.sinIgv.casilleros);
  expect(sumar([con.casilleros, sin.casilleros])).toEqual(todo.casilleros);
  return todo.casilleros;
}

describe("CA-2 · sin filtros, el pie es «Vigente» del resumen en sus 11 casilleros", () => {
  it("con una por confirmar, una sin TC, notas, excluidas y todos los casilleros con dato", async () => {
    const { c } = await casoCA2();
    const todo = await exigirIgualAlResumen(c);
    expect(todo).toMatchObject({
      biDg: "805.01",
      igvDg: "144.90",
      isc: "5.05",
      noGravado: "804.04",
      icbper: "0.50",
    });
    expect((await ok(c)).porConfirmar).toBe(1);
  });

  it("tras «Ya están en soles» suma los montos tal cual, deja de contarla y sigue igual al resumen", async () => {
    const { c, porConfirmar } = await casoCA1({
      porConfirmar: true,
      sinTc: true,
    });
    const a = await v.llamar(
      contador,
      "POST",
      `${base(c.id)}/masivas/moneda-montos`,
      {
        items: [{ compraId: porConfirmar, versionBase: 1 }],
        decision: "ya_en_soles",
      },
    );
    expect(a.body.aplicadas, a.text).toBe(1);
    const r = await ok(c);
    expect(r.casilleros).toEqual(montos({ biDg: "520.00", igvDg: "93.60" }));
    expect(r).toMatchObject({ porConfirmar: 0, sinConvertir: 1 });
    await exigirIgualAlResumen(c);
  });

  it("San Juan (caso real): tras aceptar R-ISC el ISC sale en el pie y sigue igual al resumen", async () => {
    const c = await nuevoCliente();
    const ids = await v.sembrarFixture(E.tenantId, c.id, { usuarioId: u() });
    const antes = await ok(c, "?q=F001-1040");
    expect(antes.casilleros).toEqual(montos({ biDg: "770.00" }));
    const a = await v.llamar(
      contador,
      "POST",
      `${base(c.id)}/${ids["F001-1040"]}/sugerencias/aceptar`,
      {
        versionBase: 1,
        regla: "R-ISC",
        confirmar: true,
      },
    );
    expect(a.status, a.text).toBe(200);
    expect((await ok(c, "?q=F001-1040")).casilleros).toEqual(
      montos({ isc: "770.00" }),
    );
    expect((await exigirIgualAlResumen(c)).isc).toBe("770.00");
  });
});

describe("R-2 · cada filtro suma lo mismo que lista", () => {
  let c: Cliente;
  /** Lo que aporta cada fila al pie, ya en soles. */
  const aporte = new Map<string, Montos>();
  let idPorConfirmar = "";

  beforeAll(async () => {
    c = await nuevoCliente();
    const propuestaId = await v.sembrarPropuesta(E.tenantId, c.id, {
      libro: "compras",
      nuevas: 8,
      usuarioId: u(),
    });
    const sembrar = async (
      serie: string,
      m: Partial<Montos>,
      extra: Record<string, unknown> = {},
      enSoles = m,
    ) => {
      const id = await v.sembrarCompra(E.tenantId, c.id, {
        serie,
        numero: "1",
        usuarioId: u(),
        montos: m,
        ...(extra["origen"] === "agregada" ? {} : { propuestaId }),
        ...extra,
      });
      aporte.set(id, montos(enSoles));
      return id;
    };
    const P1 = "20700000021";
    // P1 es proveedor conocido: ya tenía una compra en otro periodo.
    await v.sembrarCompra(E.tenantId, c.id, {
      serie: "F900",
      numero: "1",
      doc: P1,
      periodo: "202609",
      usuarioId: u(),
    });
    await sembrar("F001", { biDg: "1.00", igvDg: "0.18" }, { doc: P1 });
    const M2 = montos({ biDg: "2.00", igvDg: "0.36" });
    await sembrar("F002", M2, {
      doc: "20700000022",
      hallazgos: [hallazgoIscSinXml(M2)],
    });
    await sembrar("F003", { noGravado: "4.00" }, { doc: P1 });
    idPorConfirmar = await sembrar(
      "E004",
      { biDg: "8.00", igvDg: "1.44" },
      {
        origen: "agregada",
        moneda: "USD",
        tipoCambio: "3.750",
        doc: "20700000024",
      },
      { biDg: "30.00", igvDg: "5.40" },
    );
    // Del SIRE en dólares corregida antes de la 072: «por revisar»; suma lo guardado.
    await sembrar(
      "F005",
      { biDg: "15.00", igvDg: "2.88" },
      {
        moneda: "USD",
        tipoCambio: "3.750",
        doc: "20700000025",
        versiones: [{ montos: { biDg: "16.00" }, accion: "editar" }],
      },
      { biDg: "16.00", igvDg: "2.88" },
    );
    const regla = await v.sembrarRegla(E.tenantId, c.id, {
      docNumero: "20700000026",
      usuarioId: u(),
      destino: "DNG",
    });
    const historial = await v.sembrarSegunHistorial(E.tenantId, c.id, regla, {
      serie: "F006",
      numero: "1",
      doc: "20700000026",
      montos: { biDg: "32.00", igvDg: "5.76" },
      propuestaId,
      usuarioId: u(),
    });
    aporte.set(historial, montos({ biDng: "32.00", igvDng: "5.76" }));
    await sembrar(
      "F007",
      { biDg: "64.00", igvDg: "11.52" },
      { razonSocial: "ZETA EXCLUIDA SAC", versiones: EXCLUIR },
    );
    await sembrar(
      "F008",
      { biDg: "128.00", igvDg: "23.04" },
      { razonSocial: "OMEGA BUSQUEDA SAC", doc: "20700000099" },
    );
  });

  it.each([
    "",
    "vista=con_igv",
    "vista=sin_igv",
    "vista=excluidas",
    "alertas=true",
    "alertas=false",
    "proveedorNuevo=true",
    "proveedorNuevo=false",
    "segunHistorial=true",
    "segunHistorial=false",
    "regla=R-ISC",
    "montos=por_confirmar",
    "montos=por_revisar",
    "q=OMEGA",
    "q=20700000021",
    "q=F002-1",
    "vista=con_igv&alertas=true",
    "vista=excluidas&q=zeta",
    "q=noexiste",
  ])("«%s»", async (filtro) => {
    const query = filtro === "" ? "" : `?${filtro}`;
    const l = await listado(c, query);
    expect(l.status, l.text).toBe(200);
    const ids = (l.body.filas as { id: string }[]).map((f) => f.id);
    if (filtro !== "q=noexiste") expect(ids.length).toBeGreaterThan(0);
    const r = await ok(c, query);
    expect(r.casilleros).toEqual(
      ids.length === 0 ? montos() : sumar(ids.map((id) => aporte.get(id)!)),
    );
    expect(r).toMatchObject({
      n: ids.length,
      porConfirmar: ids.includes(idPorConfirmar) ? 1 : 0,
      sinConvertir: 0,
    });
  });

  it("cifras de algunos filtros, calculadas a mano", async () => {
    expect((await ok(c, "?montos=por_confirmar")).casilleros).toEqual(
      montos({ biDg: "30.00", igvDg: "5.40" }),
    );
    expect((await ok(c, "?montos=por_revisar")).casilleros).toEqual(
      montos({ biDg: "16.00", igvDg: "2.88" }),
    );
    expect((await ok(c, "?segunHistorial=true")).casilleros).toEqual(
      montos({ biDng: "32.00", igvDng: "5.76" }),
    );
    expect((await ok(c, "?regla=R-ISC")).casilleros).toEqual(
      montos({ biDg: "2.00", igvDg: "0.36" }),
    );
    expect((await ok(c, "?vista=excluidas")).casilleros).toEqual(
      montos({ biDg: "64.00", igvDg: "11.52" }),
    );
  });

  it("la paginación y el orden no cambian la suma", async () => {
    const sin = await ok(c);
    expect(
      await ok(c, "?limite=1&orden=total&sentido=desc&cursor=cualquiera"),
    ).toEqual(sin);
  });

  it.each([
    "vista=todas",
    "alertas=quizas",
    "montos=en_soles",
    "regla=R-XXX",
    "q=a%00b",
  ])("filtro inválido «%s»: 400", async (filtro) => {
    const r = await totales(c, `?${filtro}`);
    expect(r.status, r.text).toBe(400);
    expect(r.body).toEqual({ codigo: "solicitud_invalida" });
  });
});

describe("CA-12 · permisos, alcance y errores de los totales", () => {
  it("lectura los ve, también con el periodo generado o el cliente archivado; la respuesta no se guarda en caché", async () => {
    const { c } = await casoCA1();
    await v.estadoPeriodo(E.tenantId, c.id, PERIODO, "generado", contador.id);
    const r = await totales(c, "", lectura);
    expect(r.status, r.text).toBe(200);
    expect(r.body.casilleros.total).toBe("495.60");
    expect(r.headers["cache-control"]).toMatch(/no-store/);

    const archivado = await nuevoCliente({ archivado: true });
    expect((await ok(archivado)).n).toBe(0);
  });

  it("ajeno, no asignado e inexistente dan el mismo 404; sin sesión, 401", async () => {
    const { c } = await casoCA1();
    const inexistente = { id: "0198f2a0-7b1c-7d2e-8f3a-123456789abc", ruc: "" };
    for (const [nombre, r] of [
      ["otro estudio", await totales(c, "", F.titular)],
      ["asistente sin asignar", await totales(c, "", asistente)],
      ["inexistente", await totales(inexistente)],
    ] as const) {
      expect(r.status, `${nombre}: ${r.text}`).toBe(404);
      expect(r.body, nombre).toEqual({ codigo: "no_encontrado" });
    }
    expect((await v.sinSesion("GET", `${base(c.id)}/totales`)).status).toBe(
      401,
    );
  });

  it("solo suma el cliente y el periodo pedidos; periodo mal formado, 400; periodo vacío, ceros", async () => {
    const { c } = await casoCA1();
    const { c: otro } = await casoCA1({ porConfirmar: true });
    await v.sembrarCompra(E.tenantId, c.id, {
      serie: "F777",
      numero: "1",
      periodo: "202609",
      usuarioId: u(),
    });
    expect((await ok(c)).casilleros.total).toBe("495.60");
    expect((await ok(otro)).casilleros.total).toBe("938.10");
    expect((await totales(c, "", contador, "202613")).status).toBe(400);
    const vacio = await totales(c, "", contador, "202608");
    expect(vacio.body).toEqual({
      n: 0,
      casilleros: montos(),
      porConfirmar: 0,
      sinConvertir: 0,
    });
  });

  it("una suma que no cabe en NUMERIC(14,2) es 422 resumen_fuera_de_rango", async () => {
    const c = await nuevoCliente();
    for (const n of ["1", "2"]) {
      await v.sembrarCompra(E.tenantId, c.id, {
        serie: "F001",
        numero: n,
        montos: { biDg: "999999999999.99" },
        usuarioId: u(),
      });
    }
    const r = await totales(c);
    expect(r.status, r.text).toBe(422);
    expect(r.body).toEqual({ codigo: "resumen_fuera_de_rango" });
  });

  it("la suma es la de convertirAPen: columna por columna y total = suma (redondeo)", async () => {
    const c = await nuevoCliente();
    const usd = { biDg: "0.15", igvDg: "0.03" };
    await v.sembrarCompra(E.tenantId, c.id, {
      serie: "E001",
      numero: "1",
      origen: "agregada",
      moneda: "USD",
      tipoCambio: "3.333",
      montos: usd,
      usuarioId: u(),
    });
    const pen = convertirAPen(
      MontosComprobante.desde("USD", montos(usd) as never),
      TipoCambio.desde("3.333"),
    );
    const r = await ok(c);
    expect(r.casilleros.biDg).toBe(pen.obtener("biDg").toString());
    expect(r.casilleros.igvDg).toBe(pen.obtener("igvDg").toString());
    expect(r.casilleros.total).toBe(pen.total.toString());
  });
});

describe("CA-13 · 5.000 filas con XML: totales < 1 s y listado < 2 s", () => {
  it("suma las 5.000 aunque no estén cargadas y dentro de los tiempos", async () => {
    const c = await nuevoCliente();
    await v.sembrarVolumen(E.tenantId, c.id, 5000, { usuarioId: u() });
    // Un XML subido por comprobante (la glosa del listado sale de aquí).
    await v.b.sql(
      `insert into documento_xml (tenant_id, cliente_id, ruc_emisor, tipo, serie, numero, n, origen, ruta, sha256, tamano, detalle,
                                  subido_por)
       select c.tenant_id, c.cliente_id, c.doc_numero, c.tipo_doc, c.serie, c.numero, 1, 'subido',
              'xml/' || c.tenant_id || '/' || c.cliente_id || '/' || c.id || '.xml', sha256(convert_to(c.id::text, 'UTF8')), 100,
              '{"items":[{"descripcion":"Servicio de prueba"},{"descripcion":"Otro"}]}'::jsonb, $2::uuid
         from compra c where c.cliente_id = $1`,
      [c.id, u()],
    );
    const r = await ok(c);
    expect(r).toMatchObject({ n: 5000, porConfirmar: 0, sinConvertir: 0 });
    expect(r.casilleros).toEqual(
      montos({ biDg: "500000.00", igvDg: "90000.00" }),
    );

    const l = await listado(c, "?limite=5000&orden=glosa");
    expect(l.status, l.text).toBe(200);
    expect(l.body.filas).toHaveLength(5000);
    expect(l.body.filas[0].glosa).toEqual({
      texto: "Servicio de prueba",
      mas: 1,
    });

    const msTotales = await medirMediana(async () => (await totales(c)).ms, 3);
    const msListado = await medirMediana(
      async () => (await listado(c, "?limite=5000&orden=glosa")).ms,
      3,
    );
    if (BAJO_COBERTURA) {
      console.info(
        `CA-13 bajo cobertura (no se compara): totales ${msTotales.toFixed(0)} ms, listado ${msListado.toFixed(0)} ms`,
      );
      return;
    }
    expect(msTotales, "totales de 5.000 filas (mediana de 3)").toBeLessThan(
      1000,
    );
    expect(msListado, "listado de 5.000 filas (mediana de 3)").toBeLessThan(
      2000,
    );
  });
});
