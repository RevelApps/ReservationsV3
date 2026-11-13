import { Module } from '@nestjs/common';
import { AuditWriter } from '../audit/audit-writer';
import { AuthorizationModule } from '../authorization/authorization.module';
import { EmailOutbox } from '../notifications/email-outbox';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { DevicesController } from './devices.controller';
import { DeviceService } from './device.service';
import { LinkTokens } from './link-tokens';
import { RateLimiter } from './rate-limiter';
import { CookieDeviceResolver, SessionIdentityResolver } from './resolvers';
import { SecretHasher } from './secrets';
import { SessionService } from './session.service';
import { UserService } from './user.service';

/**
 * Staff identity (block B05; ADR 0013, decisions B1, B2, T7): password
 * sign-in, sessions, CSRF, step-up, PIN switching on trusted devices, password
 * reset and email verification. The access guard (TenancyModule) uses the
 * session and device resolvers exported here.
 */
@Module({
  imports: [AuthorizationModule],
  controllers: [AuthController, DevicesController],
  providers: [
    SecretHasher,
    SessionService,
    RateLimiter,
    LinkTokens,
    AuditWriter,
    EmailOutbox,
    AuthService,
    DeviceService,
    UserService,
    SessionIdentityResolver,
    CookieDeviceResolver,
  ],
  exports: [SessionIdentityResolver, CookieDeviceResolver, UserService, AuthService, SessionService],
})
export class IdentityModule {}
