import { Logger } from '@nestjs/common';
import * as crypto from 'crypto';
import { MessageStatus } from '@petals/types';
import {
  SendWhatsAppParams,
  SendWhatsAppResult,
  WhatsAppProvider,
} from '../interfaces/whatsapp-provider.interface';

export interface MetaWhatsAppConfig {
  accessToken: string;
  phoneNumberId: string;
  appSecret?: string;
  apiVersion?: string;
}

export class MetaWhatsAppProvider implements WhatsAppProvider {
  private readonly logger = new Logger(MetaWhatsAppProvider.name);
  private readonly apiVersion: string;

  constructor(private readonly config: MetaWhatsAppConfig) {
    this.apiVersion = config.apiVersion || 'v21.0';
  }

  private normalizePhone(phone: string): string {
    const digits = phone.replace(/\D/g, '');
    if (digits.length === 10) return `91${digits}`;
    if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`;
    return digits;
  }

  async sendMessage(params: SendWhatsAppParams): Promise<SendWhatsAppResult> {
    const url = `https://graph.facebook.com/${this.apiVersion}/${this.config.phoneNumberId}/messages`;
    const bodyParameters = Object.values(params.parameters || {}).map((val) => ({
      type: 'text',
      text: String(val),
    }));

    const payload: any = {
      messaging_product: 'whatsapp',
      to: this.normalizePhone(params.to),
      type: 'template',
      template: {
        name: params.templateName,
        language: { code: params.language || 'en' },
        ...(bodyParameters.length > 0
          ? { components: [{ type: 'body', parameters: bodyParameters }] }
          : {}),
      },
    };

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.config.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      const json = (await response.json().catch(() => ({}))) as any;
      if (!response.ok) {
        this.logger.error(
          `Meta WhatsApp API error (${response.status}): ${JSON.stringify(json)}`,
        );
        return {
          providerRef: json?.error?.fbtrace_id || `meta_err_${response.status}`,
          status: MessageStatus.FAILED,
        };
      }

      const messageId = json?.messages?.[0]?.id || `meta_${Date.now()}`;
      return {
        providerRef: messageId,
        status: MessageStatus.SENT,
      };
    } catch (err) {
      this.logger.error(
        `Meta WhatsApp request failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      return {
        providerRef: `meta_exception_${Date.now()}`,
        status: MessageStatus.FAILED,
      };
    }
  }

  verifyWebhookSignature(rawBody: string | Buffer, signature: string): boolean {
    if (!this.config.appSecret || !signature) return false;
    const expected =
      'sha256=' +
      crypto
        .createHmac('sha256', this.config.appSecret)
        .update(rawBody)
        .digest('hex');

    const sigBuf = Buffer.from(signature);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length) return false;
    return crypto.timingSafeEqual(sigBuf, expBuf);
  }
}
