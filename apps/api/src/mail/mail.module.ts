import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.validation';
import { BrevoMailProvider } from './brevo-mail.provider';
import { MailjetMailProvider } from './mailjet-mail.provider';
import { MailersendMailProvider } from './mailersend-mail.provider';
import { DisabledMailProvider } from './disabled-mail.provider';
import { LocalMailProvider } from './local-mail.provider';
import { MailService } from './mail.service';
import { SmtpMailProvider } from './smtp-mail.provider';

/**
 * Email provider selection (blueprint §5.1). The provider is chosen
 * once from EMAIL_PROVIDER; the rest of the app only depends on the
 * MailService abstraction, so no caller knows (or cares) how email
 * is delivered.
 */
@Module({
  providers: [
    {
      provide: MailService,
      useFactory: (config: ConfigService<Env, true>): MailService => {
        const provider = config.get('EMAIL_PROVIDER', { infer: true });
        if (provider === 'smtp') return new SmtpMailProvider(config);
        if (provider === 'brevo') return new BrevoMailProvider(config);
        if (provider === 'mailjet') return new MailjetMailProvider(config);
        if (provider === 'mailersend') return new MailersendMailProvider(config);
        if (provider === 'local') return new LocalMailProvider(config);
        return new DisabledMailProvider();
      },
      inject: [ConfigService],
    },
  ],
  exports: [MailService],
})
export class MailModule {}
