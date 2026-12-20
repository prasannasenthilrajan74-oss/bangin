import { loadWorkspaceEnv } from '../config/load-env.js';
loadWorkspaceEnv();
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RoleCode } from '@bangin/shared-contracts';
import { bootstrapCoreData } from './bootstrap.js';
import { DatabaseService } from './database.service.js';
import { runSqlMigrations } from './migrations.js';
import { AuditService } from '../modules/audit/audit.service.js';
import { MenuService } from '../modules/menu/menu.service.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

async function main() {
  const dbService = new DatabaseService();
  try {
    await runSqlMigrations(dbService.raw);
    const boot = await bootstrapCoreData(dbService.db);
    const seedPath = join(__dirname, '..', '..', '..', '..', 'infra', 'seeds', 'bangin-menu-verified.json');
    const raw = JSON.parse(readFileSync(seedPath, 'utf8'));

    const auditService = new AuditService(dbService);
    const menuService = new MenuService(dbService, auditService);
    const result = await menuService.importCatalogJson({
      branchId: boot.branchId,
      userId: boot.adminUserId,
      userRole: RoleCode.ADMIN,
      payload: {
        categories: raw.categories,
        products: raw.products,
      },
    });
    console.log('Seeded verified Bangin menu items:', result);
  } finally {
    await dbService.onModuleDestroy();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
