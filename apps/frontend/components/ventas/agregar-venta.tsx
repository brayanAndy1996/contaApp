"use client";

import { COLUMNAS_VENTA_OPCIONALES, ventaAgregarSchema, type VentaAgregarInput } from "@contapp/shared";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { MENSAJES } from "../../lib/acceso";
import { MENSAJES_ALTA_SOLES as A, useVistaSolesVenta } from "../../lib/alta-soles";
import { iguales } from "../../lib/montos-compras";
import {
  COLUMNAS_MONTO_VENTA,
  COMPONENTES_FIJOS_VENTA,
  COMPONENTES_VENTA,
  MENSAJES_VENTAS as M,
  agregarVenta,
  mensajeDeErrorVentas,
  type ColumnaMontoVenta,
} from "../../lib/ventas";
import {
  MENSAJES_DATOS_SUNAT as D,
  armarAlta,
  exigeNombreCliente,
  valoresDesde,
  type CampoDatos,
  type ValoresDatosSunat,
} from "../../lib/datos-sunat";
import { AltaEnSoles } from "../compras/alta-en-soles";
import { SeccionDatosSunat } from "../datos-sunat/seccion-datos-sunat";
import { Alert, Button, Input, Label, Select } from "../ui";
import type { SaltoElegido } from "./correlatividad-ventas";
import { GrupoOpcionales } from "./grupo-opcionales";

// Formulario «Agregar venta» (spec 013, D9; RF-055, CA-8). Valida la forma con `ventaAgregarSchema` de shared
// y envía los montos como cadenas. NO suma ni compara montos: si el total no cuadra o la clave se repite,
// lo decide el servidor (400 y 409). Spec 072 (R-7): en USD se escriben los dólares y se ven los soles que convierte
// el servidor; sin esa vista al día no se guarda.

type Campo =
  | "tipo"
  | "serie"
  | "numero"
  | "fecha"
  | "moneda"
  | "tipoCambio"
  | "tipoDoc"
  | "documento"
  | ColumnaMontoVenta;

type Valores = Record<Campo, string>;

/** Los de siempre y el total; los de exportación, IVAP y descuentos van en su grupo. */
const MONTOS = [...COMPONENTES_FIJOS_VENTA, "total"] as const;

const CERO = "0.00";

/** Campos que se escriben en mono (D7): serie, número y documento de la contraparte. */
const CON_MONO: ReadonlySet<Campo> = new Set<Campo>([
  "serie",
  "numero",
  "documento",
]);

/** Parte de los datos de SOL (spec 035, D-7): los opcionales ausentes quedan vacíos; manda sobre el salto. */
function desdePrellenado(p: VentaAgregarInput): Valores {
  return {
    tipo: p.tipo,
    serie: p.serie,
    numero: p.numero,
    fecha: p.fechaEmision,
    moneda: p.moneda,
    tipoCambio: p.tipoCambio ?? "",
    tipoDoc: p.tipoDocContraparte ?? "",
    documento: p.docContraparte,
    baseGravada: p.baseGravada,
    igv: p.igv,
    exonerada: p.exonerada,
    inafecta: p.inafecta,
    isc: p.isc,
    icbper: p.icbper,
    otros: p.otros,
    total: p.total,
    exportacion: p.exportacion ?? CERO,
    descuentoBase: p.descuentoBase ?? CERO,
    descuentoIgv: p.descuentoIgv ?? CERO,
    baseIvap: p.baseIvap ?? CERO,
    ivap: p.ivap ?? CERO,
  };
}

function inicial(
  salto: SaltoElegido | null,
  prellenado?: VentaAgregarInput,
): Valores {
  if (prellenado) return desdePrellenado(prellenado);
  const ceros = Object.fromEntries(COLUMNAS_MONTO_VENTA.map((c) => [c, CERO])) as Record<ColumnaMontoVenta, string>;
  return {
    ...ceros,
    tipo: salto?.tipo ?? "",
    serie: salto?.serie ?? "",
    numero: salto ? String(salto.desde) : "",
    fecha: "",
    moneda: "PEN",
    tipoCambio: "",
    tipoDoc: "",
    documento: "-",
  };
}

/**
 * Arma el cuerpo del POST con las cadenas escritas; lo no aplicable (tipo de cambio en PEN, tipo de documento vacío) no
 * viaja, ni un monto opcional que quedó en 0.00 (060a: ausente = 0.00). Uno vacío o ilegible viaja para que se rechace.
 */
