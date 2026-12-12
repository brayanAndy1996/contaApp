// Spec 046 (T3, rojo): filtro y campo del número de documento en la bandeja y escritura del worker, contra la BD real (CA-11, RLS de
// 0102). Estudios sembrados con `sembrarEstudio` (soporte-prueba.ts); el número se pone con el superusuario y se lee con los roles de
// la app. Necesita DATABASE_URL y MIGRATIONS_DATABASE_URL (si faltan, FALLA) y la migración 0102: falla hoy porque no existe.
// Contrato (ver también numero-documento.spec.ts): `filtros.numero` = igualdad exacta con `buzon_mensaje.numero_documento`;
// `FilaBandejaBuzon.numeroDocumento` = esa columna (string | null); el alcance, la RLS y el resto de filtros no cambian.
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type ContappDb } from "../client";
import {
  listarBandeja,
  type FiltrosBandejaBuzon,
  type PosicionBandeja,
} from "./bandeja";
import { insertarMensajeBuzon } from "./escritura";
import {
  abrirAdmin,
  abrirBackend,
  exigirEntorno,
  sembrarEstudio,
  type Alcance,
  type Estudio,
} from "./soporte-prueba";

const N1 = "0001-2026";
const N2 = "0002-2026";

let admin: Pool;
let backend: ContappDb;
let worker: ContappDb;
let A: Estudio;
let B: Estudio;
/** Ids de A con cada número (clientes visibles y no archivados). */
let conN1: string[] = [];
let conN2: string[] = [];
let n1Asignados: string[] = []; // los de N1 en clientes asignados al contador
let n1NoAsignados: string[] = [];
let idB: string;
const limpiezas: Array<() => Promise<void>> = [];

const GLOBAL: Alcance = { tipo: "global" };
const asignadoA = (): Alcance => ({ tipo: "asignado", usuarioId: A.contador.id });

beforeAll(async () => {
  exigirEntorno();
  admin = abrirAdmin();
  backend = abrirBackend();
  worker = createDb({ rolApp: "contapp_worker", poolMax: 2 });
  A = await sembrarEstudio(admin, { clientes: 40, semilla: 46 });
  limpiezas.push(A.limpiar);
  B = await sembrarEstudio(admin, { clientes: 10, semilla: 47 });
  limpiezas.push(B.limpiar);

  const visibles = A.clientes.filter((c) => !c.archivado);
  const asignados = visibles.filter((c) => c.asignados.has(A.contador.id));
  const noAsignados = visibles.filter((c) => !c.asignados.has(A.contador.id));
  const de = (cs: typeof visibles, n: number, desde = 0): string[] =>
    cs
      .flatMap((c) => A.mensajes.filter((m) => m.clienteId === c.id).slice(0, 1))
      .slice(desde, desde + n)
      .map((m) => m.id);
  // Precondición del escenario: hay mensajes en clientes asignados y no asignados.
  n1Asignados = de(asignados, 2);
  n1NoAsignados = de(noAsignados, 2);
  conN1 = [...n1Asignados, ...n1NoAsignados];
  conN2 = [...de(asignados, 1, 2), ...de(noAsignados, 1, 2)];
  expect(n1Asignados).toHaveLength(2);
  expect(n1NoAsignados).toHaveLength(2);
  expect(conN2).toHaveLength(2);

  idB = B.mensajes.find((m) => !B.clientes.find((c) => c.id === m.clienteId)!.archivado)!.id;
  await admin.query(
    "update buzon_mensaje set numero_documento = $2 where tenant_id = $1 and id = any($3::uuid[])",
    [A.tenantId, N1, conN1],
  );
  await admin.query(
    "update buzon_mensaje set numero_documento = $2 where tenant_id = $1 and id = any($3::uuid[])",
    [A.tenantId, N2, conN2],
  );
  await admin.query(
    "update buzon_mensaje set numero_documento = $2 where tenant_id = $1 and id = $3",
    [B.tenantId, N1, idB],
  ); // el mismo número en otro estudio
}, 180_000);

afterAll(async () => {
  for (const l of limpiezas) await l().catch(() => undefined);
  await worker?.close();
  await backend?.close();
  await admin?.end();
});

