import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RUTA_ESCRITURA_SIRE, detalleDe, instalarFetchEnvios } from "../pruebas/envios";
import * as envios from "./envios";
import { reiniciarSesion } from "./sesion";

// Spec 032 · T9b (rojo). `lib/envios.ts` (D-11, D-13): lo que la pantalla del archivo necesita fuera de los componentes.
//  - `envioActivo(lista)` (puro): de la lista de `GET …/envios` (forma de `envioVistaSchema`; solo se mira `estado` y `creadoEn`) devuelve el
//    envío que la pantalla sigue: el NO FINAL si existe (los 6 de ESTADOS_ENVIO_NO_FINALES; R-2 permite uno solo); si no hay, el MÁS RECIENTE
//    por `creadoEn` (sea cual sea el orden de la lista); lista vacía -> `null`. No muta la lista ni inventa campos.
//  - `leerEscrituraSire()`: `GET /api/acceso/escritura-sire` -> `true` solo con 200 `{ habilitada: true }` (`escrituraSireVistaSchema`, estricto);
//    `false` en cualquier otro caso (apagada, 403/404/500, forma inválida): ocultar el botón es comodidad, el backend vuelve a validar.
//    SUPUESTO de nombre: el plan solo dice «lectura de la bandera»; si T12 elige otro, se ajusta `leerEscrituraSire` aquí.
// Las funciones se piden por nombre para que la falta de implementación sea un fallo de la prueba y no del archivo.
const mod = envios as unknown as Record<string, unknown>;
const funcion = <T extends (...a: never[]) => unknown>(nombre: string): T => {
  const f = mod[nombre];
  if (typeof f !== "function") throw new Error(`no implementado: lib/envios.ts no exporta ${nombre}`);
  return f as T;
};

interface Vista {
  id: string;
  estado: string;
  creadoEn: string;
}
const NO_FINALES = ["pendiente", "subiendo", "en_proceso", "incierto", "sin_respuesta", "estado_desconocido"] as const;
const FINALES = ["con_errores", "sin_errores", "rechazado", "cancelado", "requiere_no_domiciliados"] as const;
const envio = (id: string, estado: string, creadoEn: string, extra: Record<string, unknown> = {}): Vista =>
  ({ ...detalleDe({ estado }), id, creadoEn, ...extra }) as unknown as Vista;
const activo = (lista: readonly Vista[]): Vista | null => funcion<(l: readonly Vista[]) => Vista | null>("envioActivo")(lista);

describe("envioActivo (D-13)", () => {
  it("lista vacía: null", () => {
    expect(activo([])).toBeNull();
  });

  it.each([...NO_FINALES, ...FINALES])("con un solo envío (%s) es ese envío", (estado) => {
    const e = envio("a", estado, "2026-12-08T10:00:00.000Z");
    expect(activo([e])).toBe(e);
  });

  it.each(NO_FINALES)("el envío %s (no final) gana aunque haya finales más recientes o más antiguos", (estado) => {
    const viejo = envio("viejo", "con_errores", "2026-12-01T10:00:00.000Z");
    const enCurso = envio("curso", estado, "2026-12-05T10:00:00.000Z");
    const nuevoFinal = envio("nuevo", "sin_errores", "2026-12-08T10:00:00.000Z");
    expect(activo([viejo, enCurso, nuevoFinal])).toBe(enCurso);
    expect(activo([nuevoFinal, enCurso, viejo])).toBe(enCurso);
  });

  it("sin no finales: el más reciente por creadoEn, sin importar el orden de la lista", () => {
    const a = envio("a", "con_errores", "2026-12-01T10:00:00.000Z");
    const b = envio("b", "rechazado", "2026-12-07T09:00:00.000Z");
    const c = envio("c", "cancelado", "2026-12-03T10:00:00.000Z");
    for (const orden of [[a, b, c], [c, b, a], [b, a, c], [a, c, b]]) expect(activo(orden)).toBe(b);
  });

  it("compara fechas, no textos: una hora local con otro desfase no engaña", () => {
    const a = envio("a", "con_errores", "2026-12-08T09:00:00.000Z");
    const b = envio("b", "con_errores", "2026-12-08T10:30:00.000Z");
    expect(activo([b, a])).toBe(b);
    expect(activo([a, b])).toBe(b);
  });

  it("un `incierto` ya verificado sin coincidencia sigue siendo el activo (no final) y conserva su `sinCoincidenciaEn`", () => {
    const incierto = envio("i", "incierto", "2026-12-08T10:00:00.000Z", { sinCoincidenciaEn: "2026-12-08T11:00:00.000Z" });
    const previo = envio("p", "con_errores", "2026-12-07T10:00:00.000Z");
    const r = activo([previo, incierto]);
    expect(r).toBe(incierto);
    expect(r?.id).toBe("i");
  });

  it("es puro: no muta ni reordena la lista recibida", () => {
    const lista = [envio("a", "con_errores", "2026-12-01T10:00:00.000Z"), envio("b", "sin_errores", "2026-12-08T10:00:00.000Z")];
    const copia = JSON.parse(JSON.stringify(lista));
    activo(lista);
    expect(JSON.parse(JSON.stringify(lista))).toEqual(copia);
    expect(lista.map((e) => e.id)).toEqual(["a", "b"]);
  });
});

describe("leerEscrituraSire (D-11)", () => {
  beforeEach(() => reiniciarSesion());
  afterEach(() => vi.unstubAllGlobals());
  const leer = (): Promise<boolean> => funcion<() => Promise<boolean>>("leerEscrituraSire")();
  const GET = `GET ${RUTA_ESCRITURA_SIRE}`;

  it("200 { habilitada: true }: true, con un solo GET y sin cuerpo", async () => {
    const f = instalarFetchEnvios({ [GET]: { status: 200, cuerpo: { habilitada: true } } });
    expect(await leer()).toBe(true);
    expect(f.de(GET)).toHaveLength(1);
    expect(f.de(GET)[0]!.body).toBeUndefined();
  });

  it("200 { habilitada: false }: false", async () => {
    instalarFetchEnvios({ [GET]: { status: 200, cuerpo: { habilitada: false } } });
    expect(await leer()).toBe(false);
  });

  it.each([403, 404, 500])("%i: false (el botón se oculta, nada se rompe)", async (status) => {
    instalarFetchEnvios({ [GET]: { status, cuerpo: { codigo: "x" } } });
    expect(await leer()).toBe(false);
  });

  it.each([
    ["habilitada como texto", { habilitada: "true" }],
    ["habilitada como número", { habilitada: 1 }],
    ["sin la clave", {}],
    ["clave extra (esquema estricto)", { habilitada: true, tenantId: "x" }],
    ["cuerpo que no es objeto", [true]],
  ])("respuesta con forma inválida (%s): false, nunca true por accidente", async (_n, cuerpo) => {
    instalarFetchEnvios({ [GET]: { status: 200, cuerpo } });
    expect(await leer()).toBe(false);
  });

  it("cada lectura pide al servidor de nuevo (la bandera puede cambiar)", async () => {
    const f = instalarFetchEnvios({
      [GET]: (_l, vez) => ({ status: 200, cuerpo: { habilitada: vez > 1 } }),
    });
    expect(await leer()).toBe(false);
    expect(await leer()).toBe(true);
    expect(f.de(GET)).toHaveLength(2);
  });
});
