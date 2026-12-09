// Spec 046, T3 (CA-11), sin BD: el número de documento en la escritura del worker y en la consulta de la bandeja. Rojo (T6).
//
// CONTRATO que fijan estas pruebas (lo implementa T6 en `escritura.ts` y `bandeja.ts`; la columna es `buzon_mensaje.numero_documento`):
//   insertarMensajeBuzon(tx, { ..., numeroDocumento?: string | null })   escribe `numero_documento`; el valor viaja como parámetro
//                                       (nunca en el texto SQL); sin valor (omitido o null) escribe NULL (nunca `undefined`).
//   listarBandeja(tx, alcance, { ..., numero?: string }, posicion, limite)   `numero` = coincidencia EXACTA con `numero_documento`
//                                       (`m.numero_documento = $n`), en las tres formas de la consulta (cliente fijado, global, asignado
//                                       o «solo donde soy responsable»), como parámetro, combinado con el resto de filtros y la posición.
//                                       Sin `numero` no hay condición sobre la columna.
//   FilaBandejaBuzon.numeroDocumento: string | null   (columna `numero_documento` de la fila; ausente o NULL → null).
import { describe, expect, it } from "vitest";
import { errorPg, txFalso } from "../trabajos/soporte-prueba";
import { listarBandeja, type FiltrosBandejaBuzon } from "./bandeja";
import { BuzonRepoError } from "./errores";
import { insertarMensajeBuzon } from "./escritura";

const C = "0190a000-0000-7000-8000-0000000000c1";
const U = "0190a000-0000-7000-8000-0000000000d1";
const M = "0190a000-0000-7000-8000-0000000000b1";
const NUMERO = "0123-2026";
const ENTRADA = {
  clienteId: C,
  idSunat: "SUNAT-77",
  asunto: "Resolución N° 0123-2026",
  remitente: "SUNAT",
  fecha: new Date("2026-11-10T15:30:00Z"),
  codigoTipo: "COA",
  categoria: "coactiva",
  critico: true,
  motivoCritico: "codigo" as const,
  versionCatalogo: 1,
  avisado: true,
  leidoEnSunat: false,
  adjuntosDeclarados: 1,
};

describe("insertarMensajeBuzon con número de documento (046)", () => {
  it("escribe numero_documento y el valor viaja como parámetro, no en el texto", async () => {
    const { tx, llamadas } = txFalso({ rows: [{ id: M }] });
    await insertarMensajeBuzon(tx, { ...ENTRADA, numeroDocumento: NUMERO });
    const { texto, valores } = llamadas[0]!;
    expect(texto).toMatch(/insert into buzon_mensaje[^;]*numero_documento/i);
    expect(texto).toMatch(/on conflict[^;]*do nothing/i);
    expect(texto).not.toContain(NUMERO);
    expect(valores).toContain(NUMERO);
  });

  it("sin número (omitido o null) escribe NULL: el parámetro es null, nunca undefined", async () => {
    for (const entrada of [
      ENTRADA,
      { ...ENTRADA, numeroDocumento: null },
      { ...ENTRADA, numeroDocumento: undefined },
    ]) {
      const { tx, llamadas } = txFalso({ rows: [{ id: M }] });
      await insertarMensajeBuzon(tx, entrada);
      const { texto, valores } = llamadas[0]!;
      expect(texto).toMatch(/numero_documento/i);
      expect(valores).not.toContain(undefined);
      expect(valores).toContain(null);
    }
  });

  it("el número va en la misma posición que su columna: la sentencia tiene un parámetro por columna", async () => {
    const { tx, llamadas } = txFalso({ rows: [{ id: M }] });
    await insertarMensajeBuzon(tx, { ...ENTRADA, numeroDocumento: NUMERO });
    const { texto, valores } = llamadas[0]!;
    const columnas = /insert into buzon_mensaje\s*\(([^)]*)\)/i.exec(texto)?.[1] ?? "";
    expect(columnas.split(",").map((c) => c.trim())).toContain("numero_documento");
    const marcadores = new Set(texto.match(/\$\d+/g));
    expect(marcadores.size).toBe(valores.length);
    const pos = columnas.split(",").map((c) => c.trim()).indexOf("numero_documento");
    expect(valores[pos]).toBe(NUMERO);
  });

  it("un rechazo de la BD (23514, el CHECK de longitud) sale como BuzonRepoError con solo el SQLSTATE", async () => {
    const e = await insertarMensajeBuzon(txFalso(errorPg("23514")).tx, {
      ...ENTRADA,
      numeroDocumento: "1".repeat(41),
    }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(BuzonRepoError);
    expect((e as BuzonRepoError).codigo).toBe("23514");
    expect(JSON.stringify(e) + (e as Error).message).not.toContain("CANARIO");
  });
});

