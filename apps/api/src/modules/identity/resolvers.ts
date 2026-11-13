import { Inject, Injectable } from '@nestjs/common';
import { DEVICE_COOKIE } from '@guestit/contracts';
import type { Request } from 'express';
import { type DevicePrincipal, DeviceResolver, type Identity, IdentityResolver } from '../tenancy/access';
import { readCookie, sessionCookieName } from './cookies';
import { DeviceService } from './device.service';
import { SessionService } from './session.service';

/** Identity from the session cookie (block B05; replaces B04's fail-closed resolver, DR-35). */
@Injectable()
export class SessionIdentityResolver extends IdentityResolver {
  constructor(@Inject(SessionService) private readonly sessions: SessionService) {
    super();
  }

  async resolve(request: Request): Promise<Identity | null> {
    const session = await this.sessions.authenticate(readCookie(request, sessionCookieName()));
    return session ? { userId: session.userId, session } : null;
  }
}

/** The trusted device from its cookie (PIN switching). */
@Injectable()
export class CookieDeviceResolver extends DeviceResolver {
  constructor(@Inject(DeviceService) private readonly devices: DeviceService) {
    super();
  }

  resolve(request: Request): Promise<DevicePrincipal | null> {
    return this.devices.resolve(readCookie(request, DEVICE_COOKIE));
  }
}
