// Spec 052 · CA-8: revisión adversarial (nivel A) del veredicto de `puerta` (test/puerta.ts) y de la salida enmascarada.
// Objetivo: que `veredictoPuerta` diga FAVORABLE cuando un intentado quedó leído o se perdió un no leído, o que salga
// algo de un mensaje (código, asunto, texto) en la salida.
import { describe, expect, it } from "vitest";
import { capturaPuerta, formaTexto, intentadosNoLeidos, veredictoPuerta, type CapturaPuerta, type ContadoresVisor } from "../test/puerta.js";

const k = (noti: number | null, men: number | null): ContadoresVisor => ({ 2: noti, 1: men });
const cap = (noLeidos: string[], contadores: ContadoresVisor | null = k(1, 5)): CapturaPuerta => ({ noLeidos: new Set(noLeidos), contadores });
const no = (r: string) => expect(r).not.toBe("FAVORABLE");

describe("052 adv · conjuntos vacíos y requisitos", () => {
  it("sin intentados → nunca FAVORABLE", () => {
    no(veredictoPuerta(new Set(), cap(["m1"]), cap(["m1"])).resultado);
  });

  it("sin no leídos en la captura 1 (aunque haya intentados) → nunca FAVORABLE", () => {
    no(veredictoPuerta(new Set(["m1"]), cap([]), cap([])).resultado);
  });

  it("todos los intentados estaban leídos → nunca FAVORABLE aunque nada cambie", () => {
    no(veredictoPuerta(new Set(["n1", "m1"]), cap(["m4"]), cap(["m4"])).resultado);
  });
});

describe("052 adv · pérdidas disfrazadas", () => {
  it("el intentado quedó leído y llega uno nuevo que compensa el contador y el tamaño del conjunto → NO FAVORABLE", () => {
    const v = veredictoPuerta(new Set(["m1"]), cap(["m1", "m4"], k(1, 2)), cap(["m4", "m99"], k(1, 2)));
    expect(v).toMatchObject({ resultado: "NO FAVORABLE", perdidos: 1, nuevos: 1, siguenNoLeidos: 0, intentadosNoLeidos: 1 });
  });

  it("un no leído NO intentado se perdió (el intentado sigue) → NO FAVORABLE", () => {
    const v = veredictoPuerta(new Set(["m1"]), cap(["m1", "m4"]), cap(["m1"]));
    expect(v.resultado).toBe("NO FAVORABLE");
    expect(v.perdidos).toBe(1);
  });

  it("de dos intentados no leídos, uno quedó leído → NO FAVORABLE con siguen < intentados_no_leidos", () => {
    const v = veredictoPuerta(new Set(["m1", "n1"]), cap(["m1", "n1"]), cap(["m1"]));
    expect(v.resultado).toBe("NO FAVORABLE");
    expect(v.siguenNoLeidos).toBeLessThan(v.intentadosNoLeidos);
  });

  it("el intentado cambió de página y no aparece en la captura 2 → cuenta como perdido", () => {
    const v = veredictoPuerta(new Set(["m1"]), cap(["m1", "m2"]), cap(["m2"]));
    expect(v.resultado).toBe("NO FAVORABLE");
  });

  it("contadores: suben más que los nuevos, o una bandeja baja y otra sube → NO FAVORABLE", () => {
    no(veredictoPuerta(new Set(["m1"]), cap(["m1"], k(1, 5)), cap(["m1", "m2"], k(1, 7))).resultado);
    no(veredictoPuerta(new Set(["m1"]), cap(["m1"], k(1, 5)), cap(["m1"], k(2, 4))).resultado);
  });

  it("contador NaN o infinito → nunca FAVORABLE", () => {
    no(veredictoPuerta(new Set(["m1"]), cap(["m1"], k(1, Number.NaN)), cap(["m1"], k(1, Number.NaN))).resultado);
    no(veredictoPuerta(new Set(["m1"]), cap(["m1"], k(Infinity, 5)), cap(["m1"], k(Infinity, 5))).resultado);
  });

  // DEFECTO: con los DOS contadores vistos, la regla `suma(difs) <= nuevos` admite que el contador no suba aunque llegó un
  // no leído nuevo (nuevos=1, difs=0). Si ambos contadores se ven, toda llegada debería subir alguno: que no suba es la
  // huella de que otro no leído (uno que SOL no lista: 16 de 19) pasó a leído y la llegada lo compensó. La spec (Alcance 1)
  // pide contadores IGUALES; P-2 solo acepta `nuevos>0` para el conjunto, no para tapar una baja del contador.
  it("ambos contadores vistos, llegó uno nuevo y los contadores no subieron → no debe ser FAVORABLE", () => {
    const v = veredictoPuerta(new Set(["m1"]), cap(["m1"], k(1, 5)), cap(["m1", "m2"], k(1, 5)));
    no(v.resultado);
  });
});

describe("052 adv · contadores null en una sola captura", () => {
  it("captura 2 sin contadores → INCONCLUSA (no FAVORABLE)", () => {
    expect(veredictoPuerta(new Set(["m1"]), cap(["m1"]), cap(["m1"], null)).resultado).toBe("INCONCLUSA");
  });

  it("cada captura vio una bandeja distinta → ninguna comparada → INCONCLUSA", () => {
    const v = veredictoPuerta(new Set(["m1"]), cap(["m1"], k(1, null)), cap(["m1"], k(null, 5)));
    expect(v).toMatchObject({ resultado: "INCONCLUSA", contadoresComparados: 0 });
  });
});

