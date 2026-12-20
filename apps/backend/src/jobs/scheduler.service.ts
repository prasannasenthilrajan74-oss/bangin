import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { MenuService } from '../modules/menu/menu.service.js';

@Injectable()
export class SchedulerService {
  private readonly logger = new Logger(SchedulerService.name);

  constructor(@Inject(MenuService) private readonly menuService: MenuService) {}

  @Cron('*/1 * * * *')
  async activateScheduledPrices(): Promise<void> {
    try {
      const count = await this.menuService.applyDueScheduledPrices();
      if (count > 0) {
        this.logger.log(`Activated ${count} scheduled price change(s)`);
      }
    } catch (err) {
      this.logger.error('Failed to process scheduled prices', err);
    }
  }
}
