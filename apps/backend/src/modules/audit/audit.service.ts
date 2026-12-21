import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gte, lte } from 'drizzle-orm';
import { newUuid } from '../../common/utils/crypto.js';
import { getEnv } from '../../config/env.js';
import { DatabaseService, type AppDb } from '../../db/database.service.js';
import { auditLogs } from '../../db/schema.js';

export interface RecordAuditParams {
  branchId: string;
  deviceId?: string | null;
  userId?: string | null;
  userRole: string;
  action: string;
  affectedTable: string;
  affectedId: string;
  previousValue?: unknown;
  newValue?: unknown;
  reason?: string | null;
  occurredAt?: Date;
}

@Injectable()
export class AuditService {
  constructor(@Inject(DatabaseService) private readonly dbService: DatabaseService) {}

  async record(params: RecordAuditParams, tx?: AppDb): Promise<string> {
    const db = tx ?? this.dbService.db;
    const id = newUuid();
    await db.insert(auditLogs).values({
      id,
      branchId: params.branchId,
      deviceId: params.deviceId ?? null,
      userId: params.userId ?? null,
      userRole: params.userRole,
      action: params.action,
      affectedTable: params.affectedTable,
      affectedId: params.affectedId,
      previousValueJson: params.previousValue ?? null,
      newValueJson: params.newValue ?? null,
      reason: params.reason ?? null,
      occurredAt: params.occurredAt ?? new Date(),
    });
    return id;
  }

  async query(filters: {
    branchId: string;
    action?: string;
    userId?: string;
    affectedTable?: string;
    from?: string;
    to?: string;
    limit?: number;
  }) {
    const conditions = [eq(auditLogs.branchId, filters.branchId)];
    if (filters.action) conditions.push(eq(auditLogs.action, filters.action));
    if (filters.userId) conditions.push(eq(auditLogs.userId, filters.userId));
    if (filters.affectedTable) conditions.push(eq(auditLogs.affectedTable, filters.affectedTable));
    if (filters.from) conditions.push(gte(auditLogs.occurredAt, new Date(filters.from)));
    if (filters.to) conditions.push(lte(auditLogs.occurredAt, new Date(filters.to)));

    return this.dbService.db
      .select()
      .from(auditLogs)
      .where(and(...conditions))
      .orderBy(desc(auditLogs.occurredAt))
      .limit(Math.min(filters.limit ?? 200, 1000));
  }

  async getDbStorageSummary() {
    const env = getEnv();
    const quotaBytes = env.DB_STORAGE_QUOTA_MB * 1024 * 1024;
    const sizeRes = await this.dbService.raw.query<{ used_bytes: string | number }>(
      'SELECT pg_database_size(current_database())::bigint AS used_bytes',
    );
    const usedBytes = Math.max(0, Number(sizeRes.rows[0]?.used_bytes ?? 0));
    const freeBytes = Math.max(0, quotaBytes - usedBytes);
    const usedPercent = Math.min(100, Number(((usedBytes / quotaBytes) * 100).toFixed(2)));

    const trackedTables = [
      'invoices',
      'orders',
      'payments',
      'audit_logs',
      'sync_events',
      'products',
      'users',
      'expenses',
      'stock_movements',
    ];

    const topTables: Array<{ name: string; sizeBytes: number; rowCount: number }> = [];
    for (const tbl of trackedTables) {
      try {
        const res = await this.dbService.raw.query<{ size_bytes: string | number; row_count: string | number }>(
          `SELECT pg_total_relation_size('${tbl}')::bigint AS size_bytes,
                  (SELECT COUNT(*)::bigint FROM ${tbl}) AS row_count`,
        );
        topTables.push({
          name: tbl,
          sizeBytes: Number(res.rows[0]?.size_bytes ?? 0),
          rowCount: Number(res.rows[0]?.row_count ?? 0),
        });
      } catch {
        // Skip table if not present in environment
      }
    }

    topTables.sort((a, b) => b.sizeBytes - a.sizeBytes);

    return {
      planLabel: `Neon Free Tier (${env.DB_STORAGE_QUOTA_MB} MB)`,
      usedBytes,
      freeBytes,
      quotaBytes,
      usedPercent,
      checkedAt: new Date().toISOString(),
      topTables: topTables.slice(0, 6),
    };
  }
}
