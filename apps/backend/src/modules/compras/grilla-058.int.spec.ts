/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON dinámicos en pruebas */
// Spec 058a (T4, rojo): por HTTP, el orden del listado y su cursor (R-3), el motivo obligatorio (R-4, CA-4), las exclusiones
// antiguas (CA-5) y los extras de la fila (`glosa`, `corregida`) en toda respuesta con fila (R-1, CA-3). Los totales, en
// `totales.int.spec.ts`. Las sentencias de cada orden se prueban a fondo en `tests/aislamiento/compras-grilla-058.spec.ts`.
import { ORDENES_COMPRAS } from "@contapp/shared";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  abrirBancoCompras,
  base,
  leerLibroXlsx,
  PERIODO,
  type Actor,
  type BancoCompras,
  type Estudio,
} from "../../../test/soporte-compras.js";
import {
  bytes,
  pedirXml,
  prepararStorage,
  xmlDe,
  type StoragePrueba,
} from "../../../test/soporte-xml.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 120_000 });

let st: StoragePrueba;
let v: BancoCompras;
let E: Estudio;
let contador: Actor;

beforeAll(async () => {
  st = prepararStorage();
  v = await abrirBancoCompras();
  E = await v.estudio();
  contador = await v.b.c.p.b.miembro(E.tenantId, "contador");
});
afterAll(async () => {
  await v?.cerrar();
  st?.restaurar();
});

type Cliente = { id: string; ruc: string };
const nuevoCliente = () => v.cliente(E, { responsable: contador.id });
const u = (): string => E.titular.id;
const leer = (c: Cliente, ruta = "") =>
  v.llamar(contador, "GET", `${base(c.id)}${ruta}`);
const post = (c: Cliente, ruta: string, cuerpo?: unknown) =>
  v.llamar(contador, "POST", `${base(c.id)}${ruta}`, cuerpo ?? {});
const sembrar = (c: Cliente, numero: string, o: Record<string, unknown> = {}) =>
  v.sembrarCompra(E.tenantId, c.id, {
    serie: "F001",
    numero,
    usuarioId: u(),
    ...o,
  });

async function filas(c: Cliente, query = ""): Promise<any[]> {
  const r = await leer(c, query);
  expect(r.status, r.text).toBe(200);
  return r.body.filas as any[];
}
const numeros = async (c: Cliente, query = "") =>
  (await filas(c, query)).map((f) => f.numero as string);
function exigir400(
  r: { status: number; body: any; text: string },
  nota = "",
): void {
  expect(r.status, `${nota} ${r.text}`).toBe(400);
  expect(r.body, nota).toEqual({ codigo: "solicitud_invalida" });
}

// --- orden y cursor --------------------------------------------------------------------------------------------------