function cuerpoDe(v: Valores): Record<string, unknown> {
  const t = (c: Campo) => v[c].trim();
  return {
    tipo: t("tipo"),
    serie: t("serie"),
    numero: t("numero"),
    fechaEmision: t("fecha"),
    moneda: v.moneda,
    ...(v.moneda === "USD" ? { tipoCambio: t("tipoCambio") } : {}),
    ...(t("tipoDoc") !== "" ? { tipoDocContraparte: t("tipoDoc") } : {}),
    docContraparte: t("documento"),
    baseGravada: t("baseGravada"),
    igv: t("igv"),
    exonerada: t("exonerada"),
    inafecta: t("inafecta"),
    isc: t("isc"),
    icbper: t("icbper"),
    otros: t("otros"),
    total: t("total"),
    ...Object.fromEntries(
      COLUMNAS_VENTA_OPCIONALES.filter((c) => !iguales(t(c), CERO)).map((c) => [c, t(c)]),
    ),
  };
}

export function AgregarVenta({
  clienteId,
  periodo,
  salto,
  prellenado,
  alAgregar,
  alCancelar,
  alFallar,
}: {
  clienteId: string;
  periodo: string;
  /** El salto desde el que se abrió; `null` para la venta manual sin datos previos. */
  salto: SaltoElegido | null;
  /** Datos de partida desde un emitido de SOL (spec 035, D-7); si vienen, mandan sobre `salto`. */
  prellenado?: VentaAgregarInput;
  /** Se llama tras el 201, para que la pantalla recargue grilla, resumen y correlatividad. */
  alAgregar: () => void;
  alCancelar: () => void;
  /** El servidor rechazó el alta: la pantalla vuelve a pedir lo que muestra; el formulario sigue abierto. */
  alFallar?: (status: number) => void;
}) {
  const [valores, setValores] = useState<Valores>(() =>
    inicial(salto, prellenado),
  );
  const [grupoAbierto, setGrupoAbierto] = useState(() =>
    COLUMNAS_VENTA_OPCIONALES.some((c) => !iguales(valores[c], CERO)),
  );
  const [datosSunat, setDatosSunat] = useState<ValoresDatosSunat>(() => valoresDesde(prellenado?.datosOficiales));
  const [error, setError] = useState<string | null>(null);
  const [errorNombre, setErrorNombre] = useState<string | undefined>(undefined);
  const [ocupado, setOcupado] = useState(false);
  const primero = useRef<HTMLInputElement>(null);

  useEffect(() => {
    primero.current?.focus();
  }, []);

  const poner = (campo: Campo) => (valor: string) =>
    setValores((previos) => ({ ...previos, [campo]: valor }));
  const ponerDato = (campo: CampoDatos, valor: string) => {
    setDatosSunat((previos) => ({ ...previos, [campo]: valor }));
    if (campo === "nombreContraparte") setErrorNombre(undefined);
  };
  const enDolares = valores.moneda === "USD";
  const cuerpo = cuerpoDe(valores);
  const soles = useVistaSolesVenta(
    clienteId,
    periodo,
    enDolares
      ? {
          tipoCambio: valores.tipoCambio,
          // Los componentes que viajan en el alta; el total en soles lo calcula el servidor.
          montos: Object.fromEntries(COMPONENTES_VENTA.flatMap((c) => (c in cuerpo ? [[c, cuerpo[c]]] : []))),
        }
      : null,
  );
  // Con datos incompletos el botón queda activo para que al pulsarlo se explique qué falta.
  const esperaSoles = enDolares && (soles.estado === "calculando" || soles.estado === "error");
  // El umbral de S/ 700.00 se mira sobre el total en soles; hasta tenerlo, una boleta en USD no se marca.
  const enSoles = soles.estado === "lista" ? soles.montos : null;
  const nombreObligatorio = enDolares
    ? enSoles
      ? exigeNombreCliente(valores.tipo, "PEN", enSoles.total, enSoles.exportacion)
      : exigeNombreCliente(valores.tipo, "USD", valores.total, valores.exportacion)
    : exigeNombreCliente(valores.tipo, "PEN", valores.total, valores.exportacion);
  // Notas de crédito: sus montos van en negativo.
  const llevaSigno = ["07", "87"].includes(valores.tipo.trim());

  async function enviar(evento: FormEvent<HTMLFormElement>): Promise<void> {
    evento.preventDefault();
    if (ocupado) return;
    // Spec 043: «Datos para SUNAT» solo con los campos que pide el tipo; el nombre del cliente se marca obligatorio en facturas y boletas de S/ 700.00 o más; no bloquea el alta (el previo del archivo lo exige, CA-5).
    const oficiales = armarAlta("ventas", valores.tipo, datosSunat);
    if (!oficiales.ok) {
      // Misma regla del nombre que la edición (esquema de shared): el error va junto al campo.
      const soloNombre = oficiales.campos?.length === 1 && oficiales.campos[0] === "nombreContraparte";
      setErrorNombre(oficiales.campos?.includes("nombreContraparte") ? D.nombreClienteInvalido : undefined);
      setError(soloNombre ? null : oficiales.mensaje);
      return;
    }
    setErrorNombre(undefined);
    if (enDolares && valores.tipoCambio.trim() === "") {
      setError(M.tipoCambioObligatorio);
      return;
    }
    const analisis = ventaAgregarSchema.safeParse({
      ...cuerpo,
      ...(oficiales.datos !== undefined ? { datosOficiales: oficiales.datos } : {}),
    });
    if (!analisis.success) {
      setError(M.datosInvalidos);
      return;
    }
    if (enDolares && soles.estado !== "lista") {
      setError(A.espera);
      return;
    }
    const datos: VentaAgregarInput = analisis.data;
    setError(null);
    setOcupado(true);
    try {
      const r = await agregarVenta(clienteId, periodo, datos);
      if (r.ok) {
        alAgregar();
        return;
      }
      setError(mensajeDeErrorVentas(r.status, r.datos, M.datosInvalidos));
      alFallar?.(r.status);
    } catch {
      setError(MENSAJES.errorGeneral);
    }
    setOcupado(false);
  }

  const texto = (
    campo: Campo,
    opciones: {
      ancho?: string;
      modo?: "numeric" | "decimal";
      ref?: boolean;
      /** Monto negativo: el teclado decimal de muchos celulares no trae el signo «-». */
      conSigno?: boolean;
    } = {},
  ) => (
    <Label>
      {M.campos[campo]}
      <Input
        ref={opciones.ref ? primero : undefined}
        type="text"
        inputMode={opciones.conSigno ? "text" : opciones.modo}
        autoComplete="off"
        value={valores[campo]}
        onChange={(e) => poner(campo)(e.target.value)}
        className={`font-normal max-lg:h-11 ${opciones.ancho ?? ""} ${opciones.modo === "decimal" ? "cifra" : ""} ${CON_MONO.has(campo) ? "font-mono" : ""}`}
      />
    </Label>
  );

  return (
    <form
      aria-label={M.formularioAgregar}
      onSubmit={(e) => void enviar(e)}
      noValidate
      className="flex w-full max-w-3xl flex-col gap-4 rounded-tarjeta border border-linea bg-hoja p-5 shadow-tarjeta"
    >
      <h3 className="m-0 font-titulo text-base font-bold text-tinta">
        {M.formularioAgregar}
      </h3>
      <div className="flex flex-wrap gap-3">
        {texto("tipo", { ancho: "w-20", modo: "numeric", ref: true })}
        {texto("serie", { ancho: "w-28" })}
        {texto("numero", { ancho: "w-40", modo: "numeric" })}
        <Label>
          {M.campos.fecha}
          <Input
            type="date"
            value={valores.fecha}
            onChange={(e) => poner("fecha")(e.target.value)}
            className="w-44 font-normal max-lg:h-11"
          />
        </Label>
        <Label>
          {M.campos.moneda}
          <Select
            value={valores.moneda}
            onChange={(e) => poner("moneda")(e.target.value)}
            className="w-28 font-normal max-lg:h-11"
          >
            <option value="PEN">PEN</option>
            <option value="USD">USD</option>
          </Select>
        </Label>
        {valores.moneda === "USD" &&
          texto("tipoCambio", { ancho: "w-32", modo: "decimal" })}
      </div>
      <div className="flex flex-wrap gap-3">
        {texto("tipoDoc", { ancho: "w-20" })}
        {texto("documento", { ancho: "w-48" })}
      </div>
      {enDolares && <p className="m-0 text-sm text-tinta-media">{A.escribeEnDolares}</p>}
      <div className="flex flex-wrap gap-3">
        {MONTOS.map((m) => (
          <span key={m}>{texto(m, { ancho: "w-32", modo: "decimal", conSigno: llevaSigno })}</span>
        ))}
      </div>
      <GrupoOpcionales abierto={grupoAbierto} alAlternar={() => setGrupoAbierto(!grupoAbierto)}>
        <div className="flex flex-wrap gap-3">
          {COLUMNAS_VENTA_OPCIONALES.map((m) => (
            <span key={m}>
              {texto(m, { ancho: "w-32", modo: "decimal", conSigno: llevaSigno || m === "descuentoBase" || m === "descuentoIgv" })}
            </span>
          ))}
        </div>
      </GrupoOpcionales>
      {enDolares && (
        <AltaEnSoles
          vista={soles}
          columnas={COMPONENTES_VENTA.map((c) => [c, M.campos[c]] as const)}
          alReintentar={soles.reintentar}
        />
      )}
      <SeccionDatosSunat
        libro="ventas"
        tipo={valores.tipo}
        valores={datosSunat}
        alCambiar={ponerDato}
        nombreObligatorio={nombreObligatorio}
        errorNombre={errorNombre}
      />
      {error && <Alert tono="error">{error}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={ocupado || esperaSoles} className="max-lg:h-11">
          {M.agregar}
        </Button>
        <Button
          type="button"
          variant="secundario"
          onClick={alCancelar}
          disabled={ocupado}
          className="max-lg:h-11"
        >
          {M.cancelar}
        </Button>
      </div>
    </form>
  );
}
