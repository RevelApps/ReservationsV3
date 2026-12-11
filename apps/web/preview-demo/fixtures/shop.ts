/**
 * DEMO ONLY — the online gift card shop (FEAT-025 P2) in the clickable preview.
 *
 * The shop is built in a separate step; that step adds its routes to
 * `shopRoutes` below, answered from fixtures in this file: the guest's shop
 * under /public/shop/ and the location's shop settings under
 * /orgs/…/locations/…/gift-card-shop (paths without the /api prefix). For now
 * only the staff switch answers — switched off, with no payment provider
 * ready — and every other shop request is answered 404 in the API's error
 * envelope.
 */
import { GiftCardShopSettings, UpdateGiftCardShopRequest } from '@guestit/contracts';
import { type Answer, type Ctx, error, find, ok, route, SEG, type Route } from '../router';
import { persisted } from '../store';

const settings = persisted('shop-settings', () => ({
  enabled: false,
  version: 0,
  available: false,
  provider: null,
  simulated: true,
  shopUrl: null,
}));

const SETTINGS = `/orgs/${SEG}/locations/${SEG}/gift-card-shop`;

export const shopRoutes: Route[] = [
  route('GET', SETTINGS, () => ok(settings), GiftCardShopSettings),
  route(
    'PUT',
    SETTINGS,
    (ctx) => {
      const parsed = UpdateGiftCardShopRequest.safeParse(ctx.body);
      if (!parsed.success) return error(422, 'VALIDATION_FAILED');
      if (parsed.data.version !== settings.version) return error(409, 'VERSION_CONFLICT');
      if (parsed.data.enabled && !settings.available) return error(409, 'GIFT_CARD_SHOP_UNAVAILABLE');
      Object.assign(settings, { enabled: parsed.data.enabled, version: settings.version + 1 });
      return ok(settings);
    },
    GiftCardShopSettings,
  ),
];

/** The requests that belong to the shop, answered by this module only. */
export function isShopPath(path: string): boolean {
  return path.startsWith('/public/shop/') || /^\/orgs\/[^/]+\/locations\/[^/]+\/gift-card-shop(\/|$)/.test(path);
}

/** Answers a shop request: a shop route, or 404. */
export function handleShop(ctx: Ctx): Answer {
  const found = find(shopRoutes, ctx.method, ctx.path);
  if (!found) return error(404, 'NOT_FOUND');
  const answer = found.route.handle({ ...ctx, params: found.params });
  const checked = answer.status < 300 && found.route.schema?.safeParse(answer.body);
  if (checked && !checked.success) console.error('[preview] contract mismatch', ctx.method, ctx.path);
  return answer;
}
