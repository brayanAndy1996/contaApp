import {
  versionesVentaSchema,
  vistaCorregirVentaRespuestaSchema,
  type CorregirVenta,
  type DecisionMonedaMontos,
  type NotasDeVentaDto,
  type VersionesVenta,
  type VistaCorregirVenta,
  type VistaCorregirVentaRespuesta,
} from "@contapp/shared";
import { useEffect, useRef, useState } from "react";
import { MENSAJES_COMPRAS } from "./compras";
import { conMiles } from "./montos-compras";
import { pedirVentas, rutaDeVenta, type ErrorEscrituraVentas, type ResultadoVentas } from "./ventas";

// «Corregir montos», «Poner en 0.00», «Volver al original» e «Historial» de una venta (spec 059b, C8; R-7 a R-10). El
// navegador no calcula montos ni totales: el total, los bloqueos y los avisos salen de `POST …/corregir/vista`, que no
// escribe, y los montos de cada versión, de `GET …/versiones`.

/** Espera desde la última tecla antes de pedir la vista. */
export const ESPERA_VISTA_VENTA_MS = 400;

/** Qué se eligió en el menú «Más» de una fila. */
export type AccionMenuVenta = "corregir" | "cero" | "original" | "historial" | DecisionMonedaMontos;

export const MENSAJES_CORREGIR_VENTA = {
  masCorto: "Más",
  mas: (clave: string) => `Más acciones de ${clave}`,
  corregir: "Corregir montos",
  cero: "Poner en 0.00",
  volver: "Volver al original",
  historial: "Historial",
  historialDe: (clave: string) => `Historial de ${clave}`,
  insigniaCorregida: "Corregida",
  insigniaIgv: "IGV no cuadra",
  avisoCero:
    "La venta sigue en el archivo, con todos sus montos en 0.00. Úsalo si está anulada o de baja. Puedes volver al original.",
  /** P-8: las notas vigentes que modifican a la venta; `total` las cuenta todas y `notas` trae hasta 10. */
  notasCero: ({ total, notas }: Pick<NotasDeVentaDto, "total" | "notas">) => {
    const claves = notas.map((n) => n.comprobante);
    const lista =
      total > claves.length
        ? `${claves.join(", ")} y ${total - claves.length} más`
        : claves.length > 1
          ? `${claves.slice(0, -1).join(", ")} y ${claves.at(-1)}`
          : claves.join("");
    return `Esta venta tiene notas vigentes: ${lista}. Seguirán sumando aunque la venta quede en 0.00. Revisa si también están de baja.`;
  },
  notaEnPositivo: "Una nota de crédito va con montos negativos: en positivo suma en vez de restar.",
  ventaEnNegativo: "Un comprobante que no es nota de crédito lleva montos positivos: en negativo resta ventas e IGV.",
  /** Spec 060a (P-5). */
  ivapNoCuadra: "El IVAP no es el 4 % de su base. Revisa los dos montos.",
  /** Spec 060a (P-7). */
  descuentoSinIgv: "Hay descuento de base y no hay descuento de IGV. Revisa si corresponde.",
  corregida: "Venta corregida.",
  puestaEnCero: "Venta puesta en 0.00.",
  devuelta: "Venta devuelta al original.",
  totalActual: "Total actual",
  totalNuevo: "Total nuevo",
  calculando: "Calculando cómo quedará…",
  montoNoValido: "Escribe cada monto con punto y hasta 2 decimales, por ejemplo 1234.50.",
  cargandoVersiones: "Cargando las versiones…",
  tablaAntesDespues: "Antes y después",
  monto: "Monto",
  antes: "Antes",
  despues: "Después",
  version: (n: number) => `Versión ${n}`,
  accionesVersion: {
    primera: "Original",
    corregir: "Corrección",
    cero: "Puesta en 0.00",
    original: "Vuelta al original",
    // Spec 072: los mismos nombres que en compras.
    convertir: MENSAJES_COMPRAS.accionesVersion.convertir_soles,
    confirmar: MENSAJES_COMPRAS.accionesVersion.confirmar_soles,
  },
  /** Spec 072 (R-9): corregir una venta en dólares. */
  enSoles: (tipoCambio: string) =>
    `Escribe los montos en soles (S/), como los declara el archivo. El comprobante está en dólares, tipo de cambio ${tipoCambio}: la moneda y el tipo de cambio no cambian.`,
  volveraADolares: "El original tiene los montos en dólares: la venta vuelve a esos montos.",
  volveraPorConfirmar: "Quedará «Por confirmar» y no podrás generar el archivo hasta confirmarla.",
  autorSire: "SIRE",
  autorManual: "Agregada a mano",
  cerrar: "Cerrar",
} as const;