describe("R-3 · orden y cursor por HTTP", () => {
  let c: Cliente;

  beforeAll(async () => {
    c = await nuevoCliente();
    // En el orden de siempre (fecha): 1, 2, 3, 4, 5.
    const dar = (
      n: string,
      fecha: string,
      biDg: string,
      razonSocial: string | null,
    ) => sembrar(c, n, { fecha, montos: { biDg }, razonSocial });
    await dar("1", "2026-10-01", "30.00", "CARLOS SAC");
    await dar("2", "2026-10-02", "10.00", null);
    await dar("3", "2026-10-03", "50.00", "ANA SAC");
    await dar("4", "2026-10-04", "20.00", "DIEGO SAC");
    await dar("5", "2026-10-05", "40.00", "BETO SAC");
  });

  it("sin orden, el de siempre; con orden, el pedido; los vacíos al final en ambos sentidos", async () => {
    expect(await numeros(c)).toEqual(["1", "2", "3", "4", "5"]);
    expect(await numeros(c, "?orden=fecha&sentido=desc")).toEqual([
      "5",
      "4",
      "3",
      "2",
      "1",
    ]);
    expect(await numeros(c, "?orden=total")).toEqual(["2", "4", "1", "5", "3"]);
    expect(await numeros(c, "?orden=total&sentido=desc")).toEqual([
      "3",
      "5",
      "1",
      "4",
      "2",
    ]);
    expect(await numeros(c, "?orden=proveedor&sentido=asc")).toEqual([
      "3",
      "5",
      "1",
      "4",
      "2",
    ]);
    expect(await numeros(c, "?orden=proveedor&sentido=desc")).toEqual([
      "4",
      "1",
      "5",
      "3",
      "2",
    ]);
  });

  it("toda columna ordenable responde 200 con las cinco filas, en ambos sentidos", async () => {
    for (const orden of ORDENES_COMPRAS) {
      for (const sentido of ["asc", "desc"]) {
        const ns = await numeros(c, `?orden=${orden}&sentido=${sentido}`);
        expect([...ns].sort(), `${orden} ${sentido}`).toEqual([
          "1",
          "2",
          "3",
          "4",
          "5",
        ]);
      }
    }
  });

  it.each([
    "orden=total",
    "orden=total&sentido=desc",
    "orden=proveedor",
    "orden=fecha&sentido=desc",
    "orden=glosa&sentido=desc",
  ])(
    "paginando de a 2 con «%s» se recorre el mismo orden sin repetir ni saltar",
    async (query) => {
      const todas = await numeros(c, `?${query}`);
      const juntadas: string[] = [];
      let cursor: string | null = null;
      for (let i = 0; i < 5; i++) {
        const r: any = await leer(
          c,
          `?${query}&limite=2${cursor === null ? "" : `&cursor=${encodeURIComponent(cursor)}`}`,
        );
        expect(r.status, r.text).toBe(200);
        juntadas.push(...r.body.filas.map((f: any) => f.numero));
        cursor = r.body.siguiente;
        if (cursor === null) break;
      }
      expect(juntadas).toEqual(todas);
    },
  );

  it.each([
    "orden=precio",
    "orden=montos.total",
    "orden=",
    "sentido=up",
    "orden=total&sentido=ASC",
  ])("«%s»: 400", async (query) => {
    exigir400(await leer(c, `?${query}`));
  });

  const cursorDe = async (query: string): Promise<string> => {
    const r = await leer(c, `?${query}${query === "" ? "" : "&"}limite=2`);
    expect(r.status, r.text).toBe(200);
    expect(r.body.siguiente).not.toBeNull();
    return r.body.siguiente as string;
  };
  const conCursor = (query: string, cursor: string) =>
    leer(
      c,
      `?${query}${query === "" ? "" : "&"}limite=2&cursor=${encodeURIComponent(cursor)}`,
    );

  it.each([
    ["el de siempre, pidiendo otro orden", "", "orden=total"],
    ["el de un orden, sin pedirlo", "orden=total", ""],
    ["el de otra columna", "orden=total", "orden=biDg"],
    ["el de otro sentido", "orden=total", "orden=total&sentido=desc"],
    ["el de fecha descendente, en ascendente", "orden=fecha&sentido=desc", ""],
    ["el de texto, en una columna de monto", "orden=proveedor", "orden=total"],
  ])("un cursor ajeno (%s) es 400", async (_n, origen, destino) => {
    exigir400(await conCursor(destino, await cursorDe(origen)));
  });

  it("el cursor de un orden alterado (clave que no es de su tipo, columna inventada o claves de más) es 400", async () => {
    const bueno = JSON.parse(
      Buffer.from(await cursorDe("orden=total"), "base64url").toString("utf8"),
    ) as Record<string, unknown>;
    expect(bueno).toHaveProperty("o", "total");
    expect(bueno).toHaveProperty("k");
    const codificar = (x: unknown) =>
      Buffer.from(JSON.stringify(x), "utf8").toString("base64url");
    // Control: sin tocarlo, sirve.
    expect((await conCursor("orden=total", codificar(bueno))).status).toBe(200);
    for (const [nota, alterado] of [
      ["k texto", { ...bueno, k: "no es un monto" }],
      ["k objeto", { ...bueno, k: { x: 1 } }],
      ["k con SQL", { ...bueno, k: "1); drop table compra;--" }],
      ["columna inventada", { ...bueno, o: "precio" }],
      ["sentido inventado", { ...bueno, d: "arriba" }],
      ["clave de más", { ...bueno, x: 1 }],
    ] as const) {
      exigir400(await conCursor("orden=total", codificar(alterado)), nota);
    }
  });
});

