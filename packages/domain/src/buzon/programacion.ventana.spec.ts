// Spec 046, T3 (CA-10, plan 046 «Ventana»): la ventana de captura deja de ser fija (02:00 + 180 min) y pasa a ser un parámetro
// `{ inicioMin, duracionMin }` en hora de Lima (UTC−5). Rojo: sin implementación (T6).
//
// CONTRATO que fijan estas pruebas (lo implementa T6 en `programacion.ts`; todo puro, sin estado de módulo ni reloj):
//   VentanaBuzon = { inicioMin: entero 0..1439; duracionMin: entero 60..720 }   (los mismos rangos que los CHECK de 0100)
//   desfaseCliente(clienteId, duracionMin)      FNV-1a de 32 bits sobre el uuid en minúsculas, módulo `duracionMin`: 0..duracionMin−1.
//                                               `duracionMin` entero ≥ 1, si no RangeError (/duracionMin/).
//   primeraFranja(ahora, clienteId, ventana)    ancla del día de Lima de `ahora`: 00:00 de ese día + inicioMin + desfaseCliente.
//                                               No depende de la hora de `ahora` dentro del día. `ventana` inválida → RangeError (/ventana/).
//   ultimaFranja({ ahora, frecuenciaMin, desfaseMin, ventana })       ancla = inicioMin + desfaseMin; `desfaseMin` entero en
//                                               0..duracionMin−1 (si no RangeError /desfaseMin/); `ventana` inválida → RangeError.
//   capturaVencida({ ..., ventana }) y seleccionarVencidos(candidatos, { ..., ventana })   igual que antes, con esa ancla.
// La ventana es obligatoria en todas: no hay valor por omisión escondido en el módulo.
import { describe, expect, it } from "vitest";
import {
  capturaVencida,
  desfaseCliente,
  primeraFranja,
  seleccionarVencidos,
  ultimaFranja,
} from "./index";

/** Hora de Lima → instante UTC (Lima = UTC−5). */
const lima = (iso: string): Date => new Date(`${iso}-05:00`);
const MIN = 60_000;

/** FNV-1a de 32 bits sobre los bytes del id (uuid ASCII, en minúsculas): referencia independiente del código bajo prueba. */
function referencia(id: string, modulo: number): number {
  let h = 0x811c9dc5;
  const minusculas = id.toLowerCase();
  for (let i = 0; i < minusculas.length; i++) {
    h = Math.imul(h ^ minusculas.charCodeAt(i), 0x01000193) >>> 0;
  }
  return h % modulo;
}

const uuid = (i: number): string =>
  `0192f3a0-7c00-7000-8000-${i.toString(16).padStart(12, "0")}`;
/** Primer uuid de la serie cuyo desfase de referencia (módulo `modulo`) es `objetivo`. */
function idConDesfase(modulo: number, objetivo: number): string {
  for (let i = 1; i < 500_000; i++) {
    if (referencia(uuid(i), modulo) === objetivo) return uuid(i);
  }
  throw new Error(`sin uuid con desfase ${objetivo} módulo ${modulo}`);
}

const V06 = { inicioMin: 0, duracionMin: 360 } as const; // 00:00–06:00
const V023 = { inicioMin: 120, duracionMin: 180 } as const; // 02:00–05:00 (la de 023)
const MIL = Array.from({ length: 1000 }, (_, i) => uuid(i + 1));
const DIA = "2026-11-17";
const AHORA = lima(`${DIA}T12:00:00`);

