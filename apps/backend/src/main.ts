import 'reflect-metadata';
import { loadWorkspaceEnv } from './config/load-env.js';
loadWorkspaceEnv();
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { AppModule } from './app.module.js';
import { GlobalHttpExceptionFilter } from './common/filters/http-exception.filter.js';
import { getEnv } from './config/env.js';
import { bootstrapCoreData } from './db/bootstrap.js';
import { DatabaseService } from './db/database.service.js';
import { runSqlMigrations } from './db/migrations.js';

/** Start the API after database setup and keep local development private. */
async function bootstrap(): Promise<void> {
  const env = getEnv();

  if (env.NODE_ENV === 'production') {
    if (
      env.JWT_ACCESS_SECRET.includes('dev_only_') ||
      env.JWT_REFRESH_SECRET.includes('dev_only_')
    ) {
      throw new Error(
        'Refusing to start in production with default dev JWT secrets. Set JWT_ACCESS_SECRET and JWT_REFRESH_SECRET.',
      );
    }
    if (env.INITIAL_ADMIN_PASSWORD === 'ChangeMe@12345') {
      throw new Error(
        'Refusing to start in production with default INITIAL_ADMIN_PASSWORD.',
      );
    }
  }

  const corsOrigins = env.CORS_ORIGIN.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (env.NODE_ENV === 'production' && corsOrigins.includes('*')) {
    throw new Error('Wildcard CORS_ORIGIN (*) is forbidden in production.');
  }

  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // Trust Render / reverse-proxy hop so req.ip and rate limits target the real client IP
  app.set('trust proxy', env.NODE_ENV === 'production' ? 1 : false);
  app.disable('x-powered-by');
  app.useBodyParser('json', { limit: '2mb' });

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      frameguard: { action: 'deny' },
      noSniff: true,
      referrerPolicy: { policy: 'no-referrer' },
      hsts:
        env.NODE_ENV === 'production'
          ? { maxAge: 31536000, includeSubDomains: true }
          : false,
    }),
  );
  app.enableCors({
    origin: corsOrigins,
    credentials: true,
  });

  mkdirSync(env.STORAGE_LOCAL_DIR, { recursive: true });
  app.useStaticAssets(resolve(env.STORAGE_LOCAL_DIR), {
    prefix: '/uploads',
    setHeaders: (res) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
    },
  });

  app.setGlobalPrefix(env.API_PREFIX);
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(new GlobalHttpExceptionFilter());

  if (env.NODE_ENV !== 'production' || env.ENABLE_SWAGGER) {
    const swaggerConfig = new DocumentBuilder()
      .setTitle("Bangin' Restaurant POS & Admin API")
      .setDescription('Offline-first billing sync, GST reporting, inventory, and administration API')
      .setVersion('1.0.0')
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup(`${env.API_PREFIX}/docs`, app, document);
  }

  const dbService = app.get(DatabaseService);
  await runSqlMigrations(dbService.raw);
  await bootstrapCoreData(dbService.db);

  const host = env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1';
  await app.listen(env.PORT, host);
  console.log(`Bangin' API listening on http://${host}:${env.PORT}/${env.API_PREFIX}`);
}

bootstrap().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
