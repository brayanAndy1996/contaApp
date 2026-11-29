"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { MENSAJES } from "../../lib/acceso";
import {
  FORMULARIO_PROVEEDOR_VACIO,
  MENSAJES_CATALOGO as M,
  agregarProveedor,
  cuerpoDeProveedor,
  editarProveedor,
  formularioDe,
  formularioDeSenal,
  leerCatalogo,
  leerHistorialProveedor,
  leerSenales,
  validarAlta,
  validarEdicion,
  type FormularioProveedor,
  type HistorialCatalogoDto,
  type ProveedorGlobalDto,
  type SenalCatalogoDto,
} from "../../lib/catalogo";
import { Alert, Button, Card, Input, Label } from "../ui";
import { CatalogoFormulario } from "./catalogo-formulario";
import { CatalogoHistorial } from "./catalogo-historial";
import { CatalogoSenales } from "./catalogo-senales";
import { CatalogoTabla } from "./catalogo-tabla";

// Catálogo global de proveedores del super-admin (spec 033, D-3, D-4, D-8): lista con búsqueda, alta, edición, activar o
// desactivar, historial por proveedor y señales de los estudios. Sin estudio activo (la sesión no trae `X-Estudio`). Cada
// cambio manda el reemplazo completo con la versión de la fila (compare-and-set): un 409 `version_cambiada` vuelve a leer.
// El servidor valida y decide; aquí solo se comprueba el formulario con las mismas reglas de shared.

type Resultado = { ok: boolean; status: number; codigo?: string; mensaje?: string };