export type EstadoVistaVenta =
  | { estado: "sin_cambios" }
  | { estado: "calculando" }
  | { estado: "error"; error: ErrorEscrituraVentas }
  | { estado: "lista"; vista: VistaCorregirVentaRespuesta };

/**
 * Vista de la corrección. `cuerpo` `null` (sin cambios o datos a medias) → sin petición. La respuesta vale solo para la
 * versión y los montos con que se pidió: una que llega tarde se descarta.
 */
export function useVistaCorregirVenta(
  clienteId: string,
  periodo: string,
  venta: { id: string; version: number },
  cuerpo: VistaCorregirVenta | null,
): EstadoVistaVenta {
  const ruta = `${rutaDeVenta(clienteId, periodo, venta.id)}/corregir/vista`;
  const clave = cuerpo === null ? null : JSON.stringify([venta.version, cuerpo]);
  const [respuesta, setRespuesta] = useState<{ clave: string; r: ResultadoVentas<VistaCorregirVentaRespuesta> } | null>(null);

  useEffect(() => {
    if (clave === null) return;
    let vigente = true;
    const espera = setTimeout(() => {
      const [, body] = JSON.parse(clave) as [number, unknown];
      void pedirVentas(ruta, vistaCorregirVentaRespuestaSchema, { method: "POST", body }).then((r) => {
        if (vigente) setRespuesta({ clave, r });
      });
    }, ESPERA_VISTA_VENTA_MS);
    return () => {
      vigente = false;
      clearTimeout(espera);
    };
  }, [clave, ruta]);

  if (clave === null) return { estado: "sin_cambios" };
  if (respuesta === null || respuesta.clave !== clave) return { estado: "calculando" };
  return respuesta.r.ok ? { estado: "lista", vista: respuesta.r.datos } : { estado: "error", error: respuesta.r };
}

/** Spec 072: monto de una versión con el signo de la moneda en que está; solo se usa si alguna versión está en dólares. */
export const importeDeVersion = (monto: string, moneda: "PEN" | "USD"): string =>
  `${moneda === "USD" ? "US$" : "S/"} ${conMiles(monto)}`;

export const leerVersionesVenta = (clienteId: string, periodo: string, ventaId: string) =>
  pedirVentas(`${rutaDeVenta(clienteId, periodo, ventaId)}/versiones`, versionesVentaSchema);

/** `GET …/:ventaId/versiones` al abrir; `releer` las vuelve a pedir. `alFallar` avisa del rechazo del servidor. */
export function useVersionesVenta(
  clienteId: string,
  periodo: string,
  ventaId: string,
  alFallar: (status: number) => void,
): { datos: VersionesVenta | null; error: string | null; releer: () => void } {
  const [datos, setDatos] = useState<VersionesVenta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [intento, setIntento] = useState(0);
  const avisar = useRef(alFallar);
  useEffect(() => {
    avisar.current = alFallar;
  });

  useEffect(() => {
    let vigente = true;
    void leerVersionesVenta(clienteId, periodo, ventaId).then((r) => {
      if (!vigente) return;
      if (r.ok) {
        setDatos(r.datos);
        setError(null);
      } else if (r.status !== 401) {
        setError(r.mensaje);
        avisar.current(r.status);
      }
    });
    return () => {
      vigente = false;
    };
  }, [clienteId, periodo, ventaId, intento]);

  const releer = () => {
    setDatos(null);
    setIntento((n) => n + 1);
  };
  return { datos, error, releer };
}

/** De la venta devuelta al escribir basta con saber que es una venta: la pantalla recarga la grilla. */
const esquemaVentaEscrita = {
  safeParse(valor: unknown): { success: boolean; data?: { id: string } } {
    const id = (valor as { id?: unknown } | null)?.id;
    return typeof id === "string" && id !== "" ? { success: true, data: { id } } : { success: false };
  },
};

const escribir = (clienteId: string, periodo: string, ventaId: string, sufijo: string, body: unknown) =>
  pedirVentas(`${rutaDeVenta(clienteId, periodo, ventaId)}/${sufijo}`, esquemaVentaEscrita, { method: "POST", body });

/** `POST …/:ventaId/corregir` (`sire.clasificar`). */
export const guardarCorreccionVenta = (clienteId: string, periodo: string, ventaId: string, cuerpo: CorregirVenta) =>
  escribir(clienteId, periodo, ventaId, "corregir", cuerpo);

/** `POST …/:ventaId/cero` o `…/original` (`sire.clasificar`). */
export const cambiarVersionVenta = (
  clienteId: string,
  periodo: string,
  ventaId: string,
  accion: "cero" | "original",
  versionBase: number,
) => escribir(clienteId, periodo, ventaId, accion, { versionBase });
