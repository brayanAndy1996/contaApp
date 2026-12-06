"use client";

import { useId } from "react";
import {
  MENSAJES_DATOS_SUNAT as M,
  camposVisibles,
  pideCodigoDam,
  type CampoDatos,
  type LibroDatos,
  type ValoresDatosSunat,
} from "../../lib/datos-sunat";
import { cn } from "../../lib/utils";
import { Input, Label } from "../ui";

// Sección «Datos para SUNAT» (spec 043, T6; R-4). Controlada: el formulario dueño guarda los valores y los arma con `lib/datos-sunat.ts`
// (esquemas zod de shared). Muestra solo los campos que el tipo de comprobante pide; ocultar no valida: el servidor prevalida (CA-5).
// El CAR es de solo lectura (lo trae la propuesta del SIRE). Todo es texto: ninguna cifra se calcula aquí.

export function SeccionDatosSunat({
  libro,
  tipo,
  valores,
  alCambiar,
  car,
  mostrarCar = false,
  nombreObligatorio = false,
  errorNombre,
  deshabilitado = false,
}: {
  libro: LibroDatos;
  /** Tipo de comprobante tal como está en el formulario. */
  tipo: string;
  valores: ValoresDatosSunat;
  alCambiar: (campo: CampoDatos, valor: string) => void;
  /** Compras: CAR de la versión vigente, solo lectura; `undefined` si la compra no lo tiene. */
  car?: string;
  /** Compras: muestra la línea del CAR (solo en la edición). */
  mostrarCar?: boolean;
  /** Ventas: el formato exige el nombre del cliente en este comprobante (se marca como obligatorio). */
  nombreObligatorio?: boolean;
  /** Ventas: el nombre escrito no pasó el esquema de shared; se muestra junto al campo. */
  errorNombre?: string;
  deshabilitado?: boolean;
}) {
  const id = useId();
  const v = camposVisibles(libro, tipo);
  const pideDam = v.modificado && pideCodigoDam(libro, valores.modTipo);
  const hayCampos = v.vencimiento || v.modificado || v.damAnio || v.nombreCliente || (mostrarCar && v.car);
  if (!hayCampos) return null;

  const fecha = (campo: CampoDatos) => (
    <Label>
      {M.campos[campo as keyof typeof M.campos]}
      <Input
        type="date"
        value={valores[campo]}
        disabled={deshabilitado}
        onChange={(e) => alCambiar(campo, e.target.value)}
        className="w-44 font-normal max-lg:h-11"
      />
    </Label>
  );
  const texto = (campo: CampoDatos, ancho: string, extra?: { modo?: "numeric"; mono?: boolean; maxLength?: number }) => (
    <Label>
      {M.campos[campo as keyof typeof M.campos]}
      <Input
        type="text"
        inputMode={extra?.modo}
        autoComplete="off"
        maxLength={extra?.maxLength}
        value={valores[campo]}
        disabled={deshabilitado}
        onChange={(e) => alCambiar(campo, e.target.value)}
        className={cn("font-normal max-lg:h-11", ancho, extra?.mono && "font-mono")}
      />
    </Label>
  );

  return (
    <fieldset
      aria-label={M.titulo}
      className="m-0 flex min-w-0 flex-col gap-3 rounded-control border border-linea bg-hoja-alterna p-3"
    >
      <legend className="px-1 font-titulo text-sm font-bold text-tinta">{M.titulo}</legend>
      <p className="m-0 text-xs text-tinta-suave">{M.ayuda}</p>

      {mostrarCar && v.car && (
        <div className="flex flex-col gap-1">
          <span id={`${id}-car`} className="text-[13px] font-semibold text-tinta-media">
            {M.campos.car}
          </span>
          <output aria-labelledby={`${id}-car`} className="font-mono text-sm text-tinta">
            {car ?? M.sinCar}
          </output>
          <span className="text-xs text-tinta-suave">{M.carSoloLectura}</span>
        </div>
      )}

      {(v.vencimiento || v.damAnio) && (
        <div className="flex flex-wrap gap-3">
          {v.vencimiento && fecha("fechaVencimiento")}
          {v.damAnio && texto("damAnio", "w-28 font-mono", { modo: "numeric", mono: true, maxLength: 4 })}
        </div>
      )}

      {v.modificado && (
        <div role="group" aria-label={M.tituloDocumentoModificado} className="flex flex-col gap-2">
          <span className="text-[13px] font-semibold text-tinta-media">{M.tituloDocumentoModificado}</span>
          <div className="flex flex-wrap gap-3">
            {fecha("modFecha")}
            {texto("modTipo", "w-20", { modo: "numeric", maxLength: 2 })}
            {texto("modSerie", "w-28", { mono: true, maxLength: 20 })}
            {texto("modNumero", "w-40", { mono: true, maxLength: 20 })}
            {pideDam && texto("modDam", "w-24", { modo: "numeric", mono: true, maxLength: 3 })}
          </div>
        </div>
      )}

      {v.nombreCliente && (
        <div className="flex flex-col gap-1">
          <Label>
            {M.campos.nombreContraparte}
            {nombreObligatorio ? " *" : ""}
            <Input
              type="text"
              autoComplete="off"
              maxLength={200}
              value={valores.nombreContraparte}
              disabled={deshabilitado}
              aria-required={nombreObligatorio}
              aria-invalid={errorNombre !== undefined}
              aria-describedby={errorNombre !== undefined ? `${id}-nombre-error ${id}-nombre` : `${id}-nombre`}
              onChange={(e) => alCambiar("nombreContraparte", e.target.value)}
              className="w-full font-normal max-lg:h-11 sm:w-96"
            />
          </Label>
          <span
            id={`${id}-nombre`}
            className={cn("text-xs", nombreObligatorio && valores.nombreContraparte.trim() === "" ? "font-semibold text-aviso" : "text-tinta-suave")}
          >
            {nombreObligatorio && valores.nombreContraparte.trim() === "" ? M.nombreClienteFaltante : M.nombreClienteObligatorio}
          </span>
          {errorNombre !== undefined && (
            <span id={`${id}-nombre-error`} role="alert" className="text-xs font-semibold text-error">
              {errorNombre}
            </span>
          )}
        </div>
      )}
    </fieldset>
  );
}
