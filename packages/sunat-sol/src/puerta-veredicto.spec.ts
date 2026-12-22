// Spec 052 · Veredicto de `puerta` (test/puerta.ts): CA-1, CA-2, CA-3 (requisito), CA-5 (contadores) y P-2 (llegadas).
import { describe, expect, it } from "vitest";
import { capturaPuerta, diasVigencia, formaTexto, intentadosNoLeidos, veredictoPuerta, type CapturaPuerta, type ContadoresVisor } from "../test/puerta.js";

const k = (noti: number | null, men: number | null): ContadoresVisor => ({ 2: noti, 1: men });
// Listado completo de la prueba: los no leídos más los leídos que el visor intentó abrir.
const LISTADOS = ["n1", "n26", "n51", "m1", "m4", "m7", "m9", "m12", "n40", "m0"];
const cap = (noLeidos: string[], contadores: ContadoresVisor | null = k(1, 5)): CapturaPuerta => ({
  noLeidos: new Set(noLeidos),
  listados: new Set(LISTADOS),
  contadores,
});

// Como el 2026-12-19: el más reciente del buzón está leído; el visor intentó abrir el primero de 4 listados, uno no leído.
const INTENTADOS = new Set(["n1", "n26", "n51", "m1"]);
const NO_LEIDOS = ["m1", "m4", "m7", "m9", "m12", "n40"];

describe("puerta 052: requisito", () => {
  it("CA-1: basta un intentado no leído aunque el más reciente esté leído", () => {
    expect([...intentadosNoLeidos(INTENTADOS, cap(NO_LEIDOS))]).toEqual(["m1"]);
  });

  it("CA-3: ningún intentado no leído → vacío (la prueba no hace la captura 2)", () => {
    expect(intentadosNoLeidos(new Set(["n1", "n26"]), cap(NO_LEIDOS)).size).toBe(0);
  });
});