describe("052 adv · intentados fuera del listado y códigos", () => {
  // DEFECTO: un intentado que NO aparece en el listado de la captura 1 (SOL declaró 19 y entregó 16) tiene estado
  // desconocido y se descarta en silencio. Si la guarda falló con él, ni el JSON (no está) ni el contador (bandeja no
  // visible, CA-5) lo ven, y basta otro intentado no leído para FAVORABLE. La salida solo imprime `intentados=N` en la
  // captura 1; nada marca «intentado de estado desconocido» ni lo cuenta contra el veredicto.
  it("un intentado ausente del listado (estado desconocido) no debe permitir FAVORABLE", () => {
    const v = veredictoPuerta(new Set(["m1", "x77"]), cap(["m1"], k(null, 5)), cap(["m1"], k(null, 5)));
    no(v.resultado);
  });

  // DEFECTO (falla segura): el observador guarda el parámetro tal cual (/^\d{1,20}$/), pero `idSunat` del listado sale
  // canonizado (sin ceros a la izquierda, `canonizarCodigo`, regla H2 de T11 r2). Un pedido «07000099» no casa con
  // «7000099»: el objetivo queda vacío y la puerta falla por CA-3 con un intentado que sí estaba no leído.
  it("intentado con ceros a la izquierda casa con el idSunat canónico", () => {
    expect(intentadosNoLeidos(new Set(["07000099"]), cap(["7000099"])).size).toBe(1);
  });

  // DEFECTO: `aPuerta` (sol.contrato.spec.ts, modo «puerta») arma `noLeidos` con `filter(!leidoEnSunat)` sobre TODAS las
  // filas, sin unir duplicados. Si entre páginas un mensaje aparece dos veces (corrimiento por una llegada) y una fila
  // ya dice leído, basta la otra (vieja) para darlo por no leído: el intentado marcado leído cuenta como «sigue no
  // leído». Réplica literal de la clausura (no exportada), alimentada al veredicto real.
  it("un mismo código con filas contradictorias en la captura 2 (no leído y leído) no debe dar FAVORABLE", () => {
    // 052 (corrección): la clausura pasó a `capturaPuerta` (test/puerta.ts), que es la que usa ahora el modo «puerta».
    const aPuerta = capturaPuerta;
    const c1 = aPuerta([{ idSunat: "m1", leidoEnSunat: false }], k(1, 5));
    const c2 = aPuerta(
      [
        { idSunat: "m1", leidoEnSunat: false },
        { idSunat: "m1", leidoEnSunat: true },
      ],
      k(1, 5),
    );
    no(veredictoPuerta(new Set(["m1"]), c1, c2).resultado);
  });

  it("códigos repetidos en los intentados no inflan los conteos", () => {
    const v = veredictoPuerta(new Set(["m1", "m1", "m1"]), cap(["m1"]), cap(["m1"]));
    expect(v.intentadosNoLeidos).toBe(1);
    expect(v.siguenNoLeidos).toBe(1);
  });
});

describe("052 adv · nada de un mensaje sale en la salida", () => {
  const RUC = "20123456789";
  const COD = "7000099123";
  const ASUNTO = "Resolución de Intendencia";

  it("el veredicto solo lleva números, booleanos y palabras fijas (ningún código centinela)", () => {
    const v = veredictoPuerta(new Set([COD, RUC]), cap([COD, RUC]), cap([COD]));
    const s = JSON.stringify(v);
    for (const x of [COD, RUC, "7000099"]) expect(s).not.toContain(x);
    for (const [, val] of Object.entries(v)) expect(["number", "boolean", "string"]).toContain(typeof val);
    expect(["FAVORABLE", "NO FAVORABLE", "INCONCLUSA"]).toContain(v.resultado);
  });

  it("formaTexto enmascara asunto, RUC y código (solo 9, a, _, signos cortos, ?)", () => {
    for (const t of [`${ASUNTO} N° ${COD}`, `RUC ${RUC}`, COD, "(12)", "Notificaciones (3)"]) {
      const f = formaTexto(t);
      expect(f).toMatch(/^[9a_()[\]{}:.,\-/#?]*(…\(len=\d+\))?$/);
      for (const x of [RUC, COD, "Resol", "Intend", "123", "12"]) expect(f).not.toContain(x);
    }
  });

  it("formaTexto con dígitos y letras no ASCII (anchos, árabes, acentos, emoji, combinantes) no filtra nada", () => {
    const t = "２０１２٣٤ Ñandú é\u0301 😀 \u00a0x";
    const f = formaTexto(t);
    expect(f).toMatch(/^[9a_()[\]{}:.,\-/#?]*(…\(len=\d+\))?$/);
    for (const ch of ["２", "٣", "Ñ", "ú", "\u0301", "😀"]) expect(f).not.toContain(ch);
  });

  it("formaTexto de texto largo: tope de 16 y solo la longitud", () => {
    const f = formaTexto(`${ASUNTO} ${COD} ${RUC}`);
    expect(f.split("…")[0]).toHaveLength(16);
    expect(f).not.toContain(COD.slice(0, 3));
  });
});
