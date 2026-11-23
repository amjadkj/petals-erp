import { Module } from '@nestjs/common';
import { ClinicalController } from './clinical.controller';
import { ClinicalService } from './clinical.service';
import { ClinicalHistoryModule } from '../clinical-history/clinical-history.module';
import { NotificationModule } from '../notification/notification.module';

@Module({
  imports: [ClinicalHistoryModule, NotificationModule],
  controllers: [ClinicalController],
  providers: [ClinicalService],
  exports: [ClinicalService],
})
export class ClinicalModule {}

