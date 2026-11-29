import { MENSAJES_CATALOGO as M, type ProveedorGlobalDto } from "../../lib/catalogo";
import { Badge, Button, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui";
import { CABECERA, CELDA, FILA, MARCO_TABLA } from "../gastos/estilos";

// Tabla de proveedores del catálogo (spec 033, D-3): RUC, razón social, nota, marcas (solo las que tiene), estado y las
// acciones de la fila. La razón social y la nota vienen del servidor y se pintan como texto. A menos de 768 px cada fila es
// una tarjeta con su etiqueta de columna, sin scroll interior que esconda acciones.

export function CatalogoTabla({
  proveedores,
  ocupado,
  alEditar,
  alAlternar,
  alVerHistorial,
}: {
  proveedores: ProveedorGlobalDto[];
  ocupado: boolean;
  alEditar: (p: ProveedorGlobalDto) => void;
  alAlternar: (p: ProveedorGlobalDto) => void;
  alVerHistorial: (p: ProveedorGlobalDto) => void;
}) {
  if (proveedores.length === 0) return <p className="m-0 text-tinta-media">{M.sinProveedores}</p>;
  return (
    <div className={MARCO_TABLA}>
      <Table desplazable={false} role="table" aria-label={M.tituloCatalogo} className="max-md:block">
        <TableHeader role="rowgroup" className="max-md:sr-only">
          <TableRow role="row" className="hover:bg-transparent">
            <TableHead role="columnheader" scope="col" className={CABECERA}>{M.columnas.ruc}</TableHead>
            <TableHead role="columnheader" scope="col" className={CABECERA}>{M.columnas.razonSocial}</TableHead>
            <TableHead role="columnheader" scope="col" className={CABECERA}>{M.columnas.nota}</TableHead>
            <TableHead role="columnheader" scope="col" className={CABECERA}>{M.columnas.marcas}</TableHead>
            <TableHead role="columnheader" scope="col" className={CABECERA}>{M.columnas.estado}</TableHead>
            <TableHead role="columnheader" scope="col" className={CABECERA}>{M.columnas.acciones}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody role="rowgroup" className="max-md:block">
          {proveedores.map((p) => (
            <TableRow key={p.ruc} role="row" className={FILA}>
              <TableCell role="cell" data-etiqueta={M.columnas.ruc} className={`${CELDA} font-mono font-semibold`}>
                {p.ruc}
              </TableCell>
              <TableCell role="cell" data-etiqueta={M.columnas.razonSocial} className={CELDA}>
                {p.razonSocial ?? M.sinValor}
              </TableCell>
              <TableCell role="cell" data-etiqueta={M.columnas.nota} className={CELDA}>
                {p.nota ?? M.sinValor}
              </TableCell>
              <TableCell role="cell" data-etiqueta={M.columnas.marcas} className={CELDA}>
                <div className="flex min-w-0 flex-wrap gap-1">
                  {p.emisorIsc && <Badge>{M.marcaIsc}</Badge>}
                  {p.emisorIcbper && <Badge>{M.marcaIcbper}</Badge>}
                  {!p.emisorIsc && !p.emisorIcbper && M.sinValor}
                </div>
              </TableCell>
              <TableCell role="cell" data-etiqueta={M.columnas.estado} className={CELDA}>
                <Badge tono={p.activa ? "ok" : "neutro"}>{p.activa ? M.activa : M.inactiva}</Badge>
              </TableCell>
              <TableCell role="cell" data-etiqueta={M.columnas.acciones} className={CELDA}>
                <div className="flex min-w-0 flex-wrap gap-2">
                  <Button
                    variant="secundario"
                    size="sm"
                    disabled={ocupado}
                    aria-label={M.editar(p.ruc)}
                    onClick={() => alEditar(p)}
                    className="max-lg:h-11"
                  >
                    {M.textoEditar}
                  </Button>
                  <Button
                    variant="secundario"
                    size="sm"
                    disabled={ocupado}
                    aria-label={p.activa ? M.desactivar(p.ruc) : M.activar(p.ruc)}
                    onClick={() => alAlternar(p)}
                    className="max-lg:h-11"
                  >
                    {p.activa ? M.textoDesactivar : M.textoActivar}
                  </Button>
                  <Button
                    variant="secundario"
                    size="sm"
                    disabled={ocupado}
                    aria-label={M.verHistorial(p.ruc)}
                    onClick={() => alVerHistorial(p)}
                    className="max-lg:h-11"
                  >
                    {M.textoHistorial}
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
