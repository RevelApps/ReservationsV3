import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Inject, Param, Post, Res } from '@nestjs/common';
import { type DeviceStaffList, TrustDeviceRequest, type TrustedDevice } from '@guestit/contracts';
import type { Response } from 'express';
import { z } from 'zod';
import { ApiError } from '../../common/api-error';
import { ZodBody } from '../../common/zod-body';
import { type DevicePrincipal, RequireSession, RequireTrustedDevice } from '../tenancy/access';
import { Auth, type AuthContext, Device } from '../tenancy/request-context';
import { AUTH_LIMITS } from './auth-limits';
import { setDeviceCookie } from './cookies';
import { DeviceService } from './device.service';

const Uuid = z.uuid();

/**
 * Trusted shared devices (block B05, AUTH-010). Trusting and untrusting are
 * sensitive actions (step-up) and need device.trust for the device's location,
 * checked in DeviceService against the location named in the body or the
 * device's own scope (404 when out of scope, as an unknown id).
 */
@Controller('auth/devices')
export class DevicesController {
  constructor(@Inject(DeviceService) private readonly devices: DeviceService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequireSession({ stepUp: true })
  async trust(
    @Auth() auth: AuthContext,
    @Body(new ZodBody(TrustDeviceRequest)) body: TrustDeviceRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<TrustedDevice> {
    const { device, token } = await this.devices.trust(auth, body);
    setDeviceCookie(response, token, AUTH_LIMITS.deviceCookieMs);
    return device;
  }

  @Delete(':deviceId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequireSession({ stepUp: true })
  untrust(@Auth() auth: AuthContext, @Param('deviceId') deviceId: string): Promise<void> {
    if (!Uuid.safeParse(deviceId).success) throw ApiError.notFound();
    return this.devices.untrust(auth, deviceId);
  }

  @Get(':deviceId/staff')
  @RequireTrustedDevice()
  staff(@Device() device: DevicePrincipal, @Param('deviceId') deviceId: string): Promise<DeviceStaffList> {
    return this.devices.staff(device, deviceId);
  }
}
