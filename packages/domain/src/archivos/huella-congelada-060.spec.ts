// Spec 060 · T1 (CA-7, plan «Lo anterior queda idéntico»). Huella y SHA-256 del TXT de un periodo SIN columnas nuevas,
// congelados con el código anterior a la 060 (071982f1). Deben seguir iguales después: regresión, en verde desde antes.
// La entrada se arma con `ventaAFila(ventaLeida(...))`, como la arman el backend y el worker: así no cambia cuando las
// columnas nuevas pasen a ser obligatorias. Datos inventados; RUC de fixtures/rucs-prueba.json.
import { describe, expect, it } from "vitest";
import { canonHuella, generarTxt, prepararArchivo, ventaAFila } from "../index";
import type { CabeceraTxt, FilaReemplazoVenta, VentaLeidaPlana } from "../index";
import { ventaLeida } from "../../tests/ayudas/filas-venta";

const CABECERA: CabeceraTxt = {
  rucDeclarante: "20700000002",
  razonSocialDeclarante: "PRUEBA CONTRIBUYENTE SAC",
  periodo: "202610",
  libro: "ventas",
};

const CLIENTE = { tipoDocContraparte: "6", docContraparte: "20700000011" };
const conCliente = { nombreContraparte: "CLIENTE UNO SAC" };
const modifica = (fecha: string) => ({ ...conCliente, modificado: { fecha, tipo: "01", serie: "F001", numero: "9" } });

const LEIDAS: readonly VentaLeidaPlana[] = [
  ventaLeida({
    id: "f1", tipo: "01", serie: "F001", numero: "1", ...CLIENTE, datosOficiales: conCliente,
    baseGravada: "1000.00", igv: "180.00", total: "1180.00",
  }),
  ventaLeida({ id: "b291", origen: "manual", numero: "291", baseGravada: "40.00", igv: "7.20", total: "47.20" }),
  ventaLeida({
    id: "b1", numero: "1", baseGravada: "0.00", igv: "0.00", exonerada: "300.00", inafecta: "12.51", isc: "5.00",
    icbper: "0.50", otros: "1.25", total: "319.26",
  }),
  ventaLeida({
    id: "nc-actual", tipo: "07", serie: "FC01", numero: "2", ...CLIENTE, datosOficiales: modifica("2026-10-01"),
    baseGravada: "-50.00", igv: "-9.00", total: "-59.00",
  }),
  ventaLeida({
    id: "nc-anterior", tipo: "07", serie: "FC01", numero: "1", ...CLIENTE, datosOficiales: modifica("2026-09-15"),
    baseGravada: "-100.00", igv: "-18.00", total: "-118.00",
  }),
  ventaLeida({
    id: "usd", tipo: "01", serie: "F002", numero: "1", ...CLIENTE, datosOficiales: conCliente, moneda: "USD",
    tipoCambio: "3.300", baseGravada: "0.15", igv: "0.03", total: "0.18",
  }),
  ventaLeida({ id: "exc", numero: "292", excluida: true }),
];

const vigente = (leidas: readonly VentaLeidaPlana[] = LEIDAS): FilaReemplazoVenta[] => leidas.map(ventaAFila);
const original = (leidas: readonly VentaLeidaPlana[] = LEIDAS): FilaReemplazoVenta[] =>
  leidas.filter((v) => v.origen === "sire").map((v) => ventaAFila({ ...v, excluida: false }));

/** SHA-256 en hexadecimal con la WebCrypto de Node (el dominio no depende de `@types/node`). */
async function sha256(datos: Uint8Array | string): Promise<string> {
  const subtle = (globalThis as unknown as { crypto: { subtle: { digest(a: string, d: Uint8Array): Promise<ArrayBuffer> } } })
    .crypto.subtle;
  const bytes = typeof datos === "string" ? Uint8Array.from([...datos].map((c) => c.charCodeAt(0))) : datos;
  return [...new Uint8Array(await subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// 072 (corte 2): la venta USD del SIRE pasa a llevar `["USD","PEN"]` en el canon (sus montos están en soles), así que la huella
// congelada es la del mismo periodo sin ella («en PEN no cambia»). Su línea del TXT sí se congela: no cambia (R-6).
const SOLO_PEN = LEIDAS.filter((v) => v.moneda === "PEN");
const HUELLA = "19f97265cae06242aeeab9d3702c196a69bf62c9c15ac8e30659f01060552079";
const SHA_TXT = "5dfcbcb1ddc3110b5e0ad7d7ff8a7450d3e97620db0410c1aa65426ae57d2c81";

const preparar = (leidas: readonly VentaLeidaPlana[] = LEIDAS) =>
  prepararArchivo({
    libro: "ventas", cabecera: CABECERA, original: original(leidas), vigente: vigente(leidas), permitirProvisional: false,
  });

describe("060 · CA-7: un periodo sin columnas nuevas no cambia", () => {
  it("es generable y el canon solo tiene ASCII (la huella se calcula sobre él)", () => {
    const p = preparar();
    expect(p).toMatchObject({ generable: true, motivo: null });
    expect([...p.canon].every((c) => c.charCodeAt(0) < 128)).toBe(true);
    expect(p.canon).toBe(
      canonHuella({ cabecera: CABECERA, formato: p.resultado.formato, original: original(), vigente: vigente() }),
    );
  });

  it("la huella (SHA-256 del canon) de las ventas en PEN es la de antes", async () => {
    expect(await sha256(preparar(SOLO_PEN).canon)).toBe(HUELLA);
  });

  it("el SHA-256 del TXT y sus 6 líneas son los de antes de la 060", async () => {
    const txt = generarTxt(vigente(), CABECERA);
    expect(txt.lineas).toBe(6);
    expect(await sha256(txt.bytes)).toBe(SHA_TXT);
  });

  it("las columnas nuevas en «0.00» o «-0.00» no cambian ni la huella ni el TXT", async () => {
    for (const cero of ["0.00", "-0.00"]) {
      const nuevas = { descuentoBase: cero, descuentoIgv: cero, exportacion: cero, baseIvap: cero, ivap: cero };
      const leidas = LEIDAS.map((v): VentaLeidaPlana => ({ ...v, ...nuevas }));
      expect(await sha256(preparar(leidas.filter((v) => v.moneda === "PEN")).canon), cero).toBe(HUELLA);
      expect(await sha256(generarTxt(vigente(leidas), CABECERA).bytes), cero).toBe(SHA_TXT);
    }
  });
});
