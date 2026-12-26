/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 058a · T10, ronda adversarial (HTTP + BD real): totales, orden y cursor, aislamiento, motivo, origen y glosa. Primero caja negra (spec
// y contratos) y luego caja blanca. Lo que está en rojo es un hallazgo (H-058-n, `docs/specs/ESTADO.md`). Datos sintéticos.
import { filaCompraVistaSchema, ORDENES_COMPRAS, origenDeCompra, estadoDeCompra, totalesComprasSchema, type FilaCompraVista } from "@contapp/shared";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { centimos, COLUMNAS, deCentimos, hallazgoIscSinXml, leerLibroXlsx, type OpcionesCompra } from "../../../test/soporte-compras.js";
import { abrirBancoReglas, base, montos, PERIODO, type Actor, type BancoReglas, type Estudio, type Montos } from "../../../test/soporte-reglas.js";
import { bytes, forzarOrigen, documentosXml, pedirXml, prepararStorage, xmlConLineasMinimas, xmlDe, type StoragePrueba } from "../../../test/soporte-xml.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

let st: StoragePrueba;
let v: BancoReglas;
let E: Estudio;
let F: Estudio;
let contador: Actor;
let otro: Actor;
let asistente: Actor;
beforeAll(async () => {
  st = prepararStorage();
  v = await abrirBancoReglas();
  E = await v.estudio();
  F = await v.estudio();
  const p = v.b.c.p.b;
  contador = await p.miembro(E.tenantId, "contador");
  otro = await p.miembro(E.tenantId, "dueno");
  asistente = await p.miembro(E.tenantId, "asistente");
});
afterAll(async () => {
  await v?.cerrar();
  st?.restaurar();
});

type Cliente = { id: string; ruc: string };
const u = (): string => E.titular.id;
const nuevoCliente = (): Promise<Cliente> => v.cliente(E, { responsable: contador.id });
const get = (c: Cliente, ruta = "", a: Actor = contador, periodo = PERIODO) => v.llamar(a, "GET", `${base(c.id, periodo)}${ruta}`);
const post = (c: Cliente, ruta: string, cuerpo: unknown = {}, a: Actor = contador) => v.llamar(a, "POST", `${base(c.id)}${ruta}`, cuerpo);
async function ok(r: Promise<{ status: number; text: string; body: any }>, nota = ""): Promise<any> {
  const x = await r;
  expect(x.status, `${nota} ${x.text.slice(0, 300)}`).toBe(200);
  return x.body;
}
const sembrar = (c: Cliente, numero: string, o: Partial<OpcionesCompra> = {}): Promise<string> =>
  v.sembrarCompra(E.tenantId, c.id, { serie: "F001", numero, usuarioId: u(), ...o });
const filas = async (c: Cliente, query = ""): Promise<FilaCompraVista[]> => (await ok(get(c, `?limite=5000${query}`), query)).filas;
const una = async (c: Cliente, id: string): Promise<FilaCompraVista> =>
  [...(await filas(c)), ...(await filas(c, "&vista=excluidas"))].find((f) => f.id === id)!;

// --- el pie calculado a mano ---------------------------------------------------------------------------------------------------------------

/** Dólares × TC (3 decimales) a céntimos de sol, con la mitad hacia afuera; todo con BigInt. */
function aSoles(monto: string, tc: string): bigint {
  const milesimas = BigInt((([e, d = ""]) => `${e}${d.padEnd(3, "0")}`)(tc.split(".") as [string, string?]));
  const x = centimos(monto) * milesimas;
  const abs = ((x < 0n ? -x : x) + 500n) / 1000n;
  return x < 0n ? -abs : abs;
}
/** Lo que debe decir el pie, sumando las filas del listado: por confirmar, convertidas; en dólares sin tipo de cambio, no suman. */
function pieDe(fs: FilaCompraVista[]): { n: number; casilleros: Montos; porConfirmar: number; sinConvertir: number } {
  const s = Object.fromEntries([...COLUMNAS, "total"].map((k) => [k, 0n])) as Record<keyof Montos, bigint>;
  let porConfirmar = 0;
  let sinConvertir = 0;
  for (const f of fs) {
    const enDolares = f.estadoMontos === "por_confirmar" || (f.moneda === "USD" && f.origen === "sire" && f.tipoCambio === null);
    if (enDolares && f.tipoCambio === null) {
      sinConvertir++;
      continue;
    }
    if (enDolares) porConfirmar++;
    const fila = COLUMNAS.map((k) => [k, enDolares ? aSoles(f.montos[k], f.tipoCambio!) : centimos(f.montos[k])] as const);
    for (const [k, x] of fila) s[k] += x;
    s.total += enDolares ? fila.reduce((t, [, x]) => t + x, 0n) : centimos(f.montos.total);
  }
  const casilleros = Object.fromEntries(Object.entries(s).map(([k, x]) => [k, deCentimos(x)])) as Montos;
  return { n: fs.length, casilleros, porConfirmar, sinConvertir };
}
async function pie(c: Cliente, query = "") {
  const t = await ok(get(c, `/totales?${query}`), query);
  expect(totalesComprasSchema.safeParse(t).success).toBe(true);
  return t;
}
/** Sin filtros, el pie es el «Vigente» del resumen; «Con IGV» y «Sin IGV», sus dos grupos (CA-2). */
async function exigirResumen(c: Cliente, nota = ""): Promise<void> {
  const r = await ok(get(c, "/resumen"), nota);
  const todo = await pie(c);
  expect(todo.casilleros, nota).toEqual(r.casilleros.vigente);
  // El resumen cuenta además las excluidas del SIRE sin tipo de cambio (le faltan a su «Original»); el pie, solo lo que se ve.
  const fuera = (await filas(c, "&vista=excluidas")).filter((f) => f.moneda === "USD" && f.origen === "sire" && f.tipoCambio === null).length;
  expect(todo.sinConvertir + fuera, nota).toBe(r.filasSinConvertir.length);
  for (const [vista, grupo] of [["con_igv", r.conIgv], ["sin_igv", r.sinIgv]] as const) {
    const t = await pie(c, `vista=${vista}`);
    expect(t.casilleros, `${nota} ${vista}`).toEqual(grupo.casilleros);
    expect(t.n - t.sinConvertir, `${nota} ${vista}`).toBe(grupo.n);
  }
}

const EXCLUIR = [{ excluida: true, motivo: "ajena al giro", accion: "excluir" }];
const PROVEEDORES = ["Ñandú SAC", "nandu sac", "ÑANDÚ SAC", "Álamo EIRL", "alamo eirl", "ALAMO EIRL", "Zeta", null, "", "   ", "\u{1f45f} Calzados", `${"L".repeat(60)}B`, `${"L".repeat(60)}A`, "Oso & Cía <b>", "=1+1"];

/** Un periodo con de todo: cada tipo de fila en dólares, notas, excluidas, descartada, historial, hallazgos, empates, vacíos y XML. */
async function mezcla(): Promise<Cliente> {
  const c = await nuevoCliente();
  const propuestaId = await v.sembrarPropuesta(E.tenantId, c.id, { libro: "compras", nuevas: 40, usuarioId: u() });
  const s = (numero: string, o: Partial<OpcionesCompra>) => sembrar(c, numero, o.origen === "agregada" ? o : { propuestaId, ...o });
  // P conocido: una compra en otro periodo, que no debe sumar aquí.
  await s("900", { periodo: "202609", doc: "20700000021" });
  let i = 0;
  for (const razonSocial of PROVEEDORES) {
    i++;
    await s(String(i * 7), {
      razonSocial,
      serie: ["F001", "E001", "f001", "B02"][i % 4]!,
      doc: i % 3 === 0 ? "20700000021" : `207000001${String(i).padStart(2, "0")}`,
      fecha: `2026-10-0${(i % 3) + 1}`,
      montos: { biDg: `${i % 4}0.0${i % 10}`, igvDg: `${i % 4}.8${i % 10}` },
      ...(i % 5 === 0 ? { hallazgos: [hallazgoIscSinXml(montos({ biDg: `${i % 4}0.0${i % 10}`, igvDg: `${i % 4}.8${i % 10}` }))] } : {}),
      ...(i % 7 === 0 ? { versiones: EXCLUIR } : {}),
    });
  }
  await s("1001", { tipoDoc: "07", serie: "FC01", montos: { biDg: "-50.05", igvDg: "-9.01" } });
  // El IGV de dos destinos se anula: la fila es «sin IGV» en el listado y en el resumen.
  await s("1002", { montos: { biDg: "100.00", igvDg: "18.00", biDgng: "-100.00", igvDgng: "-18.00", icbper: "0.50" } });
  await s("1003", { montos: { noGravado: "0.00" } });
  await s("1004", { montos: { biDng: "33.33", igvDng: "6.00", isc: "1.01", otrosTributos: "0.03" } });
  const usd = { moneda: "USD" as const, tipoCambio: "3.755" };
  await s("2001", { ...usd, montos: { biDg: "375.50", igvDg: "67.59" } });
  await s("2002", { ...usd, tipoCambio: null, montos: { biDg: "10.00", igvDg: "1.80" } });
  await s("2003", { ...usd, tipoCambio: null, montos: { noGravado: "7.00" }, versiones: EXCLUIR });
  await s("2004", { ...usd, montos: { biDg: "15.00", igvDg: "2.70" }, versiones: [{ montos: { biDg: "16.00" }, accion: "editar" }] });
  const agregada = { ...usd, serie: "E001", origen: "agregada" as const };
  await s("3001", { ...agregada, montos: { biDg: "0.15", igvDg: "0.03", isc: "0.05" } });
  await s("3002", { ...agregada, tipoDoc: "07", tipoCambio: "3.333", montos: { biDg: "-10.05", igvDg: "-1.81" } });
  await s("3003", { ...agregada, montos: { biDg: "8.00", igvDg: "1.44" }, versiones: EXCLUIR });
  await s("3004", { ...agregada, monedaMontos: "PEN", montos: { biDg: "80.00", igvDg: "14.40" } });
  await s("3005", { ...agregada, montos: { biDg: "999.00" }, descartada: true });
  await s("3006", { ...agregada, tipoCambio: null, montos: { biDg: "5.00", igvDg: "0.90" } });
  const regla = await v.sembrarRegla(E.tenantId, c.id, { docNumero: "20700000026", usuarioId: u(), destino: "DNG" });
  await v.sembrarSegunHistorial(E.tenantId, c.id, regla, { serie: "F006", numero: "1", doc: "20700000026", montos: { biDg: "32.00", igvDg: "5.76" }, propuestaId, usuarioId: u() });
  // XML con glosas repetidas (empatan), con tilde, vacía y larga; uno simulado, que no se lee.
  await v.b.sql(
    `insert into documento_xml (tenant_id, cliente_id, ruc_emisor, tipo, serie, numero, n, origen, ruta, sha256, tamano, detalle)
     select x.tenant_id, x.cliente_id, x.doc_numero, x.tipo_doc, upper(x.serie), x.numero, 1, case when x.numero = '14' then 'simulado' else 'real' end,
            'xml/' || x.tenant_id || '/' || x.cliente_id || '/' || x.id || '.xml', sha256(convert_to(x.id::text, 'UTF8')), 100,
            jsonb_build_object('items', jsonb_build_array(jsonb_build_object('descripcion',
              (array['Ñame', 'name', '', 'Útil', repeat('g', 200)])[1 + x.numero::int % 5])))
       from compra x where x.cliente_id = $1 and x.periodo = $2 and x.numero::int between 1 and 80 and x.serie <> 'f001'`,
    [c.id, PERIODO],
  );
  return c;
}

describe("R-2 · CA-2 · totales frente a las filas y al resumen", () => {
  let c: Cliente;
  beforeAll(async () => {
    c = await mezcla();
  });

  it("cada vista con cada combinación de filtros suma exactamente lo que lista, y n, porConfirmar y sinConvertir cuadran", async () => {
    const opciones = [
      ["", "vista=con_igv", "vista=sin_igv", "vista=excluidas"],
      ["", "montos=por_confirmar", "montos=por_revisar"],
      ["", "alertas=true", "regla=R-ISC", "proveedorNuevo=true", "proveedorNuevo=false&alertas=false"],
      ["", "segunHistorial=true", "segunHistorial=false", "q=207000001", "q=e001-", "q=%25", "q=%C3%B1and%C3%BA"],
    ];
    const combos = opciones.reduce<string[]>((acc, o) => acc.flatMap((a) => o.map((x) => [a, x].filter(Boolean).join("&"))), [""]);
    let conDatos = 0;
    for (const q of combos) {
      const fs = await filas(c, q === "" ? "" : `&${q}`);
      if (fs.length > 0) conDatos++;
      expect(await pie(c, q), q).toEqual(pieDe(fs));
    }
    expect(conDatos).toBeGreaterThan(60);
  });

  it("sin filtros es el «Vigente» del resumen y cada vista, su grupo, también con IGV que se anula entre destinos", async () => {
    await exigirResumen(c);
    const [con, sin, todo] = [await pie(c, "vista=con_igv"), await pie(c, "vista=sin_igv"), await pie(c)];
    expect(con.n + sin.n).toBe(todo.n);
    expect(con.porConfirmar + sin.porConfirmar).toBe(todo.porConfirmar);
    expect(todo).toMatchObject({ porConfirmar: 2, sinConvertir: 2 });
  });

  it("el pie que cabe se muestra aunque la versión 1, que no se suma en él, no quepa", async () => {
    const x = await nuevoCliente();
    // La propuesta trajo dos montos disparatados; el contador ya los corrigió: lo filtrado suma 2.00.
    for (const n of ["1", "2"]) {
      await sembrar(x, n, { montos: { biDg: "999999999999.99" }, versiones: [{ montos: { biDg: "1.00" }, accion: "editar" }] });
    }
    const r = await get(x, "/totales");
    expect(r.status, r.text).toBe(200);
    expect(r.body.casilleros.total).toBe("2.00");
  });
});

describe("R-3 · orden, páginas y cursor", () => {
  let c: Cliente;
  beforeAll(async () => {
    c = await mezcla();
  });

  const pagina = (query: string, cursor: string | null, cl = c, periodo = PERIODO, a = contador) =>
    get(cl, `?${query}${cursor === null ? "" : `&cursor=${encodeURIComponent(cursor)}`}`, a, periodo);

  it("cada columna en ambos sentidos: por páginas de 3, las mismas filas y en el mismo orden que de una vez", async () => {
    const siempre = (await filas(c)).map((f) => f.id).sort();
    for (const orden of ORDENES_COMPRAS) {
      for (const sentido of ["asc", "desc"]) {
        const query = `orden=${orden}&sentido=${sentido}`;
        const todas = (await filas(c, `&${query}`)).map((f) => f.id);
        expect([...todas].sort(), query).toEqual(siempre);
        const juntas: string[] = [];
        let cursor: string | null = null;
        do {
          const r: any = await ok(pagina(`${query}&limite=3`, cursor), query);
          juntas.push(...r.filas.map((f: any) => f.id));
          cursor = r.siguiente;
        } while (cursor !== null && juntas.length <= todas.length);
        expect(juntas, query).toEqual(todas);
      }
    }
  });

  it("el orden es el de lo que se ve en la celda, con los vacíos al final en ambos sentidos", async () => {
    const colacion = new Intl.Collator("und");
    const texto = (t: string | null | undefined): string | null => ([...(t ?? "").replace(/^ +| +$/g, "")].slice(0, 60).join("") || null);
    const claves: Record<string, (f: FilaCompraVista) => string | bigint | number | null> = {
      proveedor: (f) => texto(f.proveedor.razonSocial),
      glosa: (f) => texto(f.glosa?.texto),
      tipoCambio: (f) => (f.tipoCambio === null ? null : BigInt(f.tipoCambio.replace(".", ""))),
      estado: (f) => ["con_observacion", "ok", "excluida"].indexOf(estadoDeCompra(f)),
      origen: (f) => ["a_mano", "sunat", "sunat_corregida"].indexOf(origenDeCompra(f)),
      total: (f) => centimos(f.montos.total),
      igvDng: (f) => centimos(f.montos.igvDng),
    };
    for (const [orden, clave] of Object.entries(claves)) {
      for (const sentido of ["asc", "desc"] as const) {
        const ks = (await filas(c, `&orden=${orden}&sentido=${sentido}`)).map(clave);
        const llenas = ks.filter((k) => k !== null);
        expect(ks.slice(0, llenas.length), `${orden} ${sentido}: vacíos al final`).toEqual(llenas);
        for (let i = 1; i < llenas.length; i++) {
          const [a, b] = [llenas[i - 1]!, llenas[i]!];
          const d = typeof a === "string" ? colacion.compare(a, String(b)) : Number(BigInt(a) - BigInt(b));
          expect(sentido === "asc" ? d <= 0 : d >= 0, `${orden} ${sentido}: ${String(a)} | ${String(b)}`).toBe(true);
        }
      }
    }
  });

  it("un cursor de otro cliente, periodo o estudio no trae nada ajeno, y ninguno alterado da 500", async () => {
    const vecino = await nuevoCliente();
    const suya = await sembrar(vecino, "5", { razonSocial: "VECINA" });
    const delOtro = await v.cliente(F, { responsable: F.titular.id });
    const ajena = await v.sembrarCompra(F.tenantId, delOtro.id, { serie: "F001", numero: "5", usuarioId: F.titular.id });
    const q = "orden=proveedor&limite=2";
    const cursor = (await ok(pagina(q, null))).siguiente as string;
    const mias = new Set((await filas(c)).map((f) => f.id));
    expect((await ok(pagina(q, cursor, vecino))).filas.every((f: any) => f.id === suya)).toBe(true);
    expect((await ok(pagina(q, cursor, delOtro, PERIODO, F.titular))).filas.every((f: any) => f.id === ajena)).toBe(true);
    expect((await ok(pagina(q, cursor, c, "202609"))).filas.every((f: any) => !mias.has(f.id))).toBe(true);

    const bueno = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    const codificar = (x: unknown) => Buffer.from(typeof x === "string" ? x : JSON.stringify(x), "utf8").toString("base64url");
    const estados: Record<string, number> = {};
    for (const [nota, consulta, x] of [
      ["k con medio par", q, { ...bueno, k: "\ud83d" }],
      ["k con NUL", q, { ...bueno, k: "a\u0000b" }],
      ["k de 61 emojis", q, { ...bueno, k: "\u{1f45f}".repeat(61) }],
      ["k con comilla y SQL", q, { ...bueno, k: "') or 1=1 --" }],
      ["k __proto__", q, `{"f":"2026-10-01","s":"F001","n":"1","i":"${bueno.i}","o":"proveedor","d":"asc","k":"A","__proto__":{"x":1}}`],
      ["o constructor", q, { ...bueno, o: "constructor" }],
      ["monto NaN", "orden=total&limite=2", { ...bueno, o: "total", k: "NaN" }],
      ["monto Infinity", "orden=total&limite=2", { ...bueno, o: "total", k: "Infinity" }],
      ["monto 1e9", "orden=total&limite=2", { ...bueno, o: "total", k: "1e9" }],
      ["monto null", "orden=total&limite=2", { ...bueno, o: "total", k: null }],
      ["estado 9", "orden=estado&limite=2", { ...bueno, o: "estado", k: "9" }],
      ["vencimiento imposible", "orden=vencimiento&limite=2", { ...bueno, o: "vencimiento", k: "2026-02-30" }],
      ["fecha año 1", "orden=fecha&sentido=desc&limite=2", { ...bueno, o: "fecha", d: "desc", k: "0001-01-01" }],
      ["número de guiones", q, { ...bueno, n: "-".repeat(20) }],
    ] as [string, string, unknown][]) {
      const r = await pagina(consulta, codificar(x));
      estados[nota] = r.status;
      expect([200, 400], `${nota}: ${r.status} ${r.text}`).toContain(r.status);
      if (r.status === 200) expect(r.body.filas.every((f: any) => mias.has(f.id)), nota).toBe(true);
      else expect(r.body, nota).toEqual({ codigo: "solicitud_invalida" });
    }
    expect(estados).toMatchObject({ "k con NUL": 400, "monto NaN": 400, "monto null": 400, "o constructor": 400, "vencimiento imposible": 400 });
    for (const x of ["orden=total&orden=biDg", "orden=total%20desc", "orden=__proto__", "sentido=desc%3Bselect%201", "orden=Total"]) {
      const r = await get(c, `?${x}`);
      expect(r.status, `${x} ${r.text}`).toBe(400);
    }
  });
});

describe("Aislamiento · totales y extras", () => {
  it("cliente ajeno o no asignado: el mismo 404 en totales, listado y detalle; la glosa de otro estudio, otro cliente o simulada no se cuela", async () => {
    const [c, vecino] = [await nuevoCliente(), await nuevoCliente()];
    const delOtro = await v.cliente(F, { responsable: F.titular.id });
    const doc = "20700000070";
    // El mismo comprobante en tres clientes; el XML solo lo suben el vecino y el del otro estudio.
    const id = await sembrar(c, "5070", { doc });
    const idVecino = await sembrar(vecino, "5070", { doc });
    const idOtro = await v.sembrarCompra(F.tenantId, delOtro.id, { serie: "F001", numero: "5070", doc, usuarioId: F.titular.id });
    for (const [a, cl, compra] of [[contador, vecino, idVecino], [F.titular, delOtro, idOtro]] as [Actor, Cliente, string][]) {
      const r = await pedirXml(v, a, "POST", `${base(cl.id)}/${compra}/xml`, bytes(xmlDe("5070", cl.ruc)));
      expect(r.status, r.texto).toBe(200);
    }
    expect((await una(vecino, idVecino)).glosa).not.toBeNull();
    expect((await una(c, id)).glosa).toBeNull();
    expect((await ok(get(c, `/${id}`))).vigente.glosa).toBeNull();
    // Un simulado propio tampoco.
    await pedirXml(v, contador, "POST", `${base(c.id)}/${id}/xml`, bytes(xmlDe("5070", c.ruc)));
    expect((await una(c, id)).glosa).not.toBeNull();
    await forzarOrigen(v, (await documentosXml(v, c.id))[0]!.id, "simulado");
    expect((await una(c, id)).glosa).toBeNull();

    for (const [a, cl] of [[F.titular, c], [asistente, c], [contador, delOtro]] as [Actor, Cliente][]) {
      for (const ruta of ["/totales", "/totales?vista=excluidas&q=F001", "", "?orden=glosa", `/${id}`]) {
        const r = await get(cl, ruta, a);
        expect([r.status, r.body], ruta).toEqual([404, { codigo: "no_encontrado" }]);
      }
    }
    // La compra del vecino por la ruta de este cliente.
    expect((await get(c, `/${idVecino}`)).status).toBe(404);
    expect((await post(c, `/${idVecino}/excluir`, { versionBase: 1, motivo: "x" })).status).toBe(404);
  });
});

describe("R-4 · motivo, lote y dos personas a la vez", () => {
  it("fórmulas, marcado y emojis se guardan tal cual y llegan al Excel como texto neutralizado; 201 da 400, nunca 500", async () => {
    const c = await nuevoCliente();
    const motivos = ['=HYPERLINK("http://x.test","ver")', "+1+1", "-2", "@SUM(A1)", "\u200b=1+1", "\uffff=1+1", "<script>alert(1)</script> & ]]>", "\u{1f45f}".repeat(100), "é".repeat(200)];
    let n = 0;
    for (const motivo of motivos) {
      const id = await sembrar(c, String(++n), { razonSocial: `P${n}` });
      const r = await ok(post(c, `/${id}/excluir`, { versionBase: 1, motivo }), motivo);
      expect(r.fila.motivo).toBe(motivo);
    }
    const id = await sembrar(c, "99");
    for (const motivo of ["é".repeat(201), "\u{1f45f}".repeat(201), "a\u0000b", `x${" ".repeat(300)}\n`]) {
      const r = await post(c, `/${id}/excluir`, { versionBase: 1, motivo });
      expect(r.status, r.text).toBe(400);
    }
    expect(await v.versiones(id)).toHaveLength(1);
    const x = await v.bin(contador, "GET", `${base(c.id)}/exportar.xlsx`);
    const hoja = leerLibroXlsx(new Uint8Array(x.bytes)).find((h) => h.nombre === "Excluidas")!;
    const iMotivo = hoja.filas[0]!.findIndex((k) => k?.valor === "Motivo de exclusión");
    motivos.forEach((motivo, i) => {
      const celda = hoja.filas.find((f) => f[6]?.valor === `P${i + 1}`)![iMotivo]!;
      expect(celda.tipo, motivo).toBe("texto");
      expect(celda.valor, motivo).not.toMatch(/^[\s\ufeff]*[=+\-@]/u);
    });
  });

  it("medio emoji (un sustituto suelto) en el motivo: 400 o se guarda, nunca 500, en fila y en lote", async () => {
    const c = await nuevoCliente();
    const [a, b] = [await sembrar(c, "1"), await sembrar(c, "2")];
    // Lo que queda al cortar un texto a N unidades por la mitad de un emoji.
    const motivo = "zapatillas \ud83d";
    const estados = [
      (await post(c, `/${a}/excluir`, { versionBase: 1, motivo })).status,
      (await post(c, "/masivas/excluir", { items: [{ compraId: b, versionBase: 1 }], motivo })).status,
    ];
    for (const e of estados) expect([200, 400], `fila y lote: ${estados.join(", ")}`).toContain(e);
    // Con 500 o sin él, nunca a medias.
    for (const [i, id] of [a, b].entries()) expect(await v.versiones(id)).toHaveLength(estados[i] === 200 ? 2 : 1);
  });

  it("lote: ids repetidos (también con otra caja) 400 sin escribir; ajenos, de otro periodo o descartados se rechazan uno a uno", async () => {
    const [c, vecino] = [await nuevoCliente(), await nuevoCliente()];
    const delOtro = await v.cliente(F, { responsable: F.titular.id });
    const a = await sembrar(c, "1");
    const repetido = await post(c, "/masivas/excluir", { items: [{ compraId: a, versionBase: 1 }, { compraId: a.toUpperCase(), versionBase: 1 }], motivo: "x" });
    expect(repetido.status).toBe(400);
    const ajenas = [
      await sembrar(vecino, "1"),
      await v.sembrarCompra(F.tenantId, delOtro.id, { serie: "F001", numero: "1", usuarioId: F.titular.id }),
      await sembrar(c, "2", { periodo: "202609" }),
      await sembrar(c, "3", { origen: "agregada", descartada: true }),
    ];
    const agregada = await sembrar(c, "4", { origen: "agregada" });
    const r = await ok(post(c, "/masivas/excluir", { items: [a, agregada, ...ajenas].map((compraId) => ({ compraId, versionBase: 1 })), motivo: " lote " }));
    expect(r.aplicadas).toBe(2);
    expect(r.rechazadas.map((x: any) => x.codigo)).toEqual(ajenas.map(() => "no_encontrada"));
    for (const id of ajenas) expect(await v.versiones(id)).toHaveLength(1);
    expect((await v.versiones(a)).at(-1)).toMatchObject({ excluida: true, motivo: "lote" });
    expect((await pie(c, "vista=excluidas")).n).toBe(1);
    expect((await pie(c)).n).toBe(0);
  });

  it("dos personas excluyen la misma fila a la vez, fila contra fila y fila contra lote: gana una y queda su motivo", async () => {
    const c = await nuevoCliente();
    for (let i = 1; i <= 6; i++) {
      const id = await sembrar(c, String(i));
      const uno = post(c, `/${id}/excluir`, { versionBase: 1, motivo: "de una" });
      const dos = i % 2 === 0 ? post(c, `/${id}/excluir`, { versionBase: 1, motivo: "de otra" }, otro) : post(c, "/masivas/excluir", { items: [{ compraId: id, versionBase: 1 }], motivo: "de otra" }, otro);
      const [x, y] = await Promise.all([uno, dos]);
      const ganoUno = x.status === 200;
      const ganoDos = i % 2 === 0 ? y.status === 200 : y.status === 200 && y.body.aplicadas === 1;
      expect([ganoUno, ganoDos].filter(Boolean), `${x.text} ${y.text}`).toHaveLength(1);
      expect([200, 409]).toContain(x.status);
      const vs = await v.versiones(id);
      expect(vs).toHaveLength(2);
      expect(vs[1]!.motivo).toBe(ganoUno ? "de una" : "de otra");
    }
  });

  it("exclusiones antiguas con null, «» o solo espacios: el Excel dice «Sin motivo registrado», suman en su vista y se restauran", async () => {
    const c = await nuevoCliente();
    const antiguos = [null, "", "  \u00a0 "];
    const ids: string[] = [];
    for (const [i, motivo] of antiguos.entries()) ids.push(await sembrar(c, String(i + 1), { razonSocial: `A${i}`, versiones: [{ excluida: true, motivo, accion: "excluir" }] }));
    for (const f of await filas(c, "&vista=excluidas&orden=estado")) expect(filaCompraVistaSchema.safeParse(f).success).toBe(true);
    expect(await pie(c, "vista=excluidas")).toMatchObject({ n: 3, casilleros: { total: "354.00" } });
    const x = await v.bin(contador, "GET", `${base(c.id)}/exportar.xlsx`);
    const hoja = leerLibroXlsx(new Uint8Array(x.bytes)).find((h) => h.nombre === "Excluidas")!;
    antiguos.forEach((_, i) => expect(hoja.filas.find((f) => f[6]?.valor === `A${i}`)!.map((k) => k?.valor)).toContain("Sin motivo registrado"));
    // Un motivo nuevo exige restaurar antes; una excluida no se vuelve a excluir.
    const r = await post(c, `/${ids[0]}/excluir`, { versionBase: 2, motivo: "ahora sí" });
    expect([r.status, r.body.codigo]).toEqual([409, "fila_excluida"]);
    const lote = await ok(post(c, "/masivas/restaurar", { items: ids.map((compraId) => ({ compraId, versionBase: 2 })) }));
    expect(lote.aplicadas).toBe(3);
    await exigirResumen(c);
  });
});

describe("R-1 · CA-3 · origen, estado y pie tras cada acción", () => {
  it("«corregida» compara valores con la versión 1 en cada paso; el pie sigue igual al resumen y a las filas", async () => {
    const c = await nuevoCliente();
    const usd = { moneda: "USD" as const, tipoCambio: "3.750" };
    await sembrar(c, "900", { periodo: "202609" }); // proveedor conocido: sin R-NEW al reevaluar
    const pen = await sembrar(c, "1");
    const revisar = await sembrar(c, "2", { ...usd, versiones: [{ montos: { biDg: "200.00", igvDg: "36.00" }, accion: "editar" }] });
    const [conv, ya] = [await sembrar(c, "3", { ...usd, origen: "agregada" }), await sembrar(c, "4", { ...usd, origen: "agregada" })];
    const paso = async (nota: string, id: string, ruta: string, cuerpo: Record<string, unknown>, esperado: string, estado: string) => {
      const antes = await una(c, id);
      const masiva = ruta.startsWith("/masivas");
      const datos = masiva ? { items: [{ compraId: id, versionBase: antes.version }], ...cuerpo } : { versionBase: antes.version, ...cuerpo };
      const r = await ok(post(c, ruta === "/deshacer" || ruta === "/rehacer" ? ruta : masiva ? ruta : `/${id}${ruta}`, datos), nota);
      if (masiva) expect(r.aplicadas, `${nota} ${JSON.stringify(r)}`).toBe(1);
      const f = await una(c, id);
      expect([origenDeCompra(f), estadoDeCompra(f)], nota).toEqual([esperado, estado]);
      // La fila de la respuesta dice lo mismo que el listado.
      if (r.fila !== undefined) expect([r.fila.corregida, r.fila.glosa, r.fila.estadoMontos], nota).toEqual([f.corregida, f.glosa, f.estadoMontos]);
      for (const q of ["", "vista=excluidas"]) expect(await pie(c, q), nota).toEqual(pieDe(await filas(c, `&${q}`)));
      await exigirResumen(c, nota);
    };
    await paso("editar solo un dato para SUNAT", pen, "/editar", { cambios: { datosOficiales: { fechaVencimiento: "2026-11-05" } } }, "sunat", "ok");
    await paso("editar al mismo valor", pen, "/editar", { cambios: { biDg: "100" } }, "sunat", "ok");
    await paso("editar", pen, "/editar", { cambios: { biDg: "100.01" } }, "sunat_corregida", "ok");
    await paso("volver a mano al original", pen, "/editar", { cambios: { biDg: "100.00" } }, "sunat", "ok");
    await paso("reclasificar", pen, "/clasificar", { destino: "DNG" }, "sunat_corregida", "ok");
    await paso("excluir", pen, "/excluir", { motivo: "x" }, "sunat_corregida", "excluida");
    await paso("deshacer la exclusión", pen, "/deshacer", {}, "sunat_corregida", "ok");
    await paso("deshacer la clasificación", pen, "/deshacer", {}, "sunat", "ok");
    await paso("rehacer la clasificación", pen, "/rehacer", {}, "sunat_corregida", "ok");
    await paso("rehacer la exclusión", pen, "/rehacer", {}, "sunat_corregida", "excluida");
    await paso("excluir la por revisar", revisar, "/excluir", { motivo: "x" }, "sunat_corregida", "excluida");
    await paso("restaurarla", revisar, "/restaurar", {}, "sunat_corregida", "con_observacion");
    await paso("«Ya están en soles» en la por revisar", revisar, "/masivas/moneda-montos", { decision: "ya_en_soles" }, "sunat_corregida", "ok");
    await paso("deshacerlo", revisar, "/deshacer", {}, "sunat_corregida", "con_observacion");
    await paso("«Convertir»", conv, "/masivas/moneda-montos", { decision: "convertir" }, "a_mano", "ok");
    await paso("deshacer «Convertir»", conv, "/deshacer", {}, "a_mano", "con_observacion");
    await paso("«Ya están en soles»", ya, "/masivas/moneda-montos", { decision: "ya_en_soles" }, "a_mano", "ok");
  });
});

describe("R-1 · glosa de XML raros", () => {
  const PRIMERA = "<cbc:Description>x</cbc:Description>";
  async function glosaDe(items: number, primera: string) {
    const c = await nuevoCliente();
    const id = await sembrar(c, "2056", { doc: "20700000045", montos: { biDg: "100.00", igvDg: "18.00" } });
    const xml = xmlConLineasMinimas(items, c.ruc).replace(PRIMERA, () => `<cbc:Description>${primera}</cbc:Description>`);
    const r = await pedirXml(v, contador, "POST", `${base(c.id)}/${id}/xml`, bytes(xml));
    expect(r.status, r.texto).toBe(200);
    for (const q of ["orden=glosa", "orden=glosa&sentido=desc"]) await ok(get(c, `?${q}`));
    const f = await una(c, id);
    expect(filaCompraVistaSchema.safeParse(f).success).toBe(true);
    return f.glosa;
  }

  it("cientos de ítems, HTML, fórmula y emojis en el corte: texto intacto, hasta 200 y sin medio carácter", async () => {
    expect(await glosaDe(800, "Primero")).toEqual({ texto: "Primero", mas: 799 });
    expect(await glosaDe(2, "&lt;img src=x onerror=alert(1)&gt;")).toEqual({ texto: "<img src=x onerror=alert(1)>", mas: 1 });
    expect(await glosaDe(1, '=HYPERLINK("http://x.test")')).toEqual({ texto: '=HYPERLINK("http://x.test")', mas: 0 });
    // Saltos y controles dentro del texto: llegan como están (JSON los escapa); no rompen el listado ni el orden por glosa.
    expect((await glosaDe(1, "Zapatilla\n\tde&#x85; prueba"))!.texto).toBe("Zapatilla\n\tde\u0085 prueba");
    const largo = (await glosaDe(1, `a${"\u{1f45f}".repeat(150)}`))!.texto;
    expect(largo.length).toBeLessThanOrEqual(200);
    expect(largo).not.toMatch(/\p{Cs}/u);
  });

  it("primera descripción vacía o en blanco: sin glosa, no una celda que parece vacía", async () => {
    for (const blanco of ["", "   ", "\n\t \u00a0", "\u200b\u200b"]) expect(await glosaDe(3, blanco), JSON.stringify(blanco)).toBeNull();
  });
});
