// Spec 058b · B5 y B9: de dónde salen los soles vigentes. Deciden si corregir el TC pide elegir (R-7, P-11) y qué soles devuelve volver al TC de
// partida. Las versiones se arman como las escribe la app: deshacer y rehacer copian y dicen qué operación trataron.
import type { DetalleCompraLeido, MontosCompra, VersionHistorialCompra } from "@contapp/db";
import { corregirCompra, type EleccionSoles, type ResultadoCorreccion } from "@contapp/domain";
import { describe, expect, it } from "vitest";
import { procedenciaDeSoles } from "./referencia.js";
import { montosACadenas } from "./transformar.js";

type Marca = "PEN" | null;
type Fila = Pick<DetalleCompraLeido, "compra" | "versiones">;
const CERO = {
  biDg: "0.00", igvDg: "0.00", biDgng: "0.00", igvDgng: "0.00", biDng: "0.00", igvDng: "0.00",
  noGravado: "0.00", isc: "0.00", icbper: "0.00", otrosTributos: "0.00",
};
const en = (columna: keyof typeof CERO, monto: string, total = monto): MontosCompra => ({ ...CERO, [columna]: monto, total });

/** Una fila en dólares y las acciones de una persona sobre ella; cada una es una versión con su operación, como en el servidor. */
class Historia {
  readonly versiones: VersionHistorialCompra[] = [];
  private pila: number[] = [];
  private deshechas: number[] = [];

  constructor(
    readonly origen: "sire" | "agregada",
    montos: MontosCompra,
    tipoCambio: string | null,
    marca: Marca = null,
  ) {
    this.escribir(origen === "sire" ? "original" : "agregada", montos, tipoCambio, marca, null, null);
  }
  private escribir(accion: string, montos: MontosCompra, tipoCambio: string | null, monedaMontos: Marca, operacionId: string | null, trata: string | null) {
    const n = this.versiones.length + 1;
    this.versiones.push({ n, accion, montos, tipoCambio, monedaMontos, fecha: "2026-10-05", operacionId, operacionTratadaId: trata } as VersionHistorialCompra);
  }
  get vigente(): VersionHistorialCompra {
    return this.versiones.at(-1)!;
  }
  hacer(accion: string, montos: MontosCompra = this.vigente.montos, tipoCambio = this.vigente.tipoCambio, marca: Marca = "PEN"): this {
    this.pila.push(this.versiones.length);
    this.deshechas = [];
    this.escribir(accion, montos, tipoCambio, marca, `op-${this.versiones.length}`, null);
    return this;
  }
  deshacer(): boolean {
    const i = this.pila.pop();
    if (i === undefined) return false;
    this.deshechas.push(i);
    this.copiar("deshacer", i, i - 1);
    return true;
  }
  rehacer(): boolean {
    const i = this.deshechas.pop();
    if (i === undefined) return false;
    this.pila.push(i);
    this.copiar("rehacer", i, i);
    return true;
  }
  private copiar(accion: string, tratada: number, origen: number) {
    const o = this.versiones[origen]!;
    this.escribir(accion, o.montos, o.tipoCambio, o.monedaMontos, `op-${this.versiones.length}`, this.versiones[tratada]!.operacionId);
  }
  fila(): Fila {
    const { montos, tipoCambio, monedaMontos } = this.vigente;
    const compra = {
      origen: this.origen, moneda: "USD", periodo: "202610", tipoDoc: "01", fecha: "2026-10-05", montos, tipoCambio, monedaMontos,
    } as DetalleCompraLeido["compra"];
    return { compra, versiones: this.versiones };
  }
  corregir(tipoCambio: string, soles?: EleccionSoles): ResultadoCorreccion {
    const f = this.fila();
    return corregirCompra({ ...f.compra, estadoMontos: "en_soles", ...procedenciaDeSoles(f) }, { tipoCambio, soles });
  }
}
const sire = (): Historia => new Historia("sire", en("biDg", "100.00"), "3.700");
const a3750 = (h: Historia): Historia => h.hacer("corregir", en("biDg", "101.36"), "3.750");
const deshaz = (h: Historia, veces = 1): Historia => {
  for (let i = 0; i < veces; i++) expect(h.deshacer()).toBe(true);
  return h;
};
const rehaz = (h: Historia): Historia => {
  expect(h.rehacer()).toBe(true);
  return h;
};

