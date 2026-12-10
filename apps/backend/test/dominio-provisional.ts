// Spec 043 (CA-12 a, D-1): las pruebas HTTP de 012b/013 que describen el formato PROVISIONAL (SIN_FILAS como error, sin nombre del cliente
// ni razón social del declarante) solo cambian de registro. `REGISTRO_FORMATOS` ya tiene solo los oficiales, y el previo y la exclusión de
// ventas llaman al dominio sin registro, así que estas pruebas lo reemplazan con `vi.mock("@contapp/domain", …)`: el dominio es el real,
// salvo que `prepararArchivo` y `erroresDeFilaVenta` usan `REGISTRO_PROVISIONAL` cuando quien llama no pasa uno. Solo pruebas.
import type { erroresDeFilaVenta, prepararArchivo, REGISTRO_PROVISIONAL } from "@contapp/domain";

type Dominio = {
  prepararArchivo: typeof prepararArchivo;
  erroresDeFilaVenta: typeof erroresDeFilaVenta;
  REGISTRO_PROVISIONAL: typeof REGISTRO_PROVISIONAL;
};

export function conRegistroProvisional<T extends Dominio>(d: T): T {
  return {
    ...d,
    prepararArchivo: ((e: Parameters<typeof prepararArchivo>[0]) => d.prepararArchivo({ registro: d.REGISTRO_PROVISIONAL, ...e })) as typeof prepararArchivo,
    erroresDeFilaVenta: ((c: Parameters<typeof erroresDeFilaVenta>[0], f: Parameters<typeof erroresDeFilaVenta>[1], r?: Parameters<typeof erroresDeFilaVenta>[2]) =>
      d.erroresDeFilaVenta(c, f, r ?? d.REGISTRO_PROVISIONAL)) as typeof erroresDeFilaVenta,
  };
}
