// Spec 058 (D-3): `porIndice` apaga `enable_seqscan` solo mientras dura la lectura. Con una `tx` falsa que guarda el ajuste vigente en cada
// consulta; el efecto en los planes lo comprueba `tests/aislamiento/compras-indice-058r.spec.ts` contra PostgreSQL.
import { describe, expect, it } from "vitest";
import { ComprasRepoError, type TxConsulta } from "./errores";
import { porIndice } from "./por-indice";

/** Una transacción con su ajuste; tras un error queda abortada, como en PostgreSQL. */
function transaccion(inicial = "on") {
  const t = { ajuste: inicial, viajes: 0, abortada: false, leidas: [] as [string, string][] };
  const query = async (texto: string, valores: unknown[] = []) => {
    const cola = Promise.resolve(); // como `pg`: en el orden en que se piden
    t.viajes += 1;
    if (t.abortada) throw Object.assign(new Error("abortada"), { code: "25P02" });
    if (texto.includes("set_config")) {
      const antes = t.ajuste;
      t.ajuste = valores[0] as string;
      await cola;
      return { rows: [{ antes }] };
    }
    if (texto === "falla") {
      t.abortada = true;
      throw Object.assign(new Error("división entre cero"), { code: "22012" });
    }
    t.leidas.push([texto, t.ajuste]);
    await cola;
    return { rows: [] };
  };
  return { t, tx: { query } as unknown as TxConsulta };
}

describe("porIndice", () => {
  it("la lectura va con el ajuste apagado, lo que sigue con el de antes, y cuesta dos viajes", async () => {
    const { t, tx } = transaccion();
    expect(
      await porIndice(tx, async () => {
        await tx.query("a");
        await tx.query("b");
        return 7;
      }),
    ).toBe(7);
    expect(t.viajes).toBe(4);
    await tx.query("escritura");
    expect(t.leidas).toEqual([["a", "off"], ["b", "off"], ["escritura", "on"]]);
  });

  it("anidadas: la de dentro no lo repone a mitad de la de fuera ni añade viajes", async () => {
    const { t, tx } = transaccion();
    await porIndice(tx, async () => {
      await porIndice(tx, () => tx.query("dentro"));
      await tx.query("fuera");
    });
    expect(t.leidas).toEqual([["dentro", "off"], ["fuera", "off"]]);
    expect([t.ajuste, t.viajes]).toEqual(["on", 4]);
  });

  it("simultáneas en la misma transacción: ninguna lee con el ajuste repuesto por la otra", async () => {
    const { t, tx } = transaccion();
    await Promise.all([
      porIndice(tx, () => tx.query("corta")),
      porIndice(tx, async () => {
        for (let i = 0; i < 5; i += 1) await tx.query("larga");
      }),
    ]);
    expect(t.leidas.map(([, a]) => a)).toEqual(Array(6).fill("off"));
    expect(t.ajuste).toBe("on");
  });

  it("si ya estaba apagado, no lo enciende", async () => {
    const { t, tx } = transaccion("off");
    await porIndice(tx, () => tx.query("a"));
    expect([t.ajuste, t.viajes]).toEqual(["off", 2]);
  });

  it("si la lectura falla en la BD sale su error, no el de reponer; la transacción siguiente vuelve a apagarlo", async () => {
    const { t, tx } = transaccion();
    await expect(porIndice(tx, () => tx.query("falla"))).rejects.toMatchObject({ code: "22012" });
    Object.assign(t, { abortada: false, ajuste: "on" }); // ROLLBACK
    await porIndice(tx, () => tx.query("a"));
    expect(t.leidas).toEqual([["a", "off"]]);
  });

  it("si falla el código que lee, con la transacción sana, también lo repone", async () => {
    const { t, tx } = transaccion();
    await expect(porIndice(tx, () => Promise.reject(new Error("código")))).rejects.toThrow("código");
    expect(t.ajuste).toBe("on");
  });

  it("si no se puede fijar, sale como error de compras con el SQLSTATE y sin leer nada", async () => {
    const { t, tx } = transaccion();
    t.abortada = true;
    const e = await porIndice(tx, () => tx.query("a")).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ComprasRepoError);
    expect((e as ComprasRepoError).codigo).toBe("25P02");
    expect(t.leidas).toEqual([]);
  });
});
