import { Module } from '@nestjs/common';
import { CommonModule } from '../common/common.module';
import { NotificationModule } from '../notification/notification.module';
import { HrController } from './hr.controller';
import { HrService } from './hr.service';

@Module({
  imports: [CommonModule, NotificationModule],
  controllers: [HrController],
  providers: [HrService],
  exports: [HrService],
})
export class HrModule {}

