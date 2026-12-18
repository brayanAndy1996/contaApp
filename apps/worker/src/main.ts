import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { instalarManejadorRechazos } from './rechazos.js';

async function bootstrap() {
  // 046 T14-6: un rechazo sin manejar (p. ej. de Playwright tras caer un renderer) se registra y no tumba el proceso.
  instalarManejadorRechazos();
  const app = await NestFactory.createApplicationContext(AppModule);
  // useProcessExit: sale con código 0 tras el cierre (sin re-lanzar la señal; en Windows daba 1).
  app.enableShutdownHooks([], { useProcessExit: true });
}
await bootstrap();
