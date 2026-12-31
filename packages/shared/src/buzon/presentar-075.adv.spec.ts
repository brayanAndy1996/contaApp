// 075 · T13 · ronda adversarial de `presentarContenidoBuzon` (B-8, D-6; CA-7, CA-8). JSON hostil: prototipo, HTML, tamaños, anidado.
import { describe, expect, it } from "vitest";
import { presentarContenidoBuzon } from "./presentar.js";

const AVISO = "Este mensaje llegó con un formato que ContApp aún no muestra. Ábrelo en SOL para verlo.";
const base = { numero: "RESOLUCION DE COBRANZA COACTIVA 0230070000001", fecha_deposito: "30/12/2026 10:00:00" };
const textoDe = (v: ReturnType<typeof presentarContenidoBuzon>): string =>
  v.tipo === "constancia" ? [v.titulo, ...v.parrafos].join("\n") : v.texto;

describe("075 ADV · presentarContenidoBuzon con JSON hostil", () => {
  it("`__proto__` propio con nombre/numruc: no se usa (sin «Destinatario») y no contamina Object.prototype", () => {
    const crudo = `{"numero":"N1","fecha_deposito":"F1","__proto__":{"nombre":"INTRUSO SAC","numruc":"20000000001"}}`;
    const v = presentarContenidoBuzon(crudo);
    expect(v.tipo).toBe("constancia");
    expect(textoDe(v)).not.toMatch(/INTRUSO|Destinatario/);
    expect(({} as Record<string, unknown>)["nombre"]).toBeUndefined();
  });

  it("HTML en los campos sale literal como texto (nunca se interpreta: lo pinta React)", () => {
    const html = `<img src=x onerror="alert(1)"><script>alert(2)</script>`;
    const v = presentarContenidoBuzon(JSON.stringify({ ...base, nombre: html, numruc: "20123456789" }));
    expect(v.tipo).toBe("constancia");
    expect(textoDe(v)).toContain(html);
  });

  it.each([
    ["numero número", { ...base, numero: 123 }],
    ["numero objeto", { ...base, numero: { toString: "x" } }],
    ["fecha null", { ...base, fecha_deposito: null }],
    ["arreglo raíz", [base]],
    ["campo de 501 caracteres", { ...base, nombre: "A".repeat(501), numruc: "20123456789" }],
    ["numruc enorme", { ...base, nombre: "X", numruc: "9".repeat(10_000) }],
  ])("%s: aviso, nunca el crudo", (_n, datos) => {
    const v = presentarContenidoBuzon(JSON.stringify(datos));
    expect(v).toEqual({ tipo: "aviso", texto: AVISO });
  });

  it("JSON válido muy anidado (< 64 KB): aviso, nunca el crudo ni una excepción", () => {
    const n = 30_000;
    const v = presentarContenidoBuzon("[".repeat(n) + "]".repeat(n));
    expect(v).toEqual({ tipo: "aviso", texto: AVISO });
  });

  it("JSON de más de 64 KB: aviso; un texto que solo empieza con «{» sale tal cual", () => {
    const grande = JSON.stringify({ ...base, relleno: "x".repeat(70_000) });
    expect(presentarContenidoBuzon(grande)).toEqual({ tipo: "aviso", texto: AVISO });
    const texto = "{Nota} " + "y".repeat(70_000);
    expect(presentarContenidoBuzon(texto)).toEqual({ tipo: "texto", texto });
  });

  it("BOM y espacios alrededor de una constancia: se presenta como constancia", () => {
    const v = presentarContenidoBuzon(`\uFEFF  ${JSON.stringify(base)}\n`);
    expect(v.tipo).toBe("constancia");
  });
});
