/**
 * Demo switch (product owner 2026-12-21, register DR-195): `DEMO_EMAIL_ONLY_SIGN_IN=on` lets an active,
 * verified account sign in with its email address alone, and sensitive actions stop asking for step-up.
 * For the demo server while it has no real email delivery; it is removed again when Resend is set up.
 * Anyone who knows an address gets in, so it is never on unless the environment says exactly `on`.
 */
export function demoEmailOnlySignIn(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.DEMO_EMAIL_ONLY_SIGN_IN === 'on';
}