export function CatalogoPantalla() {
  const [proveedores, setProveedores] = useState<ProveedorGlobalDto[] | null>(null);
  const [senales, setSenales] = useState<SenalCatalogoDto[] | null>(null);
  const [historial, setHistorial] = useState<{ ruc: string; items: HistorialCatalogoDto[] } | null>(null);
  const [busqueda, setBusqueda] = useState("");
  const [valores, setValores] = useState<FormularioProveedor>(FORMULARIO_PROVEEDOR_VACIO);
  const [editando, setEditando] = useState<ProveedorGlobalDto | null>(null);
  const [enfocar, setEnfocar] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const enCurso = useRef(false);
  const busquedaVigente = useRef("");

  /** Lista (con la búsqueda vigente) y señales. Los fallos de lectura se avisan; lo ya mostrado se conserva. */
  const cargar = useCallback(async (texto?: string) => {
    if (texto !== undefined) busquedaVigente.current = texto;
    try {
      const [c, s] = await Promise.all([leerCatalogo(busquedaVigente.current), leerSenales()]);
      if (c.ok) setProveedores(c.datos);
      else if (c.status !== 401) setError(c.mensaje);
      if (s.ok) setSenales(s.datos);
      else if (s.status !== 401) setError(s.mensaje);
    } catch {
      setError(MENSAJES.errorGeneral);
    }
  }, []);

  useEffect(() => {
    void cargar("");
  }, [cargar]);

  /** Una escritura: espera al servidor, avisa y vuelve a leer. Un 409 `version_cambiada` también relee. */
  async function escribir(
    llamada: () => Promise<Resultado>,
    exito: string,
    alExito: () => void,
    alConflicto?: () => void,
  ): Promise<void> {
    if (enCurso.current) return;
    enCurso.current = true;
    setOcupado(true);
    setError(null);
    setAviso(null);
    try {
      const r = await llamada();
      if (r.ok) {
        setAviso(exito);
        alExito();
        await cargar();
      } else if (r.status !== 401) {
        setError(r.mensaje ?? MENSAJES.errorGeneral);
        if (r.codigo === "version_cambiada") {
          alConflicto?.();
          await cargar();
        }
      }
    } catch {
      setError(MENSAJES.errorGeneral);
    } finally {
      enCurso.current = false;
      setOcupado(false);
    }
  }

  function salirDeEdicion(): void {
    setEditando(null);
    setValores(FORMULARIO_PROVEEDOR_VACIO);
  }

  function cancelar(): void {
    setError(null);
    setAviso(null);
    salirDeEdicion();
  }

  function editar(p: ProveedorGlobalDto): void {
    setError(null);
    setAviso(null);
    setEditando(p);
    setValores(formularioDe(p));
    setEnfocar((n) => n + 1);
  }

  function marcar(s: SenalCatalogoDto): void {
    setError(null);
    setAviso(null);
    setEditando(null);
    setValores(formularioDeSenal(s));
    setEnfocar((n) => n + 1);
  }

  function enviar(): void {
    if (editando !== null) {
      const v = validarEdicion(valores, editando.activa, editando.version);
      if (!v.ok) {
        setAviso(null);
        setError(v.error);
        return;
      }
      void escribir(() => editarProveedor(editando.ruc, v.cuerpo), M.guardado, salirDeEdicion, salirDeEdicion);
      return;
    }
    const v = validarAlta(valores);
    if (!v.ok) {
      setAviso(null);
      setError(v.error);
      return;
    }
    void escribir(() => agregarProveedor(v.cuerpo), M.agregado, () => setValores(FORMULARIO_PROVEEDOR_VACIO));
  }

  function alternar(p: ProveedorGlobalDto): void {
    void escribir(
      () => editarProveedor(p.ruc, cuerpoDeProveedor(p, !p.activa)),
      M.guardado,
      () => {
        if (editando?.ruc === p.ruc) salirDeEdicion();
      },
      () => {
        if (editando?.ruc === p.ruc) salirDeEdicion();
      },
    );
  }

  async function verHistorial(p: ProveedorGlobalDto): Promise<void> {
    setError(null);
    try {
      const r = await leerHistorialProveedor(p.ruc);
      if (r.ok) setHistorial({ ruc: p.ruc, items: r.datos });
      else if (r.status !== 401) setError(r.mensaje);
    } catch {
      setError(MENSAJES.errorGeneral);
    }
  }

  function buscar(e: FormEvent<HTMLFormElement>): void {
    e.preventDefault();
    setError(null);
    void cargar(busqueda.trim());
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {error && <Alert tono="error">{error}</Alert>}
      {aviso && <Alert tono="ok">{aviso}</Alert>}

      <Card className="gap-3 p-4 sm:p-6">
        <h2 className="m-0 font-titulo text-lg font-bold text-tinta">{M.tituloCatalogo}</h2>
        <form onSubmit={buscar} role="search" className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-end">
          <div className="flex min-w-0 flex-col gap-1.5 sm:max-w-sm sm:flex-1">
            <Label htmlFor="catalogo-busqueda">{M.campoBusqueda}</Label>
            <Input
              id="catalogo-busqueda"
              type="search"
              autoComplete="off"
              maxLength={200}
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              className="max-lg:h-11"
            />
          </div>
          <div>
            <Button type="submit" variant="secundario" className="max-lg:h-11">
              {M.buscar}
            </Button>
          </div>
        </form>
        {proveedores !== null && (
          <CatalogoTabla
            proveedores={proveedores}
            ocupado={ocupado}
            alEditar={editar}
            alAlternar={alternar}
            alVerHistorial={(p) => void verHistorial(p)}
          />
        )}
      </Card>

      <CatalogoFormulario
        valores={valores}
        alCambiar={setValores}
        editando={editando !== null}
        ocupado={ocupado}
        enfocar={enfocar}
        alEnviar={enviar}
        alCancelar={cancelar}
      />

      {historial !== null && (
        <Card className="gap-3 p-4 sm:p-6">
          <h2 className="m-0 font-titulo text-lg font-bold text-tinta">
            {M.tituloHistorial} <span className="font-mono">{historial.ruc}</span>
          </h2>
          <CatalogoHistorial items={historial.items} />
        </Card>
      )}

      <Card className="gap-3 p-4 sm:p-6">
        <h2 className="m-0 font-titulo text-lg font-bold text-tinta">{M.tituloSenales}</h2>
        <p className="m-0 text-sm text-tinta-suave">{M.introSenales}</p>
        {senales !== null && <CatalogoSenales senales={senales} ocupado={ocupado} alMarcar={marcar} />}
      </Card>
    </div>
  );
}
