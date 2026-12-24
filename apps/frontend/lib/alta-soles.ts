import {
  vistaSolesRespuestaSchema,
  vistaSolesSchema,
  type MontosColumnas,
  type MontosCompra,
} from "@contapp/shared";
import { useEffect, useState } from "react";
import { pedir, rutaCompras } from "./compras";

// Vista en soles del alta en dólares (spec 072, T11; R-2, P-3). Los convierte SIEMPRE el servidor (`POST …/compras/vista-soles`,
// que no escribe): aquí no se calcula ningún monto. La vista vale solo para los datos con que se pidió; si cambian el tipo de
// cambio o un monto, vuelve a «calculando» y el alta no se puede guardar hasta tener la nueva.

/** Espera desde la última tecla antes de pedir la vista. */
export const ESPERA_VISTA_SOLES_MS = 400;

export const MENSAJES_ALTA_SOLES = {
  escribeEnDolares: "Escribe los montos en dólares, tal como figuran en el comprobante. Se guardarán en soles.",
  xmlEnDolares: "Los montos del XML están en dólares. Se guardarán en soles.",
  titulo: "Se guardará en soles",
  total: "Total",
  falta: "Completa el tipo de cambio y los montos para ver cuánto se guardará en soles.",
  calculando: "Calculando los montos en soles…",
  revisa: "Revisa estos montos en soles antes de guardar. Si no coinciden, corrige el tipo de cambio o los montos en dólares.",
  error: "No se pudieron calcular los montos en soles, así que todavía no se puede guardar. Revisa tu conexión y pulsa «Reintentar».",
  reintentar: "Reintentar",
  espera: "Todavía no se puede guardar: espera a ver los montos en soles.",
} as const;

export type EstadoVistaSoles =
  | { estado: "incompleta" }
  | { estado: "calculando" }
  | { estado: "error" }
  | { estado: "lista"; montos: MontosCompra };

/**
 * Vista en soles de `datos` (montos en dólares y tipo de cambio). `null` (compra en soles) o datos que no calzan con
 * `vistaSolesSchema` → `incompleta`, sin petición.
 */
export function useVistaSoles(
  clienteId: string,
  periodo: string,
  datos: { tipoCambio: string; montos: MontosColumnas } | null,
): EstadoVistaSoles & { reintentar: () => void } {
  const analizado =
    datos === null
      ? null
      : vistaSolesSchema.safeParse({ moneda: "USD", tipoCambio: datos.tipoCambio.trim(), montos: datos.montos });
  const clave = analizado?.success ? JSON.stringify(analizado.data) : null;
  const ruta = `${rutaCompras(clienteId, periodo)}/vista-soles`;
  const [respuesta, setRespuesta] = useState<{ clave: string; montos: MontosCompra | null } | null>(null);
  const [intento, setIntento] = useState(0);

  useEffect(() => {
    if (clave === null) return;
    let vigente = true;
    const espera = setTimeout(() => {
      void pedir(ruta, vistaSolesRespuestaSchema, { method: "POST", body: JSON.parse(clave) as unknown }).then((r) => {
        if (vigente) setRespuesta({ clave, montos: r.ok ? r.datos.montos : null });
      });
    }, ESPERA_VISTA_SOLES_MS);
    return () => {
      vigente = false;
      clearTimeout(espera);
    };
  }, [clave, ruta, intento]);

  const reintentar = () => {
    setRespuesta(null);
    setIntento((n) => n + 1);
  };
  if (clave === null) return { estado: "incompleta", reintentar };
  if (respuesta === null || respuesta.clave !== clave) return { estado: "calculando", reintentar };
  return respuesta.montos === null
    ? { estado: "error", reintentar }
    : { estado: "lista", montos: respuesta.montos, reintentar };
}
