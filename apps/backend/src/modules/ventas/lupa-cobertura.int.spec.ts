/* eslint-disable @typescript-eslint/no-explicit-any -- el servicio y el storage se espían por sus miembros privados */
// Spec 034 (D-8; CA-3, CA-7): ramas de error de `LupaVentasService` que las pruebas por HTTP felices no alcanzan.
//  - `subir`: si la transacción falla DESPUÉS de escribir el archivo, se borra el huérfano (`limpiar`), se relanza el error
//    original y, si el borrado también falla, el aviso no lleva ruta ni causa.
//  - `descargar`: `ArchivoNoEncontradoError` del storage es 404 `no_encontrado`; cualquier otro error se relanza (500 sin detalle).
import { ArchivoNoEncontradoError } from "@contapp/storage";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { abrirBancoCompras, type Actor, type BancoCompras, type Estudio } from "../../../test/soporte-compras.js";
import { base, fila, type FilaV } from "../../../test/soporte-ventas.js";
import {
  archivosDe,
  bytes,
  cambiar,
  documentosXml,
  pedirXml,
  prepararStorage,
  xmlDe,
  type StoragePrueba,
} from "../../../test/soporte-xml.js";
import { XmlError } from "../compras/errores-xml.js";
import { LupaVentasService } from "./lupa.service.js";

vi.setConfig({ testTimeout: 240_000, hookTimeout: 120_000 });

let st: StoragePrueba;
let v: BancoCompras;
let E: Estudio;
let contador: Actor;
let servicio: any;

beforeAll(async () => {
  st = prepararStorage();
  v = await abrirBancoCompras();
  E = await v.estudio();
  contador = await v.b.c.p.b.miembro(E.tenantId, "contador");
  servicio = v.b.c.p.b.h.app.get(LupaVentasService);
});
afterEach(() => {
  vi.restoreAllMocks();
});
afterAll(async () => {
  await v?.cerrar();
  st?.restaurar();
});

type Cliente = { id: string; ruc: string };

async function escenario(): Promise<{ c: Cliente; id: string }> {
  const c = await v.cliente(E, { responsable: contador.id });
  const filas: FilaV[] = [
    fila("F001", 2056, {
      tipo: "01",
      tipoDocContraparte: "6",
      docContraparte: "20700000099",
      baseGravada: "8.97",
      igv: "1.61",
      exonerada: "12.51",
      total: "23.09",
    }),
  ];
  const ids = await v.sembrarVentas(E.tenantId, c.id, filas, { usuarioId: E.titular.id });
  return { c, id: ids[0]! };
}
const ruta = (c: Cliente, id: string) => `${base(c.id)}/${id}/xml`;
const xmlVenta = (c: Cliente): string => cambiar(xmlDe("2056", "20700000099"), "20700000045", c.ruc);
const subir = (c: Cliente, id: string) => pedirXml(v, contador, "POST", ruta(c, id), bytes(xmlVenta(c)), "application/xml");
const bajar = (c: Cliente, id: string) => pedirXml(v, contador, "GET", ruta(c, id));

describe("subir: limpieza del archivo huérfano si falla la transacción (D-8)", () => {
  it("tras guardar el archivo, un fallo de la transacción borra esa ruta y se relanza el error original; nada queda guardado", async () => {
    const { c, id } = await escenario();
    const storage = servicio.storage;
    const guardar = vi.spyOn(storage, "guardar");
    const eliminar = vi.spyOn(storage, "eliminar");
    vi.spyOn(servicio, "leer").mockRejectedValue(new XmlError("xml_existente"));

    const r = await subir(c, id);

    // El error original sale tal cual (409 `xml_existente`), no uno de la limpieza.
    expect(r.status, r.texto).toBe(409);
    expect(r.json).toEqual({ codigo: "xml_existente" });
    expect(guardar).toHaveBeenCalledTimes(1);
    expect(eliminar).toHaveBeenCalledTimes(1);
    expect(eliminar.mock.calls[0]![0]).toBe(guardar.mock.calls[0]![0]);
    expect(await documentosXml(v, c.id)).toEqual([]);
    expect(archivosDe(st.dir, E.tenantId, c.id)).toEqual([]);
  });

  it("si el borrado también rechaza, el error original no se oculta y el aviso no lleva ruta ni causa", async () => {
    const { c, id } = await escenario();
    const storage = servicio.storage;
    const guardar = vi.spyOn(storage, "guardar");
    const eliminar = vi.spyOn(storage, "eliminar").mockRejectedValue(new Error("causa-secreta /var/ruta-secreta"));
    const aviso = vi.spyOn(servicio.log, "warn").mockImplementation(() => undefined);
    vi.spyOn(servicio, "leer").mockRejectedValue(new XmlError("xml_existente"));

    const r = await subir(c, id);

    expect(r.status, r.texto).toBe(409);
    expect(r.json).toEqual({ codigo: "xml_existente" });
    expect(eliminar).toHaveBeenCalledTimes(1);
    expect(aviso).toHaveBeenCalledTimes(1);
    const rutaEscrita = String(guardar.mock.calls[0]![0]);
    const avisado = JSON.stringify(aviso.mock.calls);
    expect(avisado).not.toContain(rutaEscrita);
    expect(avisado).not.toContain("causa-secreta");
    expect(avisado).not.toContain("ruta-secreta");
    expect(r.texto).not.toContain("causa-secreta");
    // Solo la fila no se creó (la transacción se revirtió); el archivo quedó porque el borrado falló (mejor esfuerzo).
    expect(await documentosXml(v, c.id)).toEqual([]);
  });
});

describe("descargar: errores del storage al leer (CA-3, D-8)", () => {
  it("ArchivoNoEncontradoError del storage da 404 no_encontrado", async () => {
    const { c, id } = await escenario();
    expect((await subir(c, id)).status).toBe(200);
    vi.spyOn(servicio.storage, "leer").mockRejectedValue(new ArchivoNoEncontradoError());

    const r = await bajar(c, id);

    expect(r.status, r.texto).toBe(404);
    expect(r.json).toMatchObject({ codigo: "no_encontrado" });
  });

  it("cualquier otro error del storage se relanza: 500 sin detalle de la causa ni de la ruta", async () => {
    const { c, id } = await escenario();
    expect((await subir(c, id)).status).toBe(200);
    vi.spyOn(servicio.storage, "leer").mockRejectedValue(new Error("causa-secreta /var/ruta-secreta"));

    const r = await bajar(c, id);

    expect(r.status, r.texto).toBe(500);
    expect(r.texto).not.toContain("causa-secreta");
    expect(r.texto).not.toContain("ruta-secreta");
  });
});
