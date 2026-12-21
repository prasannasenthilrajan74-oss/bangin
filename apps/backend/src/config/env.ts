import { z } from 'zod';
import { loadWorkspaceEnv } from './load-env.js';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  API_PREFIX: z.string().default('api/v1'),
  CORS_ORIGIN: z.string().default('http://localhost:5173,tauri://localhost,http://tauri.localhost'),
  DATABASE_URL: z
    .string()
    .default('postgresql://bangin_app:change_me_strong_password@localhost:5432/bangin_pos'),
  JWT_ACCESS_SECRET: z
    .string()
    .min(16)
    .default('dev_only_jwt_access_secret_replace_in_production_64chars'),
  JWT_REFRESH_SECRET: z
    .string()
    .min(16)
    .default('dev_only_jwt_refresh_secret_replace_in_production_64chars'),
  JWT_ACCESS_TTL: z.string().default('15m'),
  JWT_REFRESH_TTL: z.string().default('7d'),
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  STORAGE_LOCAL_DIR: z.string().default('./uploads'),
  BACKUP_DIR: z.string().default('./backups'),
  BACKUP_RETENTION_DAYS: z.coerce.number().int().positive().default(30),
  INITIAL_ADMIN_USERNAME: z.string().default('admin'),
  INITIAL_ADMIN_FULL_NAME: z.string().default('Store Administrator'),
  INITIAL_ADMIN_PASSWORD: z.string().default('ChangeMe@12345'),
  INITIAL_BRAND_NAME: z.string().default("Bangin'"),
  INITIAL_BRANCH_NAME: z.string().default('Main Shop'),
  INITIAL_BRANCH_CODE: z.string().default('S'),
  INITIAL_STATE_CODE: z.string().default('33'),
  INITIAL_GSTIN: z.string().optional(),
  THROTTLE_TTL_SECONDS: z.coerce.number().int().positive().default(60),
  THROTTLE_LIMIT: z.coerce.number().int().positive().default(180),
  ENABLE_SWAGGER: z
    .string()
    .transform((v) => v === 'true')
    .default('false'),
  RESEND_API_KEY: z.string().optional(),
  RESEND_FROM_EMAIL: z.string().default("Bangin' Admin <onboarding@resend.dev>"),
  ADMIN_RECOVERY_EMAIL: z.string().optional(),
  DB_STORAGE_QUOTA_MB: z.coerce.number().int().positive().default(512),
  GITHUB_RELEASES_REPO: z.string().default('prasannasenthilrajan74-oss/bangin'),
  FEATURE_CUSTOMER_LOYALTY: z
    .string()
    .transform((v) => v === 'true')
    .default('false'),
});

export type AppEnv = z.infer<typeof envSchema>;

let cachedEnv: AppEnv | null = null;

export function getEnv(): AppEnv {
  if (!cachedEnv) {
    loadWorkspaceEnv();
    cachedEnv = envSchema.parse(process.env);
  }
  return cachedEnv;
}
