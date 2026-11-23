import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Param, Post, Req, Res } from '@nestjs/common';
import {
  CAPTCHA_HEADER,
  CreateRegistrationRequest,
  ProvisionRegistrationRequest,
  type RegistrationAccepted,
  RegistrationAccessRequest,
  type RegistrationAccessRequested,
  type RegistrationOutcome,
  type RegistrationProvisioned,
  REGISTRATION_COUNTRIES,
  type RegistrationSettings,
  VerifyRegistrationRequest,
  type CaptchaProvider,
} from '@guestit/contracts';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { ZodBody } from '../../common/zod-body';
import { clientMeta, setSessionCookies } from '../identity/cookies';
import { AuthService } from '../identity/auth.service';
import type { IssuedSession } from '../identity/session.service';
import { CAPTCHA_PROVIDER, PublicAbuseGuard } from '../public-booking/public-abuse';
import { Public } from '../tenancy/access';
import { RegistrationErrors, RegistrationService } from './registration.service';

const Uuid = z.uuid();
/** An unknown or malformed id is the same answer as a wrong link. */
const idOf = (value: string) => {
  if (!Uuid.safeParse(value).success) throw RegistrationErrors.linkInvalid();
  return value;
};

/**
 * Self-registration (block B28a; packages/contracts/src/onboarding;
 * ADR 0017). Public routes: no session, no CSRF, no Idempotency-Key (DR-42).
 * Every request first passes the shared public limits (ONB-007): per IP, and
 * a captcha after a burst of sign-ups from one IP.
 */
@Controller('onboarding')
@Public()
export class RegistrationController {
  constructor(
    @Inject(RegistrationService) private readonly registrations: RegistrationService,
    @Inject(PublicAbuseGuard) private readonly abuse: PublicAbuseGuard,
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(CAPTCHA_PROVIDER) private readonly captchaProvider: CaptchaProvider,
  ) {}

  /** The configured captcha provider (register DR-67) and the countries, for the sign-up page. */
  @Get('settings')
  settings(): RegistrationSettings {
    return { captcha: { provider: this.captchaProvider }, countries: [...REGISTRATION_COUNTRIES] };
  }

  @Post('registrations')
  @HttpCode(HttpStatus.ACCEPTED)
  async register(
    @Body(new ZodBody(CreateRegistrationRequest)) body: CreateRegistrationRequest,
    @Req() request: Request,
  ): Promise<RegistrationAccepted> {
    const meta = clientMeta(request);
    await this.abuse.admit('signup', meta.ip, null, request.header(CAPTCHA_HEADER));
    await this.registrations.register(body, meta);
    return { status: 'accepted' };
  }

  @Post('registrations/:registrationId/verify')
  async verify(
    @Param('registrationId') id: string,
    @Body(new ZodBody(VerifyRegistrationRequest)) body: VerifyRegistrationRequest,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<RegistrationOutcome> {
    const meta = clientMeta(request);
    await this.abuse.admit('signup_verify', meta.ip, null);
    const result = await this.registrations.verify(idOf(id), body.token, meta);
    if (result.outcome === 'duplicate') {
      response.status(HttpStatus.OK);
      return result;
    }
    response.status(HttpStatus.CREATED);
    return this.signedIn(response, result);
  }

  @Post('registrations/:registrationId/access-request')
  @HttpCode(HttpStatus.ACCEPTED)
  async requestAccess(
    @Param('registrationId') id: string,
    @Body(new ZodBody(RegistrationAccessRequest)) body: RegistrationAccessRequest,
    @Req() request: Request,
  ): Promise<RegistrationAccessRequested> {
    const meta = clientMeta(request);
    await this.abuse.admit('signup_verify', meta.ip, null);
    await this.registrations.requestAccess(idOf(id), body.token, body.organisationId, meta);
    return { outcome: 'access_requested' };
  }

  @Post('registrations/:registrationId/provision')
  @HttpCode(HttpStatus.CREATED)
  async provision(
    @Param('registrationId') id: string,
    @Body(new ZodBody(ProvisionRegistrationRequest)) body: ProvisionRegistrationRequest,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<RegistrationProvisioned> {
    const meta = clientMeta(request);
    await this.abuse.admit('signup_verify', meta.ip, null);
    const result = await this.registrations.provisionAnyway(idOf(id), body.token, body.duplicateReason, meta);
    return this.signedIn(response, result);
  }

  private signedIn(
    response: Response,
    result: { organisationId: string; locationId: string; session: IssuedSession },
  ): RegistrationProvisioned {
    setSessionCookies(
      response,
      result.session.token,
      result.session.csrfToken,
      result.session.row.persistent ? result.session.row.absolute_expires_at : undefined,
    );
    return {
      outcome: 'provisioned',
      organisationId: result.organisationId,
      locationId: result.locationId,
      ...this.auth.info(result.session),
    };
  }
}