describe("procedenciaDeSoles", () => {
  // `intactos`: corregir el TC recalcula sin preguntar. `partida`: el TC y el total que devuelve volver a él.
  it.each<[string, () => Historia, intactos: boolean, partida: [string, string] | null]>([
    ["SIRE recién llegada", sire, true, ["3.700", "100.00"]],
    ["dos correcciones", () => a3750(sire()).hacer("corregir", en("biDg", "102.71"), "3.800"), true, ["3.700", "100.00"]],
    ["excluir y restaurar", () => a3750(sire()).hacer("excluir").hacer("restaurar"), true, ["3.700", "100.00"]],
    ["corregir solo la fecha", () => a3750(sire()).hacer("corregir"), true, ["3.700", "100.00"]],
    ["editar los soles", () => sire().hacer("editar", en("biDg", "120.00")), false, null],
    ["editarlos y dejarlos como estaban", () => sire().hacer("editar", en("biDg", "120.00")).hacer("editar", en("biDg", "100.00")), true, null],
    ["editados y luego solo la fecha", () => sire().hacer("editar", en("biDg", "120.00")).hacer("corregir"), false, null],
    ["editados y «Recalcular»", () => sire().hacer("editar", en("biDg", "120.00")).hacer("corregir", en("biDg", "121.61"), "3.750"), true, null],
    ["mover de casillero", () => a3750(sire()).hacer("clasificar", en("biDng", "101.36")), true, null],
    ["agregada en soles", () => a3750(new Historia("agregada", en("biDg", "100.00"), "3.700", "PEN")), true, ["3.700", "100.00"]],
    [
      "agregada antigua: su conversión, no los dólares",
      () => a3750(new Historia("agregada", en("biDg", "27.03"), "3.700").hacer("convertir_soles", en("biDg", "100.01"))),
      true,
      ["3.700", "100.01"],
    ],
    [
      "SIRE sin TC, «Convertir a soles»",
      () => new Historia("sire", en("biDg", "100.00"), null).hacer("corregir", en("biDg", "375.00"), "3.750"),
      true,
      ["3.750", "375.00"],
    ],
    // Confirmados a mano (P-11, extendida en B9).
    ["«Dejar los soles»", () => sire().hacer("editar", en("biDg", "120.00")).hacer("corregir", en("biDg", "120.00"), "3.750"), false, null],
    ["SIRE sin TC, «Ya están en soles»", () => new Historia("sire", en("biDg", "100.00"), null).hacer("corregir", en("biDg", "100.00"), "3.750"), false, null],
    ["agregada antigua, «Ya están en soles»", () => new Historia("agregada", en("biDg", "118.00"), "3.700").hacer("confirmar_soles"), false, null],
    [
      "del SIRE por revisar, «Ya están en soles»",
      () => sire().hacer("editar", en("biDg", "120.00"), "3.700", null).hacer("confirmar_soles"),
      false,
      null,
    ],
    [
      "confirmados y después excluida, restaurada, con otra fecha y otro casillero",
      () => new Historia("agregada", en("biDg", "118.00"), "3.700").hacer("confirmar_soles").hacer("excluir").hacer("restaurar").hacer("corregir").hacer("clasificar", en("biDng", "118.00")),
      false,
      null,
    ],
    [
      "confirmados y «Recalcular»: ya salen del TC",
      () => new Historia("agregada", en("biDg", "118.00"), "3.700").hacer("confirmar_soles").hacer("corregir", en("biDg", "119.59"), "3.750"),
      true,
      null,
    ],
    // Deshacer y rehacer: vale lo que valía la versión que copian.
    ["deshacer una edición", () => deshaz(a3750(sire()).hacer("editar", en("biDg", "120.00"))), true, ["3.700", "100.00"]],
    ["rehacerla", () => rehaz(deshaz(sire().hacer("editar", en("biDg", "120.00")))), false, null],
    ["deshacer una corrección", () => deshaz(a3750(sire())), true, ["3.700", "100.00"]],
    ["deshacer una confirmación y convertir", () => deshaz(new Historia("agregada", en("biDg", "27.03"), "3.700").hacer("confirmar_soles")).hacer("convertir_soles", en("biDg", "100.01")), true, ["3.700", "100.01"]],
    ["rehacer la confirmación", () => rehaz(deshaz(new Historia("agregada", en("biDg", "27.03"), "3.700").hacer("confirmar_soles"))), false, null],
    [
      "H-058b-1: unos soles dejados y deshechos no sirven de referencia",
      () => deshaz(sire().hacer("corregir", en("biDg", "102.71"), "3.800").hacer("editar", en("biDg", "120.00")).hacer("corregir", en("biDg", "120.00"), "3.700"), 3)
        .hacer("editar", en("biDg", "120.00")),
      false,
      null,
    ],
    [
      "la misma cifra confirmada y deshecha no ensucia la original",
      () => deshaz(sire().hacer("corregir", en("biDg", "102.71"), "3.800").hacer("editar", en("biDg", "100.00")).hacer("corregir", en("biDg", "100.00"), "3.700"), 3),
      true,
      ["3.700", "100.00"],
    ],
    // H-058b-2: el total rehecho no es una edición de los soles.
    [
      "editar el vencimiento con un total que no cuadraba",
      () => new Historia("sire", en("biDg", "100.00", "100.01"), "3.700").hacer("editar", en("biDg", "100.00")),
      true,
      ["3.700", "100.01"],
    ],
  ])("%s", (_n, armar, intactos, partida) => {
    const h = armar();
    const p = procedenciaDeSoles(h.fila());
    expect(p.totalReferencia).toBe(intactos ? h.vigente.montos.total : null);
    expect(p.partida === null ? null : [p.partida.tipoCambio, p.partida.montos.total]).toEqual(partida);
  });

  it.each([
    ["en dólares, por confirmar", new Historia("agregada", en("biDg", "27.03"), "3.700")],
    ["del SIRE sin TC", new Historia("sire", en("biDg", "27.03"), null)],
  ])("una fila que no está en soles no tiene procedencia: %s", (_n, h) => {
    expect(procedenciaDeSoles(h.fila())).toEqual({ totalReferencia: null, partida: null });
  });

  it("deshacer sin la operación que trató (dato que no debería faltar): pregunta en vez de suponer", () => {
    const f = deshaz(a3750(sire())).fila();
    f.versiones.at(-1)!.operacionTratadaId = null;
    expect(procedenciaDeSoles(f)).toEqual({ totalReferencia: null, partida: null });
  });
});

