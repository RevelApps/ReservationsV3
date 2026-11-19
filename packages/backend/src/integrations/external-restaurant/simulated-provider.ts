import { addDays, daysBetween } from '../../time/time.ts';
import { type ExternalRestaurantProvider, type ProviderPage, ProviderUnavailableError } from './provider.ts';

/**
 * The simulated third-party restaurant system (block B34; register DR-02):
 * it implements the normalised models, so the adapter, the worker, the
 * console and the tests run end to end before the real API is documented.
 * Never used in production (`externalProviderFromEnv` refuses it there).
 *
 * Its data is fixed, so the api and the worker — separate processes — see
 * the same records. Revenue is generated per business date: two bills a day
 * with amounts derived from the date, the same on every call.
 */

export interface SimulatedRestaurant {
  record: Record<string, unknown>;
  products: Record<string, unknown>[];
  /** Bills per business date; default 2. 0 for a restaurant without revenue. */
  billsPerDay?: number;
}

export const SIMULATED_RESTAURANTS: readonly SimulatedRestaurant[] = [
  {
    record: {
      externalId: 'SIM-1001',
      name: 'Brasserie De Zon',
      street: 'Oudegracht 101',
      postcode: '3511 AB',
      town: 'Utrecht',
      country: 'NL',
      phone: '030 111 2233',
      vatNumber: 'NL001234567B01',
      cocNumber: '30123456',
    },
    products: [
      {
        externalId: 'P-1',
        name: 'Koffie',
        groupId: 'G-DRANK',
        groupName: 'Warme dranken',
        priceCents: 320,
        active: true,
      },
      {
        externalId: 'P-2',
        name: 'Thee',
        groupId: 'G-DRANK',
        groupName: 'Warme dranken',
        priceCents: 290,
        active: true,
      },
      {
        externalId: 'P-3',
        name: 'Cappuccino',
        groupId: 'G-DRANK',
        groupName: 'Warme dranken',
        priceCents: 380,
        active: true,
      },
      { externalId: 'P-4', name: 'Glas prosecco', groupId: 'G-WIJN', groupName: 'Wijn', priceCents: 750, active: true },
      { externalId: 'P-5', name: 'Huiswijn rood', groupId: 'G-WIJN', groupName: 'Wijn', priceCents: 550, active: true },
      {
        externalId: 'P-6',
        name: 'Dame blanche',
        groupId: 'G-DESSERT',
        groupName: 'Desserts',
        priceCents: 850,
        active: true,
      },
      {
        externalId: 'P-7',
        name: 'Kaasplank',
        groupId: 'G-DESSERT',
        groupName: 'Desserts',
        priceCents: 1250,
        active: false,
      },
    ],
  },
  {
    record: {
      externalId: 'SIM-1002',
      name: 'Restaurant Het Anker',
      street: 'Prins Hendrikkade 12',
      postcode: '1012 AB',
      town: 'Amsterdam',
      country: 'NL',
      phone: '020 222 3344',
      vatNumber: 'NL009876543B01',
      cocNumber: '34987654',
    },
    products: [
      {
        externalId: 'A-1',
        name: 'Bitterballen',
        groupId: 'G-BORREL',
        groupName: 'Borrel',
        priceCents: 750,
        active: true,
      },
      { externalId: 'A-2', name: 'Glas cava', groupId: 'G-WIJN', groupName: 'Wijn', priceCents: 650, active: true },
      {
        externalId: 'A-3',
        name: 'Chocolademousse',
        groupId: 'G-DESSERT',
        groupName: 'Desserts',
        priceCents: 900,
        active: true,
      },
    ],
  },
  {
    // Carries one invalid product (a negative price), as real data can: it is
    // rejected and reported, and the rest of the run goes on.
    record: {
      externalId: 'SIM-1003',
      name: 'Eetcafé De Molen',
      street: 'Molenstraat 3',
      postcode: '5211 AA',
      town: "'s-Hertogenbosch",
      country: 'NL',
      phone: null,
      vatNumber: null,
      cocNumber: null,
    },
    products: [
      { externalId: 'M-1', name: 'Uitsmijter', groupId: null, groupName: null, priceCents: 1050, active: true },
      { externalId: 'M-2', name: 'Fout product', groupId: null, groupName: null, priceCents: -100, active: true },
      { externalId: 'M-3', name: 'Tosti', groupId: null, groupName: null, priceCents: 650, active: true },
    ],
    billsPerDay: 0,
  },
];

