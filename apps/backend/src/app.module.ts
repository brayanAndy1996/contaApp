import { Module, type DynamicModule } from "@nestjs/common";
import type { StorageProvider } from "@contapp/storage";
import { NucleoModule, type DependenciasNucleo } from "./infra/nucleo.module.js";
import { AccesoModule } from "./modules/acceso/acceso.module.js";
import { AprendizajeModule } from "./modules/aprendizaje/aprendizaje.module.js";
import { ArchivosModule } from "./modules/archivos/archivos.module.js";
import { AuditoriaModule } from "./modules/auditoria/auditoria.module.js";
import { AuthModule } from "./modules/auth/auth.module.js";
import { BuzonModule } from "./modules/buzon/buzon.module.js";
import { ClientesModule } from "./modules/clientes/clientes.module.js";
import { ComprasModule } from "./modules/compras/compras.module.js";
import { CorreoModule } from "./modules/correo/correo.module.js";
import { CredencialesModule } from "./modules/credenciales/credenciales.module.js";
import { EscrituraGlobalModule } from "./modules/envios/escritura-global.js";
import { EnviosModule } from "./modules/envios/envios.module.js";
import type { ModoEscrituraSire } from "./config/entorno.js";
import { EstudioModule } from "./modules/estudio/estudio.module.js";
import { SaludModule } from "./modules/salud/salud.module.js";
import { GastosModule } from "./modules/gastos/gastos.module.js";
import { ImportacionModule } from "./modules/importacion/importacion.module.js";
import { NotificacionesModule } from "./modules/notificaciones/notificaciones.module.js";
import { PlanesModule } from "./modules/planes/planes.module.js";
import { PlataformaModule } from "./modules/plataforma/plataforma.module.js";
import { ProrrataModule } from "./modules/prorrata/prorrata.module.js";
import { RegistroModule } from "./modules/registro/registro.module.js";
import { ReglasModule } from "./modules/reglas/reglas.module.js";
import { StorageModule } from "./modules/storage/storage.module.js";
import type { OpcionesRedisTrabajos } from "./modules/trabajos/redis.js";
import { TrabajosModule } from "./modules/trabajos/trabajos.module.js";
import { VentasModule } from "./modules/ventas/ventas.module.js";

/** Dependencias de la raíz: las del núcleo, el Redis de trabajos (008) y el storage de XML (016). */
export interface DependenciasApp extends DependenciasNucleo {
  redis: OpcionesRedisTrabajos;
  storage: StorageProvider;
  /** Spec 032 (D-30): `SIRE_ESCRITURA` del entorno del backend. */
  escrituraSire: ModoEscrituraSire;
}

/** Raíz de la app: `crearApp` aporta las dependencias (BD, hasher, cola de correo, comunes, origen, Redis). */
@Module({})
export class AppModule {
  static registrar({ redis, storage, escrituraSire, ...dependencias }: DependenciasApp): DynamicModule {
    return {
      module: AppModule,
      imports: [
        NucleoModule.registrar(dependencias),
        AuthModule,
        // Spec 048: `GET /salud` (público, sin BD) para el healthcheck del contenedor.
        SaludModule,
        EstudioModule,
        AccesoModule,
        ClientesModule,
        CredencialesModule,
        ImportacionModule,
        PlanesModule,
        RegistroModule,
        PlataformaModule,
        // Antes que Ventas y Compras: sus `GET :ventaId` / `GET :compraId` capturarían `archivos` (spec 012b).
        ArchivosModule,
        // Spec 032: `…/{compras|ventas}/envios`; antes que Ventas y Compras por el mismo motivo (`GET :ventaId` / `GET :compraId`).
        EscrituraGlobalModule.registrar(escrituraSire),
        EnviosModule,
        VentasModule,
        ComprasModule,
        ReglasModule,
        // Spec 027: rutas bajo `/estudio/reglas-motor/gastos`, `/clientes/:clienteId/…/gastos` y `/plataforma/diccionario`. Van tras
        // `ReglasModule` (sus `PUT :codigo` son de un solo segmento) y tras `PlataformaModule`; ninguna choca con un `:id` anterior.
        GastosModule,
        AprendizajeModule,
        // Spec 023: rutas bajo `/clientes/:clienteId/buzon`; no chocan con ningún `:id` anterior.
        BuzonModule,
        // Spec 026: rutas bajo `/clientes/:clienteId/prorrata`; no chocan con ningún `:id` anterior.
        ProrrataModule,
        // Spec 017: rutas estáticas de `/notificaciones` y `/auditoria`; no chocan con ningún `:id` anterior.
        NotificacionesModule,
        AuditoriaModule,
        // Spec 028: `/cuenta/correo` y `/correo/baja`; rutas de dos segmentos que no chocan con ningún `:id` anterior.
        CorreoModule,
        TrabajosModule.registrar(redis),
        StorageModule.registrar(storage),
      ],
    };
  }
}