// --- motivo obligatorio ----------------------------------------------------------------------------------------------

const INVALIDOS: readonly [string, unknown][] = [
  ["sin motivo", undefined],
  ["vacío", ""],
  ["solo espacios", "   "],
  ["solo separadores de Unicode", "\u00a0\u2003 "],
  ["solo invisibles de formato", "\u200b\u200b"],
  ["201 caracteres", "x".repeat(201)],
  ["null", null],
  ["un número", 5],
];

describe("R-4 · CA-4 · motivo obligatorio al excluir: fila del SIRE, agregada y lote", () => {
  let c: Cliente;
  let sire: string;
  let agregada: string;

  beforeAll(async () => {
    c = await nuevoCliente();
    sire = await sembrar(c, "1");
    agregada = await sembrar(c, "2", { origen: "agregada" });
  });

  it.each(INVALIDOS)(
    "%s: 400 en los tres caminos y nada escrito",
    async (_n, motivo) => {
      const antes = await v.foto(c.id);
      const extra = motivo === undefined ? {} : { motivo };
      exigir400(
        await post(c, `/${sire}/excluir`, { versionBase: 1, ...extra }),
        "fila del SIRE",
      );
      exigir400(
        await post(c, `/${agregada}/excluir`, { versionBase: 1, ...extra }),
        "fila agregada",
      );
      exigir400(
        await post(c, "/masivas/excluir", {
          items: [sire, agregada].map((compraId) => ({
            compraId,
            versionBase: 1,
          })),
          ...extra,
        }),
        "lote",
      );
      expect(await v.foto(c.id)).toEqual(antes);
    },
  );

  it("un motivo válido se guarda recortado; 200 caracteres con espacios alrededor, también", async () => {
    const x = await nuevoCliente();
    const [a, b] = [await sembrar(x, "1"), await sembrar(x, "2")];
    const r = await post(x, `/${a}/excluir`, {
      versionBase: 1,
      motivo: "  uso personal  ",
    });
    expect(r.status, r.text).toBe(200);
    expect(r.body.fila.motivo).toBe("uso personal");
    const m = await post(x, "/masivas/excluir", {
      items: [{ compraId: b, versionBase: 1 }],
      motivo: ` ${"y".repeat(200)} `,
    });
    expect(m.body.aplicadas, m.text).toBe(1);
    expect((await v.versiones(b)).at(-1)!.motivo).toBe("y".repeat(200));
  });

  it("un lote de 12 guarda el mismo motivo en las 12", async () => {
    const x = await nuevoCliente();
    const ids: string[] = [];
    for (let n = 1; n <= 12; n++) ids.push(await sembrar(x, String(n)));
    const r = await post(x, "/masivas/excluir", {
      items: ids.map((compraId) => ({ compraId, versionBase: 1 })),
      motivo: "no es del giro",
    });
    expect(r.body.aplicadas, r.text).toBe(12);
    for (const id of ids)
      expect((await v.versiones(id)).at(-1)).toMatchObject({
        excluida: true,
        motivo: "no es del giro",
      });
    expect((await filas(x, "?vista=excluidas")).map((f) => f.motivo)).toEqual(
      ids.map(() => "no es del giro"),
    );
  });

  it("excluir una agregada la descarta e informa el motivo; /descartar no lo pide", async () => {
    const x = await nuevoCliente();
    const [a, b] = [
      await sembrar(x, "1", { origen: "agregada" }),
      await sembrar(x, "2", { origen: "agregada" }),
    ];
    const r = await post(x, `/${a}/excluir`, {
      versionBase: 1,
      motivo: "duplicada",
    });
    expect(r.status, r.text).toBe(200);
    expect(r.body.fila).toMatchObject({
      excluida: true,
      motivo: "duplicada",
      glosa: null,
      corregida: false,
    });
    const d = await post(x, `/${b}/descartar`, { versionBase: 1 });
    expect(d.status, d.text).toBe(200);
    expect(await filas(x)).toEqual([]);
  });
});

// --- exclusiones antiguas --------------------------------------------------------------------------------------------

