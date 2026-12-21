import { Body, Controller, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { EmailCodeRequest, EmailCodeVerify } from '@guestit/contracts';
import type { Request, Response } from 'express';
import { ZodBody } from '../../common/zod-body';
import { Public, RequireSession } from '../tenancy/access';
import { Auth, type AuthContext } from '../tenancy/request-context';
import { AuthService } from './auth.service';
import { clientMeta, readCookie, setSessionCookies } from './cookies';
import { EmailCodeService } from './email-code.service';
import type { IssuedSession } from './session.service';

const cookie = '__Host-guestit_email_code';
const options = { secure: true, httpOnly: true, sameSite: 'strict', path: '/' } as const;

@Controller('auth')
export class EmailCodeController {
  constructor(
    @Inject(EmailCodeService) private readonly codes: EmailCodeService,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  @Post('email-code/request')
  @HttpCode(202)
  @Public()
  async request(
    @Body(new ZodBody(EmailCodeRequest)) body: EmailCodeRequest,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.challenge(response, await this.codes.request(body, clientMeta(request)));
  }

  /** Demo switch (DR-195): sign in by address alone; 404 while DEMO_EMAIL_ONLY_SIGN_IN is not `on`. */
  @Post('email-only/sign-in')
  @HttpCode(200)
  @Public()
  async signInWithoutCode(
    @Body(new ZodBody(EmailCodeRequest)) body: EmailCodeRequest,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.issue(response, await this.codes.signInWithoutCode(body, clientMeta(request)));
  }

  @Post('email-code/verify')
  @HttpCode(200)
  @Public()
  async verify(
    @Body(new ZodBody(EmailCodeVerify)) body: EmailCodeVerify,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.issue(response, await this.codes.verify(body, readCookie(request, cookie), clientMeta(request)));
  }

  @Post('step-up/email-code/request')
  @HttpCode(202)
  @RequireSession()
  async requestStepUp(
    @Auth() auth: AuthContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.challenge(
      response,
      await this.codes.request({ email: '', remember: false }, clientMeta(request), auth),
    );
  }

  @Post('step-up/email-code/verify')
  @HttpCode(200)
  @RequireSession()
  async verifyStepUp(
    @Auth() auth: AuthContext,
    @Body(new ZodBody(EmailCodeVerify)) body: EmailCodeVerify,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.issue(response, await this.codes.verify(body, readCookie(request, cookie), clientMeta(request), auth));
  }

  private challenge(response: Response, result: Awaited<ReturnType<EmailCodeService['request']>>) {
    response.cookie(cookie, result.browserToken, { ...options, expires: new Date(result.challenge.expiresAt) });
    response.setHeader('Cache-Control', 'no-store');
    return result.challenge;
  }

  private issue(response: Response, issued: IssuedSession) {
    response.clearCookie(cookie, options);
    setSessionCookies(
      response,
      issued.token,
      issued.csrfToken,
      issued.row.persistent ? issued.row.absolute_expires_at : undefined,
    );
    response.setHeader('Cache-Control', 'no-store');
    return this.auth.info(issued);
  }
}
