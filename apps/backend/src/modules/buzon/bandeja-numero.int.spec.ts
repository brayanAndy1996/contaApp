/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON y filas de BD dinámicos en pruebas */
// Spec 046 · T4 (rojo): filtro `numero` y campo `numeroDocumento` con BD, alcance y RLS (plan 046 «Contratos»; CA-11). Contrato:
//  - `GET /buzon/mensajes?numero=X` y `GET /clientes/:id/buzon/mensajes?numero=X` devuelven solo las filas cuyo `numero_documento` es
//    exactamente X (sin prefijos ni subcadenas), con el mismo permiso y alcance que 024; cada fila lleva `numeroDocumento` (texto o null).
//  - 400 `solicitud_invalida` si no cumple `^[0-9-]{6,30}$`.
//  - Nunca se ven filas de otro estudio con el mismo número, ni de clientes fuera del alcance del actor (el SQL aplica el alcance).
// La siembra escribe `buzon_mensaje.numero_documento` (columna de la migración 0100, T6) por la conexión de migraciones. Rojo: la columna
// no existe (la siembra falla) y la ruta no conoce `numero` (400).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  abrirBancoBandeja,
  type Actor,
  type BancoBandeja,
  type Estudio,
} from "../../../test/soporte-bandeja.js";

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

const NUM_A = "0001-2026";
const NUM_B = "0002-2026";
const NUM_COMUN = "20260011234"; // el otro estudio usa el mismo número

let b: BancoBandeja;
let E: Estudio;
let F: Estudio;
let dueno: Actor;
let contador: Actor;
let clientes: { id: string }[] = [];
let ids: string[] = []; // mensajes de E: [A en c0, A en c1, A en c2, B en c0, sin número en c0, COMUN en c3, COMUN en c0]
let idsF: string[] = [];

const fijarNumero = async (mensajeIds: string[], numeros: (string | null)[]): Promise<void> => {
  await b.sqlReplica(
    `update buzon_mensaje m set numero_documento = u.n
       from unnest($1::uuid[], $2::text[]) as u(id, n) where m.id = u.id`,
    [mensajeIds, numeros],
  );
};
const global = (a: Actor, query = "") => b.llamar(a, "GET", `/buzon/mensajes${query ? `?${query}` : ""}`);
const delCliente = (a: Actor, id: string, query = "") =>
  b.llamar(a, "GET", `/clientes/${id}/buzon/mensajes${query ? `?${query}` : ""}`);

beforeAll(async () => {
  b = await abrirBancoBandeja();
  E = await b.estudio();
  F = await b.estudio();
  dueno = E.titular;
  contador = await b.v.b.c.p.b.miembro(E.tenantId, "contador");
  clientes = await b.clientesMasivos(E.tenantId, 4, { prefijo: "Numero" });
  // El Contador solo ve c0 y c1.
  await b.asignarMasivo(E.tenantId, contador.id, [clientes[0]!.id, clientes[1]!.id], "responsable");
  const fechas = [
    "2026-11-10T15:00:00.000001Z",
    "2026-11-10T15:00:00.000002Z",
    "2026-11-10T15:00:00.000003Z",
    "2026-11-10T15:00:00.000004Z",
    "2026-11-10T15:00:00.000005Z",
    "2026-11-10T15:00:00.000006Z",
    "2026-11-10T15:00:00.000007Z",
  ];
  const c = clientes.map((x) => x.id);
  const donde = [c[0]!, c[1]!, c[2]!, c[0]!, c[0]!, c[3]!, c[0]!];
  ids = await b.sembrarLote(E.tenantId, donde.map((clienteId, i) => ({ clienteId, fecha: fechas[i]! })));
  await fijarNumero(ids, [NUM_A, NUM_A, NUM_A, NUM_B, null, NUM_COMUN, NUM_COMUN]);

  const cF = await b.clientesMasivos(F.tenantId, 1, { prefijo: "Otro estudio" });
  idsF = await b.sembrarLote(F.tenantId, [{ clienteId: cF[0]!.id, fecha: fechas[0]! }]);
  await fijarNumero(idsF, [NUM_COMUN]);
});
afterAll(async () => {
  await b?.cerrar();
});