async function listar(
  e: Estudio,
  alcance: Alcance,
  filtros: FiltrosBandejaBuzon,
  posicion: PosicionBandeja | null = null,
  limite = 1000,
) {
  const usuario = alcance.tipo === "global" ? e.dueno.id : alcance.usuarioId;
  return backend.withTenant({ tenantId: e.tenantId, userId: usuario }, (tx) =>
    listarBandeja(tx, alcance, filtros, posicion, limite),
  );
}
const ids = (r: { filas: { id: string }[] }) => r.filas.map((f) => f.id).sort();

describe("filtro numero de la bandeja (CA-11)", () => {
  it("devuelve exactamente los mensajes con ese número, cada fila con su numeroDocumento", async () => {
    const r = await listar(A, GLOBAL, { numero: N1 });
    expect(ids(r)).toEqual([...conN1].sort());
    for (const f of r.filas) expect(f.numeroDocumento).toBe(N1);
    expect(r.hayMas).toBe(false);
  });

  it("otro número da otro conjunto; uno inexistente, ninguno", async () => {
    expect(ids(await listar(A, GLOBAL, { numero: N2 }))).toEqual([...conN2].sort());
    expect((await listar(A, GLOBAL, { numero: "0003-2026" })).filas).toEqual([]);
  });

  it("es igualdad exacta: prefijos, comodines y mayúsculas no coinciden", async () => {
    for (const numero of ["0001-202", "0001-2026 ", " 0001-2026", "%", "0001-2026%", "0001%", "_001-2026", "0001-2026' or '1'='1"]) {
      expect((await listar(A, GLOBAL, { numero })).filas, JSON.stringify(numero)).toEqual([]);
    }
  });

  it("sin numero, cada fila trae su número (null si no tiene) y el filtro no restringe", async () => {
    const r = await listar(A, GLOBAL, {});
    const porId = new Map(r.filas.map((f) => [f.id, f.numeroDocumento]));
    for (const id of conN1) expect(porId.get(id), id).toBe(N1);
    for (const id of conN2) expect(porId.get(id), id).toBe(N2);
    const sinNumero = r.filas.filter((f) => !conN1.includes(f.id) && !conN2.includes(f.id));
    expect(sinNumero.length).toBeGreaterThan(10);
    for (const f of sinNumero) expect(f.numeroDocumento).toBeNull();
  });

  it("se combina con un cliente fijado", async () => {
    const cliente = A.mensajes.find((m) => m.id === conN1[0])!.clienteId;
    const r = await listar(A, GLOBAL, { numero: N1, clienteId: cliente });
    const esperado = conN1.filter((id) => A.mensajes.find((m) => m.id === id)!.clienteId === cliente);
    expect(ids(r)).toEqual(esperado.sort());
    expect(esperado.length).toBeGreaterThan(0);
  });

  it("se combina con leido y con atencion", async () => {
    for (const leido of [true, false]) {
      const esperado = conN1.filter((id) => A.mensajes.find((m) => m.id === id)!.leido === leido);
      expect(ids(await listar(A, GLOBAL, { numero: N1, leido })), `leido ${leido}`).toEqual(esperado.sort());
    }
    const pendientes = conN1.filter((id) => {
      const m = A.mensajes.find((x) => x.id === id)!;
      return m.atendidoEn === null && !m.historico;
    });
    expect(ids(await listar(A, GLOBAL, { numero: N1, atencion: "pendientes" }))).toEqual(pendientes.sort());
  });

  it("pagina por posición sin perder ni repetir filas", async () => {
    const vistos: string[] = [];
    let posicion: PosicionBandeja | null = null;
    for (let i = 0; i < 10; i++) {
      const p = await listar(A, GLOBAL, { numero: N1 }, posicion, 1);
      vistos.push(...p.filas.map((f) => f.id));
      if (!p.hayMas) break;
      const u = p.filas[p.filas.length - 1]!;
      posicion = { fecha: u.fechaTexto, id: u.id };
    }
    expect([...vistos].sort()).toEqual([...conN1].sort());
    expect(new Set(vistos).size).toBe(vistos.length);
  });
});