describe("CA-5 · una exclusión antigua, sin motivo, no bloquea", () => {
  async function caso() {
    const c = await nuevoCliente();
    const antigua = await sembrar(c, "1", {
      razonSocial: "ANTIGUA SAC",
      versiones: [{ excluida: true, motivo: null, accion: "excluir" }],
    });
    await sembrar(c, "2", {
      razonSocial: "CON MOTIVO SAC",
      versiones: [{ excluida: true, motivo: "zapatillas", accion: "excluir" }],
    });
    await sembrar(c, "3", { razonSocial: "VIGENTE SAC" });
    return { c, antigua };
  }

  it("se lee con motivo null, y marcar revisado no se bloquea", async () => {
    const { c } = await caso();
    expect(
      (await filas(c, "?vista=excluidas")).map((f) => [f.numero, f.motivo]),
    ).toEqual([
      ["1", null],
      ["2", "zapatillas"],
    ]);
    const r = await post(c, "/estado/revisar");
    expect(r.status, r.text).toBe(200);
  });

  it("se restaura, y deshacer o rehacer la deja como estaba: excluida sin motivo", async () => {
    const { c, antigua } = await caso();
    expect(
      (await post(c, `/${antigua}/restaurar`, { versionBase: 2 })).status,
    ).toBe(200);
    expect((await post(c, "/deshacer")).status).toBe(200);
    expect((await v.versiones(antigua)).at(-1)).toMatchObject({
      excluida: true,
      motivo: null,
    });
    expect((await post(c, "/rehacer")).status).toBe(200);
    expect((await v.versiones(antigua)).at(-1)).toMatchObject({
      excluida: false,
      motivo: null,
    });
  });

  it("en el Excel, «Excluidas» dice «Sin motivo registrado» solo donde falta; «Compras» no lo dice", async () => {
    const { c } = await caso();
    const r = await v.bin(
      contador,
      "GET",
      `${base(c.id, PERIODO)}/exportar.xlsx`,
    );
    expect(r.status, r.texto.slice(0, 200)).toBe(200);
    const hojas = leerLibroXlsx(new Uint8Array(r.bytes));
    const textos = (nombre: string, proveedor: string) =>
      hojas
        .find((h) => h.nombre === nombre)!
        .filas.find((f) => f.some((x) => x?.valor === proveedor))!
        .map((x) => x?.valor);
    expect(textos("Excluidas", "ANTIGUA SAC")).toContain(
      "Sin motivo registrado",
    );
    expect(textos("Excluidas", "CON MOTIVO SAC")).toContain("zapatillas");
    expect(textos("Excluidas", "CON MOTIVO SAC")).not.toContain(
      "Sin motivo registrado",
    );
    expect(textos("Compras", "VIGENTE SAC")).not.toContain(
      "Sin motivo registrado",
    );
  });
});

// --- extras de la fila -----------------------------------------------------------------------------------------------

const GLOSA = {
  texto: "Par de zapatillas deportivas de prueba (PRUEBA)",
  mas: 0,
};

