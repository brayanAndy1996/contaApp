/* eslint-disable @typescript-eslint/no-explicit-any -- cuerpos JSON dinámicos en pruebas */
// Spec 059a · T5, ronda adversarial (adversario). R-4 y P-4: la tarjeta de SOL dice «Emitidas y excluidas por ti: N». N cuenta ventas
// excluidas, no filas de SOL: la foto del cruce no tiene única por clave (0089) y puede traer un comprobante dos veces.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirBancoCruce, emitido, fila, rutaCruce, type Actor, type BancoCruce, type Estudio, type FilaV } from "../../../test/soporte-cruce.js";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

let k: BancoCruce;
let E: Estudio;
let contador: Actor;

beforeAll(async () => {
  k = await abrirBancoCruce();
  E = await k.v.estudio();
  contador = await k.v.b.c.p.b.miembro(E.tenantId, "contador");
});
afterAll(async () => {
  await k?.cerrar();
});

async function caso(filas: FilaV[], excluir: number[], emitidos: Record<string, unknown>[]) {
  const c = await k.v.cliente(E, { responsable: contador.id });
  const ids = await k.v.sembrarVentas(E.tenantId, c.id, filas, { usuarioId: E.titular.id });
  for (const i of excluir) await k.excluir(E.tenantId, c.id, ids[i]!, contador.id);
  await k.sembrarCruce(E.tenantId, c.id, emitidos);
  const leer = async () => {
    const r = await k.v.llamar(contador, "GET", rutaCruce(c.id));
    expect(r.status, r.text).toBe(200);
    const nombres = (l: any[]) => l.map((x) => `${x.tipo} ${x.serie}-${x.numero}`);
    return { excluidas: nombres(r.body.excluidas), faltantes: nombres(r.body.faltantes), anulados: nombres(r.body.anulados) };
  };
  return { c, ids, leer };
}

describe("ADV-059-8 · SOL: claves y anuladas", () => {
  it("ceros y minúsculas a los dos lados, otro tipo con el mismo número, y anulada y excluida: cada una en su lista", async () => {
    const { ids, leer } = await caso(
      [fila("b001", "00291"), fila("B001", 292), fila("B001", 293), fila("B001", 294)],
      [0, 1, 2],
      [
        emitido({ serie: "B001", numero: "291" }),
        emitido({ serie: "b001", numero: "000292" }),
        emitido({ numero: "293", estado: "anulado" }),
        emitido({ numero: "294" }),
        emitido({ tipo: "01", numero: "291" }), // factura con la misma serie y número: sí falta
      ],
    );
    expect(await leer()).toEqual({ excluidas: ["03 B001-291", "03 b001-000292"], faltantes: ["01 B001-291"], anulados: ["03 B001-293"] });
    const r = await k.v.b.sql("update venta_exclusion set restaurada_por = $2, restaurada_en = now() where venta_id = $1 returning id", [ids[0], contador.id]);
    expect(r).toHaveLength(1);
    expect((await leer()).excluidas).toEqual(["03 b001-000292"]);
  });

  it("H-059-1: la misma clave dos veces en SOL (portal y sistema propio, con ceros) es UNA venta excluida, no dos", async () => {
    const { leer } = await caso(
      [fila("B001", 290), fila("B001", 291)],
      [1],
      [
        emitido({ numero: "290" }),
        emitido({ numero: "291", fuente: "portal" }),
        emitido({ serie: "b001", numero: "00291", fuente: "sistema_propio" }),
      ],
    );
    const r = await leer();
    expect(r.faltantes).toEqual([]);
    expect(r.excluidas, "«Emitidas y excluidas por ti» contaría 2 con una sola venta excluida").toHaveLength(1);
  });
});