describe("alcance y RLS con numero (mismo permiso y alcance que 024)", () => {
  it("el alcance asignado ve solo los mensajes de sus clientes", async () => {
    const r = await listar(A, asignadoA(), { numero: N1 });
    expect(ids(r)).toEqual([...n1Asignados].sort());
    for (const id of n1NoAsignados) expect(ids(r)).not.toContain(id);
  });

  it("«solo donde soy responsable» se combina con el número", async () => {
    const r = await listar(A, GLOBAL, { numero: N1, responsableId: A.contador.id });
    const esperado = conN1.filter((id) => {
      const c = A.clientes.find((x) => x.id === A.mensajes.find((m) => m.id === id)!.clienteId)!;
      return c.responsableId === A.contador.id;
    });
    expect(ids(r)).toEqual(esperado.sort());
  });

  it("el mismo número en otro estudio no se mezcla: cada estudio ve solo lo suyo", async () => {
    expect(ids(await listar(B, GLOBAL, { numero: N1 }))).toEqual([idB]);
    expect(ids(await listar(A, GLOBAL, { numero: N1 }))).not.toContain(idB);
  });

  it("con el contexto de otro estudio, el número de A no devuelve nada", async () => {
    const r = await listar(B, GLOBAL, { numero: N2 });
    expect(r.filas).toEqual([]);
  });
});

describe("escritura del worker (CA-11)", () => {
  it("insertarMensajeBuzon guarda numeroDocumento y la bandeja lo encuentra por ese número; sin número queda NULL", async () => {
    const cliente = A.clientes.find((c) => !c.archivado)!;
    const nuevo = (idSunat: string, numeroDocumento?: string | null) => ({
      clienteId: cliente.id,
      idSunat,
      asunto: `Resolución N° ${numeroDocumento ?? ""}`,
      remitente: "SUNAT",
      fecha: new Date(Date.now() - 3600_000),
      codigoTipo: null,
      categoria: "otro",
      critico: false,
      motivoCritico: null,
      versionCatalogo: 1,
      avisado: false,
      leidoEnSunat: false,
      adjuntosDeclarados: 0,
      ...(numeroDocumento === undefined ? {} : { numeroDocumento }),
    });
    const numero = `W-${randomUUID().slice(0, 8)}`;
    const [con, sin, nulo] = await worker.withTenant({ tenantId: A.tenantId }, async (tx) => [
      await insertarMensajeBuzon(tx, nuevo(`W-${randomUUID()}`, numero)),
      await insertarMensajeBuzon(tx, nuevo(`W-${randomUUID()}`)),
      await insertarMensajeBuzon(tx, nuevo(`W-${randomUUID()}`, null)),
    ]);
    expect(con).not.toBeNull();
    const r = await listar(A, GLOBAL, { numero });
    expect(r.filas.map((f) => f.id)).toEqual([con!.id]);
    expect(r.filas[0]!.numeroDocumento).toBe(numero);
    const todos = await listar(A, GLOBAL, {});
    for (const x of [sin, nulo]) {
      const fila = todos.filas.find((f) => f.id === x!.id);
      expect(fila, "el mensaje sin número está en la bandeja").toBeDefined();
      expect(fila!.numeroDocumento).toBeNull();
    }
  });

  it("un número de más de 40 caracteres lo rechaza la BD con solo el SQLSTATE 23514", async () => {
    const cliente = A.clientes.find((c) => !c.archivado)!;
    const e = await worker
      .withTenant({ tenantId: A.tenantId }, (tx) =>
        insertarMensajeBuzon(tx, {
          clienteId: cliente.id,
          idSunat: `W-${randomUUID()}`,
          asunto: "x",
          remitente: "SUNAT",
          fecha: new Date(),
          codigoTipo: null,
          categoria: "otro",
          critico: false,
          motivoCritico: null,
          versionCatalogo: 1,
          avisado: false,
          leidoEnSunat: false,
          adjuntosDeclarados: 0,
          numeroDocumento: "9".repeat(41),
        }),
      )
      .catch((x: unknown) => x);
    expect((e as { codigo?: string }).codigo).toBe("23514");
  });
});
