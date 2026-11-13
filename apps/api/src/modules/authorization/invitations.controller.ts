import { Body, Controller, HttpCode, HttpStatus, Inject, Post, Req, Res } from '@nestjs/common';
import { AcceptInvitationRequest, type SessionResponse } from '@guestit/contracts';
import type { Request, Response } from 'express';
import { ZodBody } from '../../common/zod-body';
import { AuthService } from '../identity/auth.service';
import { clientMeta, setSessionCookies } from '../identity/cookies';
import { Public } from '../tenancy/access';
import { InvitationService } from './invitation.service';

/** Accepting an invitation (block B06): before any session, like signing in; no Idempotency-Key (DR-42). */
@Controller()
export class InvitationsController {
  constructor(
    @Inject(InvitationService) private readonly invitations: InvitationService,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  @Post('auth/invitations/accept')
  @HttpCode(HttpStatus.OK)
  @Public()
  async accept(
    @Body(new ZodBody(AcceptInvitationRequest)) body: AcceptInvitationRequest,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<SessionResponse> {
    const issued = await this.invitations.accept(body, clientMeta(request));
    setSessionCookies(response, issued.token, issued.csrfToken, issued.row.absolute_expires_at);
    return this.auth.info(issued);
  }
}