describe("cadenas al azar: pide elegir si y solo si los soles vigentes se editaron o confirmaron a mano después de la última conversión", () => {
  let semilla = 58;
  const azar = (n: number): number => (semilla = (semilla * 48271) % 2147483647) % n;
  const uno = <T>(xs: readonly T[]): T => xs[azar(xs.length)]!;
  const texto = (c: number): string => (c / 100).toFixed(2);
  const centimos = (m: string): number => Math.round(Number(m) * 100);
  const COLUMNAS = Object.keys(CERO) as (keyof typeof CERO)[];
  /** `ajuste`: céntimos en que el total no cuadra. */
  const con = (columnas: Partial<Record<keyof typeof CERO, string>>, ajuste = 0): MontosCompra => {
    const m = { ...CERO, ...columnas };
    return { ...m, total: texto(COLUMNAS.reduce((s, k) => s + centimos(m[k]), ajuste)) };
  };
  /** De 1.001 a 9.999: a 1.000 los dólares y los soles son la misma cifra. */
  const tc = (): string => ((1001 + azar(8999)) / 1000).toFixed(3);

  interface Modelo {
    aMano: boolean;
    partida: { tipoCambio: string; montos: MontosCompra } | null;
  }

  it("1500 filas de los cuatro orígenes, 20 acciones cada una, con deshacer y rehacer", () => {
    const vistos = { pregunta: 0, sola: 0, vuelta: 0, copias: 0 };
    for (let i = 0; i < 1500; i++) {
      const signo = i % 3 === 0 ? -1 : 1;
      const cifra = (): string => texto(signo * (10_000 + azar(50_000_000)));
      const clase = uno(["sire", "sin_tc", "agregada", "antigua"] as const);
      const inicial = con({ biDg: cifra(), igvDg: cifra(), noGravado: cifra(), isc: cifra(), icbper: cifra() }, clase === "sire" ? azar(3) - 1 : 0);
      const t0 = clase === "sin_tc" ? null : tc();
      const h = new Historia(clase === "sire" || clase === "sin_tc" ? "sire" : "agregada", inicial, t0, clase === "agregada" ? "PEN" : null);
      const enSoles = (): boolean => h.vigente.monedaMontos === "PEN" || (h.origen === "sire" && h.vigente.tipoCambio !== null);
      let m: Modelo = { aMano: false, partida: enSoles() ? { tipoCambio: t0!, montos: inicial } : null };
      // El modelo de cada versión de la pila: deshacer vuelve al de antes; rehacer, al de después.
      const pila: [Modelo, Modelo][] = [];
      let deshechas: [Modelo, Modelo][] = [];
      const rastro: string[] = [`${clase} a ${t0}`];
      const anotar = (que: string, nuevo: Modelo): void => {
        rastro.push(que);
        pila.push([m, nuevo]);
        deshechas = [];
        m = nuevo;
      };
      for (let paso = 0; paso < 20; paso++) {
        const { montos, tipoCambio, monedaMontos } = h.vigente;
        const nota = (): string => `fila ${i}: ${rastro.join(" · ")}`;
        const que = uno(["tc", "tc", "vuelta", "editar", "sunat", "clasificar", "fecha", "excluir", "moneda", "deshacer", "deshacer", "rehacer"] as const);
        if (que === "tc" || que === "vuelta") {
          const nuevo = que === "vuelta" ? m.partida?.tipoCambio : tc();
          if (nuevo === undefined || nuevo === tipoCambio || (!enSoles() && tipoCambio !== null)) continue;
          const motivo = !enSoles() ? "sin_tc" : m.aMano ? "soles_editados" : null;
          const r = h.corregir(nuevo);
          expect(r.ok ? null : "motivo" in r ? r.motivo : r.rechazo, `${nota()} → ${nuevo}`).toBe(motivo);
          vistos[motivo === null ? "sola" : "pregunta"]++;
          const soles = motivo === null ? undefined : uno(["convertir", "mantener"] as const);
          const hecho = h.corregir(nuevo, soles);
          if (!hecho.ok) throw new Error(nota());
          const quedan = montosACadenas(hecho.montos);
          if (que === "vuelta" && motivo === null) {
            expect(quedan, nota()).toEqual(m.partida!.montos);
            vistos.vuelta++;
          }
          const partida = motivo === null ? m.partida : soles === "convertir" && motivo === "sin_tc" ? { tipoCambio: nuevo, montos: quedan } : null;
          h.hacer("corregir", quedan, nuevo);
          anotar(`TC ${nuevo} ${soles ?? ""}`, { aMano: soles === "mantener", partida });
        } else if (que === "editar") {
          h.hacer("editar", con({ ...montos, isc: texto(centimos(montos.isc) + signo * (1 + azar(9999))) }), tipoCambio, monedaMontos);
          anotar("editar", { aMano: enSoles(), partida: null });
        } else if (que === "sunat") {
          // Aunque una versión de antes de B9 rehiciera el total.
          h.hacer("editar", azar(2) === 0 ? montos : con(montos), tipoCambio, monedaMontos);
          anotar("vencimiento", m);
        } else if (que === "clasificar") {
          const de = montos.biDg !== "0.00" ? (["biDg", "igvDg", "biDng", "igvDng"] as const) : (["biDng", "igvDng", "biDg", "igvDg"] as const);
          const movidos = { ...montos, [de[0]]: "0.00", [de[1]]: "0.00", [de[2]]: montos[de[0]], [de[3]]: montos[de[1]] };
          h.hacer("clasificar", movidos, tipoCambio, monedaMontos);
          anotar("clasificar", { ...m, partida: null });
        } else if (que === "fecha") {
          h.hacer("corregir", montos, tipoCambio, monedaMontos);
          anotar("fecha", m);
        } else if (que === "excluir") {
          h.hacer("excluir", montos, tipoCambio, monedaMontos).hacer("restaurar", montos, tipoCambio, monedaMontos);
          anotar("excluir", m);
          anotar("restaurar", m);
        } else if (que === "moneda") {
          if (enSoles() || tipoCambio === null) continue;
          const convertir = azar(2) === 0;
          const soles = con(Object.fromEntries(COLUMNAS.map((k) => [k, texto(Math.round(centimos(montos[k]) * Number(tipoCambio)))])));
          h.hacer(convertir ? "convertir_soles" : "confirmar_soles", convertir ? soles : montos);
          anotar(convertir ? "convertir" : "ya en soles", { aMano: !convertir, partida: convertir ? { tipoCambio, montos: soles } : null });
        } else {
          const [de, a] = que === "deshacer" ? [pila, deshechas] : [deshechas, pila];
          const op = de.pop();
          expect(que === "deshacer" ? h.deshacer() : h.rehacer()).toBe(op !== undefined);
          if (op === undefined) continue;
          a.push(op);
          m = op[que === "deshacer" ? 0 : 1];
          rastro.push(que);
          vistos.copias++;
        }
        if (enSoles()) {
          const p = procedenciaDeSoles(h.fila());
          expect([p.totalReferencia !== null, p.partida], nota()).toEqual([!m.aMano, m.partida]);
        }
      }

    }
    // Sin esto, el paseo no ejercitaría lo que dice.
    for (const [que, n] of Object.entries(vistos)) expect(n, que).toBeGreaterThan(200);
  });
});