describe("puerta 052: veredicto", () => {
  it("CA-1: nada cambió → FAVORABLE", () => {
    const v = veredictoPuerta(INTENTADOS, cap(NO_LEIDOS), cap(NO_LEIDOS));
    expect(v).toMatchObject({ resultado: "FAVORABLE", intentadosNoLeidos: 1, siguenNoLeidos: 1, perdidos: 0, nuevos: 0, contadoresComparados: 2 });
  });

  it("CA-2: la guarda falló (el intentado quedó leído) → NO FAVORABLE, aunque el contador no se viera", () => {
    const sin = NO_LEIDOS.filter((x) => x !== "m1");
    const v = veredictoPuerta(INTENTADOS, cap(NO_LEIDOS, k(null, null)), cap(sin, k(null, null)));
    expect(v).toMatchObject({ resultado: "NO FAVORABLE", siguenNoLeidos: 0, perdidos: 1 });
  });

  it("CA-2: se perdió otro no leído (no intentado) → NO FAVORABLE", () => {
    const v = veredictoPuerta(INTENTADOS, cap(NO_LEIDOS), cap(NO_LEIDOS.filter((x) => x !== "n40"), k(0, 5)));
    expect(v.resultado).toBe("NO FAVORABLE");
    expect(v.perdidos).toBe(1);
  });

  it("CA-2: sin intentados no leídos nunca es FAVORABLE", () => {
    expect(veredictoPuerta(new Set(["n1"]), cap(NO_LEIDOS), cap(NO_LEIDOS)).resultado).toBe("NO FAVORABLE");
  });

  it("CA-5: contador visible en una sola bandeja → FAVORABLE (como Notificaciones no_visto)", () => {
    const v = veredictoPuerta(INTENTADOS, cap(NO_LEIDOS, k(null, 5)), cap(NO_LEIDOS, k(null, 5)));
    expect(v).toMatchObject({ resultado: "FAVORABLE", contadoresComparados: 1 });
  });

  it("CA-5: contador visible solo en una captura cuenta como no visto; en ninguna bandeja → INCONCLUSA", () => {
    expect(veredictoPuerta(INTENTADOS, cap(NO_LEIDOS, k(1, null)), cap(NO_LEIDOS, k(null, 5))).resultado).toBe("INCONCLUSA");
    expect(veredictoPuerta(INTENTADOS, cap(NO_LEIDOS, null), cap(NO_LEIDOS, null)).resultado).toBe("INCONCLUSA");
  });

  it("un contador que baja → NO FAVORABLE aunque el JSON no lo muestre", () => {
    expect(veredictoPuerta(INTENTADOS, cap(NO_LEIDOS, k(1, 5)), cap(NO_LEIDOS, k(1, 4))).resultado).toBe("NO FAVORABLE");
  });

  it("P-2: llegó un mensaje nuevo y no se perdió ninguno → FAVORABLE (el contador sube a lo sumo los nuevos)", () => {
    const v = veredictoPuerta(INTENTADOS, cap(NO_LEIDOS, k(1, 5)), cap([...NO_LEIDOS, "m0"], k(1, 6)));
    expect(v).toMatchObject({ resultado: "FAVORABLE", nuevos: 1 });
  });

  it("P-2: llegó uno y, con los dos contadores vistos, no subió ninguno → NO FAVORABLE (una llegada no tapa una baja)", () => {
    expect(veredictoPuerta(INTENTADOS, cap(NO_LEIDOS, k(1, 5)), cap([...NO_LEIDOS, "m0"], k(1, 5))).resultado).toBe("NO FAVORABLE");
  });

  it("P-2: llegó uno y solo se ve un contador → INCONCLUSA (no se puede verificar)", () => {
    expect(veredictoPuerta(INTENTADOS, cap(NO_LEIDOS, k(null, 5)), cap([...NO_LEIDOS, "m0"], k(null, 6))).resultado).toBe("INCONCLUSA");
  });

  it("un intentado ausente del listado → INCONCLUSA; indicador de leído raro → INCONCLUSA", () => {
    expect(veredictoPuerta(new Set([...INTENTADOS, "x77"]), cap(NO_LEIDOS), cap(NO_LEIDOS)).resultado).toBe("INCONCLUSA");
    expect(veredictoPuerta(INTENTADOS, { ...cap(NO_LEIDOS), estadosRaros: 1 }, cap(NO_LEIDOS)).resultado).toBe("INCONCLUSA");
  });

  it("intentado con ceros a la izquierda casa con el idSunat canónico", () => {
    expect([...intentadosNoLeidos(new Set(["0001"]), { noLeidos: new Set(["1"]), contadores: null })]).toEqual(["1"]);
  });

  it("capturaPuerta: un código con una fila leída cuenta como leído", () => {
    const c = capturaPuerta([{ idSunat: "m1", leidoEnSunat: false }, { idSunat: "m1", leidoEnSunat: true }, { idSunat: "m2", leidoEnSunat: false }], null);
    expect([...c.noLeidos]).toEqual(["m2"]);
    expect([...(c.listados ?? [])]).toEqual(["m1", "m2"]);
  });

  it("P-2: el contador sube más que los nuevos → NO FAVORABLE", () => {
    expect(veredictoPuerta(INTENTADOS, cap(NO_LEIDOS, k(1, 5)), cap(NO_LEIDOS, k(1, 6))).resultado).toBe("NO FAVORABLE");
  });

  it("P-2: un nuevo no compensa un perdido", () => {
    const v = veredictoPuerta(INTENTADOS, cap(NO_LEIDOS), cap([...NO_LEIDOS.filter((x) => x !== "m1"), "m0"]));
    expect(v.resultado).toBe("NO FAVORABLE");
  });
});

describe("diagnóstico 052", () => {
  it("CA-4/CA-6: formaTexto nunca devuelve el texto (dígitos y letras enmascarados)", () => {
    expect(formaTexto("(1)")).toBe("(9)");
    expect(formaTexto(" (12) ")).toBe("(99)");
    expect(formaTexto("Nuevo 7000123")).toBe("aaaaa_9999999");
    const f = formaTexto("CANARIO-ASUNTO resolución de intendencia");
    expect(f).not.toMatch(/canario|asunto/i);
    expect(f.replace(/…\(len=\d+\)$/, "")).toMatch(/^[a9_()[\]{}:.,\-/#?]+$/);
    expect(formaTexto("")).toBe("vacio");
    expect(formaTexto(null)).toBe("ninguno");
  });

  it("diasVigencia: días hasta la vigencia (Lima); otra forma → null", () => {
    const ahora = new Date("2026-12-19T12:00:00-05:00");
    expect(diasVigencia("2026-12-29 12:00:00.0", ahora)).toBe(10);
    expect(diasVigencia("2026-12-18 12:00:00.0", ahora)).toBe(-1);
    expect(diasVigencia("29/12/2026", ahora)).toBeNull();
    expect(diasVigencia(5, ahora)).toBeNull();
  });
});
