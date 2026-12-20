import { Inject, Injectable, OnModuleDestroy, Optional } from '@nestjs/common';
import { PGlite } from '@electric-sql/pglite';
import { drizzle as drizzlePg, NodePgDatabase } from 'drizzle-orm/node-postgres';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Pool } from 'pg';
import * as schema from './schema.js';
import { getEnv } from '../config/env.js';

export type AppDb = NodePgDatabase<typeof schema>;

export interface RawSqlClient {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<{ rows: T[] }>;
  exec?(sqlText: string): Promise<void>;
}

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  public readonly db: AppDb;
  public readonly raw: RawSqlClient;
  private readonly ownedPool: Pool | null;
  private readonly ownedPglite: PGlite | null;

  constructor(
    @Optional() @Inject('BANGIN_CUSTOM_DB') customDb?: AppDb,
    @Optional() @Inject('BANGIN_CUSTOM_RAW') customRaw?: RawSqlClient,
  ) {
    if (customDb && customRaw) {
      this.db = customDb;
      this.raw = customRaw;
      this.ownedPool = null;
      this.ownedPglite = null;
    } else {
      const env = getEnv();
      if (env.DATABASE_URL.startsWith('pglite://')) {
        const rawDir = env.DATABASE_URL.slice('pglite://'.length) || './data/pgdata';
        const dataDir = resolve(rawDir);
        mkdirSync(dataDir, { recursive: true });
        const client = new PGlite(dataDir);
        this.ownedPglite = client;
        this.ownedPool = null;
        this.db = drizzlePglite(client, { schema }) as unknown as AppDb;
        this.raw = {
          query: async <T = Record<string, unknown>>(text: string, params?: unknown[]) => {
            const res = await client.query<T>(text, params);
            return { rows: res.rows };
          },
          exec: async (sqlText: string) => {
            await client.exec(sqlText);
          },
        };
      } else {
        const pool = new Pool({
          connectionString: env.DATABASE_URL,
          max: 20,
          idleTimeoutMillis: 30000,
        });
        this.ownedPool = pool;
        this.ownedPglite = null;
        this.db = drizzlePg(pool, { schema });
        this.raw = {
          query: <T = Record<string, unknown>>(text: string, params?: unknown[]) =>
            pool.query(text, params) as unknown as Promise<{ rows: T[] }>,
        };
      }
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.ownedPool) {
      await this.ownedPool.end();
    }
    if (this.ownedPglite) {
      await this.ownedPglite.close();
    }
  }
}