describe("desfaseCliente con duración de ventana (046)", () => {
  it("es FNV-1a módulo duracionMin: coincide con la referencia para 180, 360 y 720", () => {
    for (const dur of [180, 360, 720]) {
      for (const id of MIL.slice(0, 200)) {
        expect(desfaseCliente(id, dur), `${id} módulo ${dur}`).toBe(
          referencia(id, dur),
        );
      }
    }
  });

  it("siempre está en 0..duracionMin−1 y con 360 usa más de los 180 valores de antes", () => {
    const vistos = new Set<number>();
    for (const id of MIL) {
      const d = desfaseCliente(id, 360);
      expect(Number.isInteger(d)).toBe(true);
      expect(d).toBeGreaterThanOrEqual(0);
      expect(d).toBeLessThan(360);
      vistos.add(d);
    }
    expect(Math.max(...vistos)).toBeGreaterThan(180);
    expect(vistos.size).toBeGreaterThan(300);
  });

  it("cambia con la duración: el mismo cliente puede caer en minutos distintos según la ventana", () => {
    const ids = MIL.filter((id) => referencia(id, 360) !== referencia(id, 180));
    expect(ids.length).toBeGreaterThan(0);
    const id = ids[0]!;
    expect(desfaseCliente(id, 360)).not.toBe(desfaseCliente(id, 180));
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "duracionMin %s → RangeError",
    (dur) => {
      expect(() => desfaseCliente(MIL[0]!, dur)).toThrow(RangeError);
      expect(() => desfaseCliente(MIL[0]!, dur)).toThrow(/duracionMin/);
    },
  );
});

describe("primeraFranja (CA-10)", () => {
  it("1 000 clientes con 00:00 y 360 min: todas las primeras franjas caen en [00:00, 06:00) de Lima del día", () => {
    const desde = lima(`${DIA}T00:00:00`).getTime();
    const hasta = lima(`${DIA}T06:00:00`).getTime();
    for (const id of MIL) {
      const f = primeraFranja(AHORA, id, V06).getTime();
      expect(f, id).toBeGreaterThanOrEqual(desde);
      expect(f, id).toBeLessThan(hasta);
      expect((f - desde) % MIN, "minuto entero").toBe(0);
    }
  });

  it("están repartidas en toda la ventana: cada hora de la ventana recibe clientes y se usan más de 300 minutos distintos", () => {
    const desde = lima(`${DIA}T00:00:00`).getTime();
    const porHora = [0, 0, 0, 0, 0, 0];
    const minutos = new Set<number>();
    for (const id of MIL) {
      const m = (primeraFranja(AHORA, id, V06).getTime() - desde) / MIN;
      porHora[Math.floor(m / 60)]!++;
      minutos.add(m);
    }
    // Esperado ≈ 167 por hora; 100 deja un margen de más de cinco desviaciones.
    for (const n of porHora) expect(n).toBeGreaterThan(100);
    expect(minutos.size).toBeGreaterThan(300);
  });

  it("es la ancla del cliente: 00:00 + inicioMin + FNV mod duracionMin", () => {
    for (const id of MIL.slice(0, 100)) {
      const esperado = lima(`${DIA}T00:00:00`).getTime() + referencia(id, 360) * MIN;
      expect(primeraFranja(AHORA, id, V06).getTime(), id).toBe(esperado);
    }
  });

  it("bordes: desfase 0 → 00:00 exactos; desfase 359 → 05:59 (nunca 06:00)", () => {
    const cero = idConDesfase(360, 0);
    const ultimo = idConDesfase(360, 359);
    expect(primeraFranja(AHORA, cero, V06).toISOString()).toBe(
      lima(`${DIA}T00:00:00`).toISOString(),
    );
    expect(primeraFranja(AHORA, ultimo, V06).toISOString()).toBe(
      lima(`${DIA}T05:59:00`).toISOString(),
    );
  });

  it("con inicio 05:00 y 120 min, todo cae en [05:00, 07:00)", () => {
    const v = { inicioMin: 300, duracionMin: 120 };
    const desde = lima(`${DIA}T05:00:00`).getTime();
    const hasta = lima(`${DIA}T07:00:00`).getTime();
    for (const id of MIL.slice(0, 300)) {
      const f = primeraFranja(AHORA, id, v).getTime();
      expect(f).toBeGreaterThanOrEqual(desde);
      expect(f).toBeLessThan(hasta);
    }
  });

  it("con la ventana de 023 (02:00, 180) reproduce las anclas de antes: 02:00 + desfase", () => {
    for (const id of MIL.slice(0, 100)) {
      const esperado = lima(`${DIA}T02:00:00`).getTime() + referencia(id, 180) * MIN;
      expect(primeraFranja(AHORA, id, V023).getTime(), id).toBe(esperado);
    }
  });

  it("usa el día de Lima de `ahora`, no el de UTC ni la hora dentro del día", () => {
    const id = idConDesfase(360, 40);
    const esperado = lima(`${DIA}T00:40:00`).toISOString();
    for (const ahora of [
      lima(`${DIA}T00:00:00`), // primer instante del día de Lima
      lima(`${DIA}T00:00:01`),
      lima(`${DIA}T06:00:00`),
      lima(`${DIA}T14:30:00`),
      lima(`${DIA}T23:59:59`), // ya es el día siguiente en UTC
    ]) {
      expect(primeraFranja(ahora, id, V06).toISOString(), ahora.toISOString()).toBe(
        esperado,
      );
    }
    // Un instante antes de la medianoche de Lima sigue siendo el día anterior.
    expect(
      primeraFranja(new Date(lima(`${DIA}T00:00:00`).getTime() - 1), id, V06).toISOString(),
    ).toBe(lima("2026-11-16T00:40:00").toISOString());
  });

  it("cambio de mes y de año en hora de Lima", () => {
    const id = idConDesfase(360, 10);
    expect(
      primeraFranja(lima("2026-12-31T23:30:00"), id, V06).toISOString(),
    ).toBe(lima("2026-12-31T00:10:00").toISOString());
    expect(
      primeraFranja(lima("2027-01-01T00:05:00"), id, V06).toISOString(),
    ).toBe(lima("2027-01-01T00:10:00").toISOString());
  });

  it("cambiar la ventana cambia el resultado con los mismos datos y sin memoria entre llamadas (cambio en caliente)", () => {
    const id = idConDesfase(360, 100);
    const a = primeraFranja(AHORA, id, V06).toISOString();
    const b = primeraFranja(AHORA, id, V023).toISOString();
    const c = primeraFranja(AHORA, id, { inicioMin: 300, duracionMin: 360 }).toISOString();
    expect(new Set([a, b, c]).size).toBe(3);
    expect(primeraFranja(AHORA, id, V06).toISOString()).toBe(a);
    expect(primeraFranja(AHORA, id, V023).toISOString()).toBe(b);
  });

  it("no modifica el objeto de ventana ni la fecha de entrada", () => {
    const v = { inicioMin: 0, duracionMin: 360 };
    const ahora = new Date(AHORA.getTime());
    primeraFranja(ahora, MIL[0]!, v);
    expect(v).toEqual({ inicioMin: 0, duracionMin: 360 });
    expect(ahora.getTime()).toBe(AHORA.getTime());
  });

  it.each([
    ["inicio negativo", { inicioMin: -1, duracionMin: 360 }],
    ["inicio 1440", { inicioMin: 1440, duracionMin: 360 }],
    ["inicio fraccionario", { inicioMin: 0.5, duracionMin: 360 }],
    ["inicio NaN", { inicioMin: Number.NaN, duracionMin: 360 }],
    ["duración 59", { inicioMin: 0, duracionMin: 59 }],
    ["duración 721", { inicioMin: 0, duracionMin: 721 }],
    ["duración 0", { inicioMin: 0, duracionMin: 0 }],
    ["duración fraccionaria", { inicioMin: 0, duracionMin: 90.5 }],
    ["duración infinita", { inicioMin: 0, duracionMin: Number.POSITIVE_INFINITY }],
  ])("ventana inválida (%s) → RangeError", (_n, v) => {
    expect(() => primeraFranja(AHORA, MIL[0]!, v)).toThrow(RangeError);
    expect(() => primeraFranja(AHORA, MIL[0]!, v)).toThrow(/ventana/);
  });

  it("los extremos válidos se aceptan: (0, 60), (1439, 720), (0, 720)", () => {
    for (const v of [
      { inicioMin: 0, duracionMin: 60 },
      { inicioMin: 1439, duracionMin: 720 },
      { inicioMin: 0, duracionMin: 720 },
    ]) {
      expect(() => primeraFranja(AHORA, MIL[0]!, v)).not.toThrow();
    }
  });

  it("fecha `ahora` ilegible → RangeError", () => {
    expect(() => primeraFranja(new Date("x"), MIL[0]!, V06)).toThrow(RangeError);
  });
});

describe("ultimaFranja con ventana (046)", () => {
  const f = (
    ahora: string,
    frecuenciaMin: number,
    desfaseMin: number,
    ventana: { inicioMin: number; duracionMin: number } = V06,
  ) =>
    ultimaFranja({ ahora: lima(ahora), frecuenciaMin, desfaseMin, ventana }).toISOString();

  it("plan 720, ventana 00:00 y desfase 40: franjas 00:40 y 12:40 de Lima", () => {
    expect(f(`${DIA}T12:41:00`, 720, 40)).toBe(lima(`${DIA}T12:40:00`).toISOString());
    expect(f(`${DIA}T12:40:00`, 720, 40)).toBe(lima(`${DIA}T12:40:00`).toISOString());
    expect(f(`${DIA}T12:39:59`, 720, 40)).toBe(lima(`${DIA}T00:40:00`).toISOString());
    expect(f(`${DIA}T00:40:00`, 720, 40)).toBe(lima(`${DIA}T00:40:00`).toISOString());
    expect(f(`${DIA}T23:59:59`, 720, 40)).toBe(lima(`${DIA}T12:40:00`).toISOString());
  });

  it("antes de la ancla del día, la última franja es la del día anterior", () => {
    expect(f(`${DIA}T00:39:00`, 720, 40)).toBe(lima("2026-11-16T12:40:00").toISOString());
    expect(f(`${DIA}T00:00:00`, 1440, 0)).toBe(lima(`${DIA}T00:00:00`).toISOString());
  });

  it("plan 1440: una sola franja al día, en la ancla (00:00 + desfase); con 359 es 05:59", () => {
    expect(f(`${DIA}T15:00:00`, 1440, 0)).toBe(lima(`${DIA}T00:00:00`).toISOString());
    expect(f(`${DIA}T15:00:00`, 1440, 359)).toBe(lima(`${DIA}T05:59:00`).toISOString());
    expect(f(`${DIA}T05:58:00`, 1440, 359)).toBe(lima("2026-11-16T05:59:00").toISOString());
  });

  it("con inicio 05:00 y desfase 30 la ancla es 05:30; con la ventana de 023 sigue siendo 02:00 + desfase", () => {
    expect(f(`${DIA}T20:00:00`, 1440, 30, { inicioMin: 300, duracionMin: 120 })).toBe(
      lima(`${DIA}T05:30:00`).toISOString(),
    );
    expect(f(`${DIA}T15:00:00`, 1440, 40, V023)).toBe(lima(`${DIA}T02:40:00`).toISOString());
  });

  it("desfaseMin se valida contra la duración de la ventana: 359 vale con 360 y 360 no; 180 vale con 360 y no con 180", () => {
    expect(() => f(`${DIA}T12:00:00`, 720, 359)).not.toThrow();
    expect(() => f(`${DIA}T12:00:00`, 720, 180)).not.toThrow();
    expect(() => f(`${DIA}T12:00:00`, 720, 360)).toThrow(/desfaseMin/);
    expect(() => f(`${DIA}T12:00:00`, 720, 180, V023)).toThrow(/desfaseMin/);
    expect(() => f(`${DIA}T12:00:00`, 720, -1)).toThrow(/desfaseMin/);
  });

  it("ventana inválida → RangeError", () => {
    expect(() => f(`${DIA}T12:00:00`, 720, 0, { inicioMin: 1440, duracionMin: 360 })).toThrow(RangeError);
    expect(() => f(`${DIA}T12:00:00`, 720, 0, { inicioMin: 0, duracionMin: 30 })).toThrow(RangeError);
  });

  it("plan 1440 después de la ventana: la última franja es la primera del día (coherente con primeraFranja) para los 1 000 clientes", () => {
    const tarde = lima(`${DIA}T23:00:00`);
    for (const id of MIL) {
      const d = desfaseCliente(id, V06.duracionMin);
      expect(
        ultimaFranja({ ahora: tarde, frecuenciaMin: 1440, desfaseMin: d, ventana: V06 }).toISOString(),
        id,
      ).toBe(primeraFranja(tarde, id, V06).toISOString());
    }
  });
});

describe("capturaVencida y seleccionarVencidos con ventana (046)", () => {
  const D40 = idConDesfase(360, 40);
  const D300 = idConDesfase(360, 300);

  it("plan 1440 con 00:00: vence desde su ancla del día (00:40) y no antes", () => {
    const p = { frecuenciaMin: 1440, clienteId: D40, ventana: V06 } as const;
    const ayer = lima("2026-11-16T00:41:00");
    expect(capturaVencida({ ...p, ahora: lima(`${DIA}T00:39:59`), ultimaProgramadaEn: ayer })).toBe(false);
    expect(capturaVencida({ ...p, ahora: lima(`${DIA}T00:40:00`), ultimaProgramadaEn: ayer })).toBe(true);
  });

  it("con la captura del día hecha no vuelve a vencer en todo el día", () => {
    const p = { frecuenciaMin: 1440, clienteId: D300, ventana: V06 } as const;
    const hecha = lima(`${DIA}T05:01:00`);
    for (let m = 0; m < 24 * 60; m += 20) {
      const ahora = new Date(hecha.getTime() + m * MIN);
      if (ahora >= lima("2026-11-18T05:00:00")) break;
      expect(capturaVencida({ ...p, ahora, ultimaProgramadaEn: hecha }), ahora.toISOString()).toBe(false);
    }
    expect(
      capturaVencida({ ...p, ahora: lima("2026-11-18T05:00:00"), ultimaProgramadaEn: hecha }),
    ).toBe(true);
  });

  it("cambiar la ventana cambia quién vence con los mismos datos (cambio en caliente)", () => {
    const ayer = lima("2026-11-16T12:00:00");
    const base = { frecuenciaMin: 1440, clienteId: D300, ahora: lima(`${DIA}T04:00:00`), ultimaProgramadaEn: ayer };
    // Con 00:00–06:00 su ancla es 05:00: aún no vence a las 04:00. Con 02:00–05:00 (desfase mod 180) ya venció o no según su nuevo desfase.
    expect(capturaVencida({ ...base, ventana: V06 })).toBe(false);
    expect(capturaVencida({ ...base, ventana: { inicioMin: 0, duracionMin: 60 } })).toBe(true);
  });

  it("seleccionarVencidos: a las 03:00 con ventana 00:00–06:00 vencen exactamente los de desfase ≤ 180, de 1 000 clientes", () => {
    const ayer = lima("2026-11-16T12:00:00");
    const candidatos = MIL.map((clienteId) => ({ clienteId, ultimaProgramadaEn: ayer }));
    const r = seleccionarVencidos(candidatos, {
      ahora: lima(`${DIA}T03:00:00`),
      frecuenciaMin: 1440,
      cupo: 5000,
      ventana: V06,
    });
    const esperados = MIL.filter((id) => referencia(id, 360) <= 180);
    expect(esperados.length).toBeGreaterThan(300);
    expect(esperados.length).toBeLessThan(700);
    expect([...r].sort()).toEqual([...esperados].sort());
  });

  it("seleccionarVencidos con otra ventana da otro conjunto (sin reiniciar nada)", () => {
    const ayer = lima("2026-11-16T12:00:00");
    const candidatos = MIL.slice(0, 300).map((clienteId) => ({ clienteId, ultimaProgramadaEn: ayer }));
    const llamar = (ventana: { inicioMin: number; duracionMin: number }) =>
      seleccionarVencidos(candidatos, { ahora: lima(`${DIA}T03:00:00`), frecuenciaMin: 1440, cupo: 5000, ventana });
    const a = llamar(V06);
    const b = llamar(V023);
    expect([...a].sort()).not.toEqual([...b].sort());
    expect([...llamar(V06)].sort()).toEqual([...a].sort());
  });

  it("ventana inválida → RangeError en capturaVencida y en seleccionarVencidos", () => {
    const mala = { inicioMin: -5, duracionMin: 360 };
    expect(() =>
      capturaVencida({ ahora: AHORA, frecuenciaMin: 720, clienteId: D40, ultimaProgramadaEn: null, ventana: mala }),
    ).toThrow(RangeError);
    expect(() =>
      seleccionarVencidos([{ clienteId: D40, ultimaProgramadaEn: null }], {
        ahora: AHORA,
        frecuenciaMin: 720,
        cupo: 1,
        ventana: mala,
      }),
    ).toThrow(RangeError);
  });
});
