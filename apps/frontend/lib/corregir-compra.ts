import {
  accionCompraRespuestaSchema,
  vistaCorregirRespuestaSchema,
  type CorregirCompra,
  type EleccionSolesCompra,
  type VistaCorregirCompra,
  type VistaCorregirRespuesta,
} from "@contapp/shared";
import { useEffect, useState } from "react";
import {
  pedir,
  rutaDe,
  type AccionCompraRespuesta,
  type ErrorCompras,
  type ResultadoCompras,
} from "./compras";

// «Corregir fecha y tipo de cambio» (spec 058b, B7; R-5 a R-9). El navegador no calcula ni decide nada: lo que se verá tras
// corregir sale de `POST …/corregir/vista`, que no escribe, y se guarda con `POST …/corregir`. La vista vale solo para la
// versión de la fila y los datos con que se pidió; si cambian, vuelve a «calculando» y no se puede guardar.

/** Espera desde la última tecla antes de pedir la vista. */
export const ESPERA_VISTA_CORREGIR_MS = 400;

type Eleccion = NonNullable<VistaCorregirRespuesta["eleccion"]>;

export const MENSAJES_CORREGIR = {
  menu: "Corregir fecha y tipo de cambio",
  menuEnSoles: "Corregir fecha",
  ahora: (valor: string) => `Ahora: ${valor}`,
  sinTc: "sin tipo de cambio",
  rangoFecha: "Hasta el fin del periodo.",
  rangoTc: "De 1.000 a 9.999.",
  faltaFecha: "Escribe la fecha de emisión.",
  faltaTc: "Escribe el tipo de cambio.",
  tcNoValido: "Escribe el tipo de cambio con punto y hasta 3 decimales, por ejemplo 3.750.",
  pregunta: {
    sin_tc: "Esta compra no tenía tipo de cambio. ¿Qué son los montos que tiene hoy?",
    soles_editados: "Los soles de esta compra ya se corrigieron o confirmaron a mano. ¿Qué hacemos con ellos?",
  } satisfies Record<Eleccion, string>,
  opciones: {
    sin_tc: { convertir: "Convertir a soles", mantener: "Ya están en soles" },
    soles_editados: { convertir: "Recalcular los soles", mantener: "Dejar los soles como están" },
  } satisfies Record<Eleccion, Record<EleccionSolesCompra, string>>,
  calculando: "Calculando cómo quedará…",
  tabla: "Antes y después",
  casillero: "Casillero",
  dolares: "Dólares",
  antes: "Antes",
  despues: "Después",
  antesEnDolares: "«Antes» muestra los montos en dólares.",
  siguenEnDolares: "Los montos de esta compra siguen en dólares.",
  revisaTc: "Cambiaste la fecha: revisa el tipo de cambio.",
  igvPorFecha: "El IGV ya no cuadra con las tasas de esa fecha.",
  igvPorTc: "Con este tipo de cambio, el IGV deja de cuadrar.",
  sePuedeDeshacer: "Puedes revertirlo con «Deshacer».",
  corregida: "Compra corregida.",
} as const;

export type EstadoVistaCorregir =
  | { estado: "sin_cambios" }
  | { estado: "calculando" }
  | { estado: "error"; error: ErrorCompras }
  | { estado: "lista"; vista: VistaCorregirRespuesta };

/** Vista de la corrección. `cuerpo` `null` (sin cambios o datos a medias) → sin petición. */
export function useVistaCorregir(
  clienteId: string,
  periodo: string,
  compra: { id: string; version: number },
  cuerpo: VistaCorregirCompra | null,
): EstadoVistaCorregir & { reintentar: () => void } {
  const ruta = `${rutaDe(clienteId, periodo, compra.id)}/corregir/vista`;
  const clave = cuerpo === null ? null : JSON.stringify([compra.version, cuerpo]);
  const [respuesta, setRespuesta] = useState<{ clave: string; r: ResultadoCompras<VistaCorregirRespuesta> } | null>(null);
  const [intento, setIntento] = useState(0);

  useEffect(() => {
    if (clave === null) return;
    let vigente = true;
    const espera = setTimeout(() => {
      const [, body] = JSON.parse(clave) as [number, unknown];
      void pedir(ruta, vistaCorregirRespuestaSchema, { method: "POST", body }).then((r) => {
        if (vigente) setRespuesta({ clave, r });
      });
    }, ESPERA_VISTA_CORREGIR_MS);
    return () => {
      vigente = false;
      clearTimeout(espera);
    };
  }, [clave, ruta, intento]);

  const reintentar = () => {
    setRespuesta(null);
    setIntento((n) => n + 1);
  };
  if (clave === null) return { estado: "sin_cambios", reintentar };
  if (respuesta === null || respuesta.clave !== clave) return { estado: "calculando", reintentar };
  return respuesta.r.ok
    ? { estado: "lista", vista: respuesta.r.datos, reintentar }
    : { estado: "error", error: respuesta.r, reintentar };
}

/** `POST …/:compraId/corregir`. */
export const corregirCompra = (
  clienteId: string,
  periodo: string,
  compraId: string,
  cuerpo: CorregirCompra,
): Promise<ResultadoCompras<AccionCompraRespuesta>> =>
  pedir(`${rutaDe(clienteId, periodo, compraId)}/corregir`, accionCompraRespuestaSchema, {
    method: "POST",
    body: cuerpo,
  });
