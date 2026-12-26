// Los filtros ya validados del listado -> los de `packages/db` (spec 058): el listado y los totales al pie eligen las mismas compras.
import type { FiltrosSeleccionCompras } from "@contapp/db";
import type { TotalesComprasQuery } from "@contapp/shared";

export function seleccionDe(f: TotalesComprasQuery): FiltrosSeleccionCompras {
  const { vista, alertas, proveedorNuevo, segunHistorial, regla, montos, q } = f;
  return {
    ...(vista === undefined ? {} : { vista }),
    ...(alertas === undefined ? {} : { alertas }),
    ...(proveedorNuevo === undefined ? {} : { proveedorNuevo }),
    ...(segunHistorial === undefined ? {} : { segunHistorial }),
    ...(regla === undefined ? {} : { regla }),
    ...(montos === undefined ? {} : { montos }),
    ...(q === undefined ? {} : { q }),
  };
}
