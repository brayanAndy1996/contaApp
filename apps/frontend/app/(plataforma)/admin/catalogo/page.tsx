"use client";

import Link from "next/link";
import { CatalogoPantalla } from "../../../../components/plataforma/catalogo-pantalla";
import { Button, EncabezadoPagina } from "../../../../components/ui";
import { MENSAJES } from "../../../../lib/acceso";
import { MENSAJES_CATALOGO as M } from "../../../../lib/catalogo";
import { useAccesoPlataforma } from "../../../../lib/plataforma";

// Catálogo global de proveedores (spec 033, D-3, D-4, D-8): pantalla del super-admin de plataforma. Sin acceso (403 de
// /plataforma/yo) solo se muestra el aviso: ni formulario, ni datos, ni acciones. El servidor valida cada cambio.

export default function AdminCatalogo() {
  const acceso = useAccesoPlataforma();

  if (acceso === undefined) return <main className="p-4 text-tinta-suave sm:p-6">{M.cargando}</main>;
  if (acceso !== "admin") {
    return (
      <main className="p-4 sm:p-6">
        <p className="m-0 text-tinta-media">{acceso === "sin_permiso" ? MENSAJES.sinPermiso : MENSAJES.errorGeneral}</p>
      </main>
    );
  }

  return (
    <main className="flex min-w-0 flex-col gap-6 p-4 sm:p-6">
      <EncabezadoPagina
        titulo={M.tituloPagina}
        acciones={
          <nav>
            <Button asChild variant="secundario" className="max-lg:h-11">
              <Link href="/admin">{M.enlaceEstudios}</Link>
            </Button>
          </nav>
        }
      />
      <CatalogoPantalla />
    </main>
  );
}
