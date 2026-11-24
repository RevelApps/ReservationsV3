import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import {
  ChangePasswordRequest,
  ForgotPasswordRequest,
  LoginRequest,
  type Me,
  PinSwitchRequest,
  ResetPasswordRequest,
  type SessionList,
  type SessionResponse,
  SetLocaleRequest,
  SetPinRequest,
  StepUpRequest,
  VerifyEmailRequest,
} from '@guestit/contracts';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { ApiError } from '../../common/api-error';
import { ZodBody } from '../../common/zod-body';
import { Public, RequireSession, RequireTrustedDevice } from '../tenancy/access';
import { Auth, type AuthContext, Device } from '../tenancy/request-context';
import type { DevicePrincipal } from '../tenancy/access';
import { AuthService } from './auth.service';
import { clearSessionCookies, clientMeta, setSessionCookies } from './cookies';
import { DeviceService } from './device.service';
import type { IssuedSession } from './session.service';
import { SessionService } from './session.service';

const Uuid = z.uuid();

/**
 * Auth routes (block B05; docs/security/AUTHENTICATION.md § Endpoints).
 * No Idempotency-Key on these routes (register DR-42): each is naturally
 * idempotent or single-use, and replaying a stored answer would hand out a
 * session. Signed-in mutations still need the CSRF token (AccessGuard).
 */
@Controller()
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(DeviceService) private readonly devices: DeviceService,
  ) {}

  @Post('auth/login')
  @HttpCode(HttpStatus.OK)
  @Public()
  async login(
    @Body(new ZodBody(LoginRequest)) body: LoginRequest,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SessionResponse> {
    return this.issue(response, await this.auth.login(body.email, body.password, clientMeta(request)));
  }

  @Post('auth/logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequireSession()
  async logout(@Auth() auth: AuthContext, @Res({ passthrough: true }) response: Response): Promise<void> {
    await this.auth.logout(auth);
    clearSessionCookies(response);
  }

  @Get('me')
  @RequireSession()
  me(@Auth() auth: AuthContext): Promise<Me> {
    return this.auth.me(auth);
  }

  @Put('auth/locale')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequireSession()
  setLocale(@Auth() auth: AuthContext, @Body(new ZodBody(SetLocaleRequest)) body: SetLocaleRequest): Promise<void> {
    return this.auth.setLocale(auth, body.locale);
  }

  @Get('auth/sessions')
  @RequireSession()
  async listSessions(@Auth() auth: AuthContext): Promise<SessionList> {
    return { items: await this.sessions.list(auth.userId, auth.session.id) };
  }

  @Delete('auth/sessions')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequireSession()
  revokeOthers(@Auth() auth: AuthContext): Promise<void> {
    return this.auth.revokeOtherSessions(auth);
  }

  @Delete('auth/sessions/:sessionId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequireSession()
  async revoke(
    @Auth() auth: AuthContext,
    @Param('sessionId') sessionId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    if (!Uuid.safeParse(sessionId).success) throw ApiError.notFound();
    await this.auth.revokeSession(auth, sessionId);
    if (sessionId === auth.session.id) clearSessionCookies(response);
  }

  @Post('auth/step-up')
  @HttpCode(HttpStatus.OK)
  @RequireSession()
  async stepUp(
    @Auth() auth: AuthContext,
    @Body(new ZodBody(StepUpRequest)) body: StepUpRequest,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SessionResponse> {
    return this.issue(response, await this.auth.stepUp(auth, body.password, clientMeta(request)));
  }

  @Post('auth/password/forgot')
  @HttpCode(HttpStatus.ACCEPTED)
  @Public()
  forgot(
    @Body(new ZodBody(ForgotPasswordRequest)) body: ForgotPasswordRequest,
    @Req() request: Request,
  ): Promise<void> {
    return this.auth.forgotPassword(body.email, clientMeta(request));
  }

  @Post('auth/password/reset')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Public()
  reset(@Body(new ZodBody(ResetPasswordRequest)) body: ResetPasswordRequest, @Req() request: Request): Promise<void> {
    return this.auth.resetPassword(body.token, body.newPassword, clientMeta(request));
  }

  @Put('auth/password')
  @RequireSession({ stepUp: true })
  async changePassword(
    @Auth() auth: AuthContext,
    @Body(new ZodBody(ChangePasswordRequest)) body: ChangePasswordRequest,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SessionResponse> {
    return this.issue(response, await this.auth.changePassword(auth, body.newPassword, clientMeta(request)));
  }

  @Post('auth/email/verify')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Public()
  verifyEmail(@Body(new ZodBody(VerifyEmailRequest)) body: VerifyEmailRequest): Promise<void> {
    return this.auth.verifyEmail(body.token);
  }

  @Put('auth/pin')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequireSession({ passwordOnly: true })
  setPin(@Auth() auth: AuthContext, @Body(new ZodBody(SetPinRequest)) body: SetPinRequest): Promise<void> {
    return this.auth.setPin(auth, body.pin);
  }

  @Post('auth/pin-switch')
  @HttpCode(HttpStatus.OK)
  @RequireTrustedDevice()
  async pinSwitch(
    @Device() device: DevicePrincipal,
    @Body(new ZodBody(PinSwitchRequest)) body: PinSwitchRequest,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SessionResponse> {
    return this.issue(response, await this.devices.pinSwitch(device, body.userId, body.pin, clientMeta(request)));
  }

  private issue(response: Response, issued: IssuedSession): SessionResponse {
    setSessionCookies(
      response,
      issued.token,
      issued.csrfToken,
      issued.row.persistent ? issued.row.absolute_expires_at : undefined,
    );
    return this.auth.info(issued);
  }
}
