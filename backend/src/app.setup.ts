import { ValidationError, ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { invalidRequest } from './common/errors';
import { ENV, Env } from './config/env';

/** HTTP-level configuration shared by the server and the tests. */
export function configureApp(app: NestExpressApplication): void {
  const env = app.get<Env>(ENV);
  app.set('trust proxy', env.trustProxyHops);
  app.use(helmet());
  app.useBodyParser('json', { limit: '10kb' });
  app.enableCors({ origin: env.corsOrigins, exposedHeaders: ['Idempotent-Replayed'] });
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      stopAtFirstError: true,
      exceptionFactory: (errors: ValidationError[]) =>
        invalidRequest(
          errors.flatMap((error) => Object.values(error.constraints ?? {})).join('; ') || 'Invalid request',
        ),
    }),
  );
  app.enableShutdownHooks();
}