describe("listarBandeja con numero (046)", () => {
  const GLOBAL = { tipo: "global" } as const;
  const ASIGNADO = { tipo: "asignado", usuarioId: U } as const;

  async function consulta(
    alcance: Parameters<typeof listarBandeja>[1],
    filtros: FiltrosBandejaBuzon,
    posicion: Parameters<typeof listarBandeja>[3] = null,
  ) {
    const { tx, llamadas } = txFalso({ rows: [] });
    await listarBandeja(tx, alcance, filtros, posicion, 20);
    expect(llamadas).toHaveLength(1);
    return llamadas[0]!;
  }
  const condicion = /m\.numero_documento\s*=\s*\$(\d+)(?:::\w+)?/;

  it.each([
    ["alcance global (forma b)", GLOBAL, {}],
    ["alcance asignado (forma c)", ASIGNADO, {}],
    ["cliente fijado (forma a)", GLOBAL, { clienteId: C }],
    ["cliente fijado con alcance asignado", ASIGNADO, { clienteId: C }],
    ["solo donde soy responsable", GLOBAL, { responsableId: U }],
  ] as const)("%s: filtra con m.numero_documento = $n, con el valor como parámetro", async (_n, alcance, base) => {
    const { texto, valores } = await consulta(alcance, { ...base, numero: NUMERO });
    const m = condicion.exec(texto);
    expect(m, "falta la condición sobre numero_documento").not.toBeNull();
    expect(valores[Number(m![1]) - 1]).toBe(NUMERO);
    expect(texto).not.toContain(NUMERO);
  });

  it("un valor hostil solo aparece en los parámetros (nunca en el texto)", async () => {
    const hostil = "0001'; drop table buzon_mensaje; --";
    const { texto, valores } = await consulta(GLOBAL, { numero: hostil });
    expect(texto).not.toContain("drop table");
    expect(texto).not.toContain(hostil);
    expect(valores).toContain(hostil);
  });

  it("sin numero no hay condición sobre numero_documento", async () => {
    for (const alcance of [GLOBAL, ASIGNADO]) {
      const { texto } = await consulta(alcance, {});
      expect(texto).not.toMatch(/numero_documento\s*(=|like|ilike|in)/i);
    }
  });

  it("se combina con los demás filtros y con la posición, cada uno con su parámetro", async () => {
    const { texto, valores } = await consulta(
      GLOBAL,
      { numero: NUMERO, categoria: "coactiva", leido: false, atencion: "pendientes" },
      { fecha: "2026-11-10T15:30:00.000000Z", id: M },
    );
    expect(texto).toMatch(condicion);
    expect(texto).toMatch(/m\.categoria\s*=/);
    expect(texto).toMatch(/m\.leido_sunat\s*=/);
    expect(texto).toMatch(/\(m\.fecha, m\.id\) </);
    expect(valores).toEqual(expect.arrayContaining([NUMERO, "coactiva", false, M]));
    const marcadores = new Set(texto.match(/\$\d+/g));
    expect(marcadores.size).toBe(valores.length);
  });

  it("cada fila trae numeroDocumento: el texto de la columna, o null si es NULL o falta", async () => {
    const base = (id: string, extra: Record<string, unknown>) => ({
      id,
      asunto: "A",
      remitente: "SUNAT",
      fecha: new Date("2026-11-10T15:30:00Z"),
      fecha_texto: "2026-11-10T15:30:00.000000Z",
      categoria: "otro",
      critico: false,
      motivo_critico: null,
      leido_sunat: false,
      contenido_obtenido: false,
      adjuntos_declarados: 0,
      historico: false,
      atendido_en: null,
      atendido_por: null,
      atendido_por_nombre: null,
      cliente_id: C,
      razon_social: "Cliente",
      cliente_archivado: false,
      ...extra,
    });
    const { tx } = txFalso({
      rows: [
        base("0190a000-0000-7000-8000-000000000001", { numero_documento: NUMERO }),
        base("0190a000-0000-7000-8000-000000000002", { numero_documento: null }),
        base("0190a000-0000-7000-8000-000000000003", {}),
      ],
    });
    const { filas } = await listarBandeja(tx, GLOBAL, {}, null, 20);
    expect(filas.map((f) => f.numeroDocumento)).toEqual([NUMERO, null, null]);
  });
});
