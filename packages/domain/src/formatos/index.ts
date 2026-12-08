// API pública de formatos/ (plan 012, Contratos; 043). Las definiciones (oficiales y provisionales) son
// internas: se llega a ellas por REGISTRO_FORMATOS, REGISTRO_PROVISIONAL y seleccionarFormato.
export type {
  Libro,
  Codificacion,
  FinDeLinea,
  TipoCampo,
  CampoTxt,
  ComponentesNombre,
  NombresArchivo,
  FuncionNombre,
  FormatoTxt,
  CabeceraTxt,
  CodigoCampo,
  ErrorCampo,
  CodigoLibro,
  FormaNegativo,
  ModoCar,
} from "./tipos";
export * from "./errores";
export { RegistroFormatos, REGISTRO_FORMATOS, REGISTRO_PROVISIONAL, seleccionarFormato } from "./registro";
export { validarCampo } from "./campos";
export { validarNombreArchivo } from "./nombres";
export { generarTxt } from "./serializar";
export type { OpcionesGenerarTxt, ResultadoGenerarTxt } from "./serializar";
export { armarCar, emisorCar } from "./car";