describe("R-1 · CA-3 · glosa y corregida en toda respuesta con fila", () => {
  /** La zapatilla F001-5070 del fixture (la agregan `sembrarFixture` y su XML subido por la ruta de la lupa). */
  async function zapatilla() {
    const c = await nuevoCliente();
    const ids = await v.sembrarFixture(E.tenantId, c.id, { usuarioId: u() });
    const id = ids["F001-5070"]!;
    const x = await pedirXml(
      v,
      contador,
      "POST",
      `${base(c.id)}/${id}/xml`,
      bytes(xmlDe("5070", c.ruc)),
    );
    expect(x.status, x.texto).toBe(200);
    return { c, id, ids };
  }
  const enLista = async (c: Cliente, id: string, query = "") =>
    (await filas(c, query)).find((f) => f.id === id);
  /** La fila de una acción: el estado pedido (200 por defecto; 201 si agrega) y las dos propiedades presentes (sin ellas la celda se borraría al editar). */
  async function accion(
    c: Cliente,
    ruta: string,
    cuerpo: unknown,
    estadoEsperado = 200,
  ) {
    const r = await post(c, ruta, cuerpo);
    expect(r.status, `${ruta}: ${r.text}`).toBe(estadoEsperado);
    expect(Object.keys(r.body.fila), ruta).toEqual(
      expect.arrayContaining(["glosa", "corregida"]),
    );
    return r.body.fila as {
      glosa: unknown;
      corregida: boolean;
      version: number;
    };
  }

  it("listado y detalle: la glosa del XML subido; sin XML, null; sin corregir, false", async () => {
    const { c, id, ids } = await zapatilla();
    expect(await enLista(c, id)).toMatchObject({
      glosa: GLOSA,
      corregida: false,
    });
    expect(await enLista(c, ids["F001-1040"]!)).toMatchObject({
      glosa: null,
      corregida: false,
    });
    const d = await leer(c, `/${id}`);
    expect(d.body.vigente).toMatchObject({ glosa: GLOSA, corregida: false });
  });

  it("editar, clasificar, excluir y restaurar las traen; deshacer todo devuelve el origen a «SUNAT»", async () => {
    const { c, id } = await zapatilla();
    expect(
      await accion(c, `/${id}/editar`, {
        versionBase: 1,
        cambios: { biDg: "200.00" },
      }),
    ).toMatchObject({
      glosa: GLOSA,
      corregida: true,
    });
    expect(
      await accion(c, `/${id}/clasificar`, { versionBase: 2, destino: "DNG" }),
    ).toMatchObject({ glosa: GLOSA, corregida: true });
    expect(
      await accion(c, `/${id}/excluir`, {
        versionBase: 3,
        motivo: "uso personal",
      }),
    ).toMatchObject({ glosa: GLOSA, corregida: true });
    expect(await enLista(c, id, "?vista=excluidas")).toMatchObject({
      glosa: GLOSA,
      corregida: true,
    });
    expect(
      await accion(c, `/${id}/restaurar`, { versionBase: 4 }),
    ).toMatchObject({ glosa: GLOSA, corregida: true });
    for (let i = 0; i < 4; i++)
      expect((await post(c, "/deshacer")).status).toBe(200);
    expect(await enLista(c, id)).toMatchObject({
      glosa: GLOSA,
      corregida: false,
    });
  });

  it("excluir sin cambiar montos no la marca corregida; aceptar R-GP trae los extras", async () => {
    const { c, id } = await zapatilla();
    expect(
      await accion(c, `/${id}/sugerencias/aceptar`, {
        versionBase: 1,
        regla: "R-GP",
        confirmar: true,
      }),
    ).toMatchObject({
      glosa: GLOSA,
      corregida: false,
    });
    expect(
      await accion(c, `/${id}/restaurar`, { versionBase: 2 }),
    ).toMatchObject({ glosa: GLOSA, corregida: false });
  });

  it("San Juan: aceptar R-ISC la marca corregida", async () => {
    const { c, ids } = await zapatilla();
    expect(
      await accion(c, `/${ids["F001-1040"]}/sugerencias/aceptar`, {
        versionBase: 1,
        regla: "R-ISC",
        confirmar: true,
      }),
    ).toMatchObject({ glosa: null, corregida: true });
  });

  it("una agregada es «a mano»: ni al agregarla ni al editarla se marca corregida", async () => {
    const c = await nuevoCliente();
    const alta = await accion(
      c,
      "",
      {
        tipo: "01",
        serie: "E001",
        numero: "1",
        proveedor: {
          tipo: "6",
          numero: "20700000099",
          razonSocial: "AGREGADA SAC",
        },
        fecha: "2026-10-05",
        moneda: "PEN",
        montos: { biDg: "100.00", igvDg: "18.00" },
      },
      201,
    );
    expect(alta).toMatchObject({ glosa: null, corregida: false });
    const [f] = await filas(c);
    expect(
      await accion(c, `/${f.id}/editar`, {
        versionBase: 1,
        cambios: { biDg: "90.00" },
      }),
    ).toMatchObject({ corregida: false });
    expect(
      await accion(c, `/${f.id}/descartar`, { versionBase: 2 }),
    ).toMatchObject({ glosa: null, corregida: false });
  });
});
