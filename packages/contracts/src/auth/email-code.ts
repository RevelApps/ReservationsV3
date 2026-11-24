import { z } from 'zod';

/** Email proof is bound to the requesting browser; no secret is returned in JSON. */
export const EmailCodeRequest = z.strictObject({
  email: z.email().max(254),
  remember: z.boolean(),
});
export type EmailCodeRequest = z.infer<typeof EmailCodeRequest>;
export const EmailCodeChallenge = z.strictObject({
  challengeId: z.uuid(),
  expiresAt: z.iso.datetime(),
  resendAt: z.iso.datetime(),
});
export type EmailCodeChallenge = z.infer<typeof EmailCodeChallenge>;
export const EmailCodeVerify = z.strictObject({
  challengeId: z.uuid(),
  loginCode: z.string().regex(/^\d{6}$/),
});
export type EmailCodeVerify = z.infer<typeof EmailCodeVerify>;
