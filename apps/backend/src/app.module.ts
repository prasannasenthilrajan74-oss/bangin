import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { getEnv } from './config/env.js';
import { DatabaseModule } from './db/database.module.js';
import { HealthController } from './health.controller.js';
import { SchedulerService } from './jobs/scheduler.service.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { CashClosingModule } from './modules/cash-closing/cash-closing.module.js';
import { CustomersModule } from './modules/customers/customers.module.js';
import { DevicesModule } from './modules/devices/devices.module.js';
import { EmployeesModule } from './modules/employees/employees.module.js';
import { ExpensesModule } from './modules/expenses/expenses.module.js';
import { GstModule } from './modules/gst/gst.module.js';
import { InventoryModule } from './modules/inventory/inventory.module.js';
import { MenuModule } from './modules/menu/menu.module.js';
import { SalesModule } from './modules/sales/sales.module.js';
import { SettingsModule } from './modules/settings/settings.module.js';
import { SyncModule } from './modules/sync/sync.module.js';

const env = getEnv();

@Module({
  imports: [
    ScheduleModule.forRoot(),
    ThrottlerModule.forRoot([
      {
        ttl: env.THROTTLE_TTL_SECONDS * 1000,
        limit: env.THROTTLE_LIMIT,
      },
    ]),
    DatabaseModule,
    AuditModule,
    AuthModule,
    DevicesModule,
    MenuModule,
    SyncModule,
    SalesModule,
    GstModule,
    EmployeesModule,
    InventoryModule,
    ExpensesModule,
    CashClosingModule,
    CustomersModule,
    SettingsModule,
  ],
  controllers: [HealthController],
  providers: [
    SchedulerService,
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
