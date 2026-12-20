import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gte, lte } from 'drizzle-orm';
import { newUuid } from '../../common/utils/crypto.js';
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
}
