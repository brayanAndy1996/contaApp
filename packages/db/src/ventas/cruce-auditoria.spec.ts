// Spec 035 (T9, reapertura): `auditarSolicitudCruce` con una `tx` falsa. Una sola llamada a `venta_cruce_auditar_solicitud` con el
// cliente y el periodo; de un error de `pg` solo sale el SQLSTATE. El contrato de la función en BD real está en
// tests/aislamiento/venta-cruce-auditoria.spec.ts.
import { describe, expect, it } from "vitest";
import { errorPg, txFalso } from "../trabajos/soporte-prueba";
import { auditarSolicitudCruce } from "./cruce";
import { VentasRepoError } from "./errores";

const CLIENTE = "00000000-0000-4000-8000-0000000000c1";

describe("auditarSolicitudCruce", () => {
  it("llama una vez a venta_cruce_auditar_solicitud con el cliente y el periodo, y no devuelve nada", async () => {
    const { tx, llamadas } = txFalso({ rows: [{ venta_cruce_auditar_solicitud: "" }] });
    const r = await auditarSolicitudCruce(tx, { clienteId: CLIENTE, periodo: "202610" });
    expect(r).toBeUndefined();
    expect(llamadas).toHaveLength(1);
    expect(llamadas[0]!.texto).toBe("select public.venta_cruce_auditar_solicitud($1::uuid, $2::bpchar)");
    expect(llamadas[0]!.valores).toEqual([CLIENTE, "202610"]);
  });

  it("un rechazo de la función sale como VentasRepoError con solo el SQLSTATE", async () => {
    const { tx } = txFalso(errorPg("P0002"));
    const e = await auditarSolicitudCruce(tx, { clienteId: CLIENTE, periodo: "202610" }).then(
      () => null,
      (x: unknown) => x,
    );
    expect(e).toBeInstanceOf(VentasRepoError);
    expect((e as VentasRepoError).codigo).toBe("P0002");
    expect(JSON.stringify(e)).not.toContain("CANARIO");
    expect(String((e as Error).message)).not.toContain("CANARIO");
  });
});