describe("046 · CA-11 · filtro numero en la bandeja global", () => {
  it("el Dueño ve exactamente las filas con ese número (todas las del estudio, ninguna del otro)", async () => {
    const r = await global(dueno, `numero=${NUM_A}&limite=100`);
    expect(r.status, r.text).toBe(200);
    expect(new Set(r.body.mensajes.map((m: any) => m.id))).toEqual(new Set([ids[0], ids[1], ids[2]]));
    expect(r.body.mensajes.every((m: any) => m.numeroDocumento === NUM_A)).toBe(true);
    const comun = await global(dueno, `numero=${NUM_COMUN}`);
    expect(new Set(comun.body.mensajes.map((m: any) => m.id))).toEqual(new Set([ids[5], ids[6]]));
    expect(comun.text).not.toContain(F.tenantId);
    expect(comun.text).not.toContain("Otro estudio");
  });

  it("coincidencia exacta: ni prefijo, ni subcadena, ni comodines", async () => {
    for (const q of ["0001-202", "001-2026", "2026-1", "20260011234-", "000%2D2026"]) {
      const r = await global(dueno, `numero=${q}`);
      // Los de menos de 6 caracteres o con %, etc., pueden ser 400; ninguno devuelve filas.
      expect(r.status === 400 || (r.status === 200 && r.body.mensajes.length === 0), `${q} -> ${r.text}`).toBe(true);
    }
    const control = await global(dueno, `numero=${NUM_A}`);
    expect(control.body.mensajes).toHaveLength(3);
  });

  it("alcance: el Contador asignado a c0 y c1 ve solo las de sus clientes con ese número", async () => {
    const r = await global(contador, `numero=${NUM_A}`);
    expect(r.status, r.text).toBe(200);
    expect(new Set(r.body.mensajes.map((m: any) => m.id))).toEqual(new Set([ids[0], ids[1]]));
    const fuera = await global(contador, `numero=${NUM_COMUN}`); // c3 queda fuera de su alcance; c0 sí
    expect(new Set(fuera.body.mensajes.map((m: any) => m.id))).toEqual(new Set([ids[6]]));
  });

  it("un número que nadie tiene: 200 con la lista vacía y siguiente null", async () => {
    const r = await global(dueno, "numero=999999-9999");
    expect(r.status, r.text).toBe(200);
    expect(r.body).toEqual({ mensajes: [], siguiente: null });
  });

  it("cada fila lleva numeroDocumento (null si no tiene) con o sin filtro", async () => {
    const r = await global(dueno, "limite=100&archivados=1");
    expect(r.status, r.text).toBe(200);
    const porId = new Map<string, any>(r.body.mensajes.map((m: any) => [m.id, m]));
    expect(porId.get(ids[4]!)).toHaveProperty("numeroDocumento", null);
    expect(porId.get(ids[3]!)).toHaveProperty("numeroDocumento", NUM_B);
  });

  it("paginar con numero: el cursor conserva el filtro y no se pierde ni repite nada", async () => {
    const vistos: string[] = [];
    let cursor: string | null = null;
    for (let n = 0; n < 5; n++) {
      const q: string = `numero=${NUM_A}&limite=2${cursor === null ? "" : `&cursor=${encodeURIComponent(cursor)}`}`;
      const r: any = await global(dueno, q);
      expect(r.status, r.text).toBe(200);
      vistos.push(...r.body.mensajes.map((m: any) => m.id));
      cursor = r.body.siguiente;
      if (cursor === null) break;
    }
    expect([...vistos].sort()).toEqual([ids[0], ids[1], ids[2]].sort());
  });
});

describe("046 · CA-11 · validación y ruta del cliente", () => {
  it.each(["numero=abc-1234", "numero=12345", `numero=${"1".repeat(31)}`, "numero=", `numero=${NUM_A}&numero=${NUM_B}`, "numero=0001%202026"])(
    "global: %s es 400 solicitud_invalida",
    async (query) => {
      const r = await global(dueno, query);
      expect(r.status, r.text).toBe(400);
      expect(r.body).toEqual({ codigo: "solicitud_invalida" });
    },
  );

  it("la ruta del cliente filtra por numero y respeta el alcance (cliente no asignado: 404)", async () => {
    const r = await delCliente(dueno, clientes[0]!.id, `numero=${NUM_A}`);
    expect(r.status, r.text).toBe(200);
    expect(r.body.mensajes.map((m: any) => m.id)).toEqual([ids[0]]);
    expect(r.body.mensajes[0].numeroDocumento).toBe(NUM_A);
    const ajeno = await delCliente(contador, clientes[2]!.id, `numero=${NUM_A}`);
    expect(ajeno.status, ajeno.text).toBe(404);
    const invalido = await delCliente(dueno, clientes[0]!.id, "numero=abc");
    expect(invalido.status, invalido.text).toBe(400);
  });

  it("el otro estudio no ve los mensajes de E con su mismo número", async () => {
    const r = await global(F.titular, `numero=${NUM_COMUN}`);
    expect(r.status, r.text).toBe(200);
    expect(r.body.mensajes.map((m: any) => m.id)).toEqual([idsF[0]]);
  });
});
