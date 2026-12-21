import { Controller, Get, Inject } from '@nestjs/common';
import { desc } from 'drizzle-orm';
import { resolveLatestAppUpdate } from './common/utils/app-updates.js';
import { DatabaseService } from './db/database.service.js';
import { applicationUpdates } from './db/schema.js';

@Controller()
export class HealthController {
  constructor(@Inject(DatabaseService) private readonly dbService: DatabaseService) {}

  @Get('health')
  check() {
    return {
      status: 'ok',
      service: 'bangin-backend',
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Read-only public release metadata so desktop POS terminals can check for
   * app updates automatically even before login or full enrollment sync.
   * Falls back to (or picks newer from) the repository's GitHub Releases latest.json.
   */
  @Get('updates/latest')
  async latestUpdate() {
    const [dbLatest] = await this.dbService.db
      .select({
        version: applicationUpdates.version,
        downloadUrl: applicationUpdates.downloadUrl,
        sha256: applicationUpdates.sha256,
        signature: applicationUpdates.signature,
        releaseNotes: applicationUpdates.releaseNotes,
        isMandatory: applicationUpdates.isMandatory,
        publishedAt: applicationUpdates.publishedAt,
      })
      .from(applicationUpdates)
      .orderBy(desc(applicationUpdates.publishedAt))
      .limit(1);
    return resolveLatestAppUpdate(dbLatest ?? null);
  }
}
