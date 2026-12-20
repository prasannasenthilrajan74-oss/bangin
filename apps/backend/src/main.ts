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

async function bootstrap() {
  const env = getEnv();
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.enableCors({
    origin: env.CORS_ORIGIN.split(',').map((s) => s.trim()),
    credentials: true,
  });

  mkdirSync(env.STORAGE_LOCAL_DIR, { recursive: true });
  app.useStaticAssets(resolve(env.STORAGE_LOCAL_DIR), { prefix: '/uploads' });

  app.setGlobalPrefix(env.API_PREFIX);
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(new GlobalHttpExceptionFilter());

  const swaggerConfig = new DocumentBuilder()
    .setTitle("Bangin' Restaurant POS & Admin API")
    .setDescription('Offline-first billing sync, GST reporting, inventory, and administration API')
    .setVersion('1.0.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup(`${env.API_PREFIX}/docs`, app, document);

  const dbService = app.get(DatabaseService);
  await runSqlMigrations(dbService.raw);
  await bootstrapCoreData(dbService.db);

  await app.listen(env.PORT, '0.0.0.0');
  console.log(`Bangin' API listening on http://0.0.0.0:${env.PORT}/${env.API_PREFIX}`);
}

bootstrap().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
