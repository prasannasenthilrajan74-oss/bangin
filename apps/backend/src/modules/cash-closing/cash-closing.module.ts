import { Module } from '@nestjs/common';
import { CashClosingController } from './cash-closing.controller.js';

@Module({
  controllers: [CashClosingController],
})
export class CashClosingModule {}
