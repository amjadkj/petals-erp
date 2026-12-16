import { Module } from '@nestjs/common';
import { CommunicationController } from './communication.controller';
import { CommunicationService } from './communication.service';
import { CommunicationQueueService } from './communication-queue.service';
import { WHATSAPP_PROVIDER } from './interfaces/whatsapp-provider.interface';
import { FakeWhatsAppProvider } from './providers/fake-whatsapp.provider';
import { MetaWhatsAppProvider } from './providers/meta-whatsapp.provider';
import { EMAIL_PROVIDER } from './interfaces/email-provider.interface';
import { FakeEmailProvider } from './providers/fake-email.provider';

@Module({
  controllers: [CommunicationController],
  providers: [
    CommunicationService,
    CommunicationQueueService,
    {
      provide: WHATSAPP_PROVIDER,
      useFactory: () => {
        const accessToken = process.env.WHATSAPP_ACCESS_TOKEN;
        const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
        if (accessToken && phoneNumberId) {
          return new MetaWhatsAppProvider({
            accessToken,
            phoneNumberId,
            appSecret: process.env.WHATSAPP_APP_SECRET,
            apiVersion: process.env.WHATSAPP_API_VERSION,
          });
        }
        return new FakeWhatsAppProvider();
      },
    },
    {
      provide: EMAIL_PROVIDER,
      useClass: FakeEmailProvider,
    },
  ],
  exports: [CommunicationService, CommunicationQueueService],
})
export class CommunicationModule {}

