// Punto de entrada del script `pvsire:sintetico` (spec 043, T9). Solo uso local: lo ejecuta una persona, no un CI.
// Imprime la ruta de cada ZIP y su SHA-256. Nunca imprime el RUC ni datos de las filas.
import { SinteticoInvalidoError, generarSintetico, leerArgumentos } from "./generar-sintetico.js";

try {
  const zips = generarSintetico(leerArgumentos(process.argv.slice(2)));
  for (const z of zips) {
    console.log(`${z.carpeta}  ${z.ruta}\n  sha256 ${z.sha256}  (${z.lineas} líneas)`);
  }
} catch (error) {
  if (error instanceof SinteticoInvalidoError) {
    console.error(`${error.codigo}: ${error.message}`);
    process.exitCode = 1;
  } else {
    throw error;
  }
}