export interface SimulatedCall {
  method: 'search' | 'restaurant' | 'products' | 'revenue';
  externalId?: string;
  cursor?: string | null;
}

export interface SimulatedOptions {
  restaurants?: readonly SimulatedRestaurant[];
  /** Records per page (products and revenue). */
  pageSize?: number;
  /** Return true to make a call fail as a transport error (tests: outages, resume). */
  fail?: (call: SimulatedCall) => boolean;
}

const offsetOf = (cursor: string | null) => {
  const n = cursor === null ? 0 : Number.parseInt(cursor, 10);
  return Number.isInteger(n) && n >= 0 ? n : 0;
};

function page(items: unknown[], cursor: string | null, size: number): ProviderPage {
  const start = offsetOf(cursor);
  const end = start + size;
  return { items: items.slice(start, end), next: end < items.length ? String(end) : null };
}

/** A stable amount in cents for a bill, derived from its date and number. */
function amountOf(date: string, bill: number): number {
  let hash = bill * 7919;
  for (const ch of date) hash = (hash * 31 + ch.charCodeAt(0)) % 100_003;
  return 2_500 + (hash % 12_000);
}

export function simulatedProvider(options: SimulatedOptions = {}): ExternalRestaurantProvider {
  const restaurants = options.restaurants ?? SIMULATED_RESTAURANTS;
  const size = options.pageSize ?? 5;
  const check = (call: SimulatedCall) => {
    if (options.fail?.(call)) throw new ProviderUnavailableError('provider_unavailable');
  };
  const find = (externalId: string) => restaurants.find((r) => r.record.externalId === externalId);
  return {
    name: 'simulated',
    search(query) {
      check({ method: 'search' });
      const q = query.trim().toLowerCase();
      return Promise.resolve(
        restaurants
          .map((r) => r.record)
          .filter((r) =>
            [r.externalId, r.name, r.town].some(
              (value) => typeof value === 'string' && value.toLowerCase().includes(q),
            ),
          ),
      );
    },
    restaurant(externalId) {
      check({ method: 'restaurant', externalId });
      return Promise.resolve(find(externalId)?.record ?? null);
    },
    products(externalId, cursor) {
      check({ method: 'products', externalId, cursor });
      return Promise.resolve(page(find(externalId)?.products ?? [], cursor, size));
    },
    revenue(externalId, from, to, cursor) {
      check({ method: 'revenue', externalId, cursor });
      const restaurant = find(externalId);
      const bills = restaurant?.billsPerDay ?? 2;
      const items: unknown[] = [];
      if (restaurant && bills > 0) {
        for (let d = 0; d <= daysBetween(from, to); d++) {
          const date = addDays(from, d);
          for (let bill = 1; bill <= bills; bill++) {
            items.push({
              externalId: `${externalId}-${date}-${bill}`,
              businessDate: date,
              amountCents: amountOf(date, bill),
              currency: 'EUR',
              tableRef: String(bill + 2),
              closedAt: `${date}T21:${String(10 + bill).padStart(2, '0')}:00.000Z`,
            });
          }
        }
      }
      return Promise.resolve(page(items, cursor, size * 4));
    },
  };
}

/**
 * The provider the environment selects: EXTERNAL_DATA_PROVIDER=simulated
 * outside production; null otherwise. A real provider is added here once
 * DR-02 documents its API (its address and credential then come from the
 * secret store, DR-98 d).
 */
export function externalProviderFromEnv(env: Record<string, string | undefined>): ExternalRestaurantProvider | null {
  if (env.EXTERNAL_DATA_PROVIDER === 'simulated') {
    if (env.NODE_ENV === 'production') {
      throw new Error('EXTERNAL_DATA_PROVIDER=simulated is not allowed in production');
    }
    return simulatedProvider();
  }
  return null;
}
