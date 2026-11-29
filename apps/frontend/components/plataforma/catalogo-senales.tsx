import { MENSAJES_CATALOGO as M, type SenalCatalogoDto } from "../../lib/catalogo";
import { Button, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui";
import { CABECERA, CELDA, FILA, MARCO_TABLA } from "../gastos/estilos";

// Señales del catálogo (spec 033, D-4): una fila por celda {RUC, señal, n} que el servidor devuelve con k-anonimidad.
// No hay más datos de los estudios. «Marcar» solo prellena el formulario: la decisión y el guardado son del super-admin.

export function CatalogoSenales({
  senales,
  ocupado,
  alMarcar,
}: {
  senales: SenalCatalogoDto[];
  ocupado: boolean;
  alMarcar: (s: SenalCatalogoDto) => void;
}) {
  if (senales.length === 0) return <p className="m-0 text-tinta-media">{M.sinSenales}</p>;
  return (
    <div className={MARCO_TABLA}>
      <Table desplazable={false} role="table" aria-label={M.tituloSenales} className="max-md:block">
        <TableHeader role="rowgroup" className="max-md:sr-only">
          <TableRow role="row" className="hover:bg-transparent">
            <TableHead role="columnheader" scope="col" className={CABECERA}>{M.columnas.ruc}</TableHead>
            <TableHead role="columnheader" scope="col" className={CABECERA}>{M.columnas.senal}</TableHead>
            <TableHead role="columnheader" scope="col" className={CABECERA}>{M.columnas.estudios}</TableHead>
            <TableHead role="columnheader" scope="col" className={CABECERA}>{M.columnas.acciones}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody role="rowgroup" className="max-md:block">
          {senales.map((s) => (
            <TableRow key={`${s.ruc}:${s.senal}`} role="row" className={FILA}>
              <TableCell role="cell" data-etiqueta={M.columnas.ruc} className={`${CELDA} font-mono font-semibold`}>
                {s.ruc}
              </TableCell>
              <TableCell role="cell" data-etiqueta={M.columnas.senal} className={CELDA}>
                {s.senal}
              </TableCell>
              <TableCell role="cell" data-etiqueta={M.columnas.estudios} className={CELDA}>
                {s.n}
              </TableCell>
              <TableCell role="cell" data-etiqueta={M.columnas.acciones} className={CELDA}>
                <Button
                  variant="secundario"
                  size="sm"
                  disabled={ocupado}
                  aria-label={M.marcar(s.ruc, s.senal)}
                  onClick={() => alMarcar(s)}
                  className="max-lg:h-11"
                >
                  {M.textoMarcar}
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
