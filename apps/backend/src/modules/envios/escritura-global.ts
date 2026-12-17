import { Global, Module, type DynamicModule } from "@nestjs/common";
import type { ModoEscrituraSire } from "../../config/entorno.js";

/** Token del interruptor global de escritura ante SUNAT (spec 032, D-30): el `SIRE_ESCRITURA` del entorno del backend. */
export const ESCRITURA_SIRE_GLOBAL = Symbol("ESCRITURA_SIRE_GLOBAL");

/** `true` salvo con `SIRE_ESCRITURA=off` (ausente = off). El backend nunca habla con SUNAT: solo decide si ofrece y acepta el envío. */
export const escrituraGlobalEncendida = (modo: ModoEscrituraSire): boolean => modo !== "off";

/**
 * Interruptor global de la escritura (spec 032, D-30, R-4). Global: el envío (`preparar`/`confirmar`) y la lectura de la bandera
 * para la pantalla lo inyectan sin conocer el entorno. Se suma a la bandera del estudio (P-6): cualquiera de las dos apagada basta.
 */
@Global()
@Module({})
export class EscrituraGlobalModule {
  static registrar(modo: ModoEscrituraSire): DynamicModule {
    return {
      module: EscrituraGlobalModule,
      global: true,
      providers: [{ provide: ESCRITURA_SIRE_GLOBAL, useValue: escrituraGlobalEncendida(modo) }],
      exports: [ESCRITURA_SIRE_GLOBAL],
    };
  }
}
