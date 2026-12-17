/**
 * DEMO ONLY — the clickable preview's banner: a narrow tab on the right edge
 * that opens a panel with the notice "made-up data, nothing is saved or sent"
 * and links to the main gift card screens.
 *
 * Its few words are a demo-only nl/en pair kept here on purpose: the banner is
 * not part of the product and never ships, so it has no place in the app's
 * locale files.
 */
import { demoVoucherToken } from './fixtures/gift-cards';
import { LOC_UTRECHT, RES_PACKAGE, SLUG_UTRECHT } from './fixtures/ids';
import { resetAll } from './store';

const TEXT = {
  nl: {
    pill: 'Voorbeeld',
    notice: 'Voorbeeld met verzonnen gegevens — er wordt niets opgeslagen of verstuurd',
    staff: 'Medewerkers',
    guest: 'Gasten',
    cards: 'Cadeaubonnen',
    sell: 'Bon verkopen',
    redeem: 'Inwisselen',
    settings: 'Instellingen › Cadeaubonnen',
    hq: 'HQ-instellingen',
    reports: 'Rapportages',
    reservation: 'Reservering met arrangement',
    booking: 'Boekingspagina',
    voucher: 'Bonpagina',
    shop: 'Webshop',
    codes: 'Codes: KERS-TARR-ANGE-MENT (arrangement), CADE-AUBO-N50E-URO2 (€ 50), ABCD-EFGH-JKLM-NPQR (inwisselen)',
    reset: 'Opnieuw beginnen',
    close: 'Inklappen',
  },
  en: {
    pill: 'Preview',
    notice: 'Preview with made-up data — nothing is saved or sent',
    staff: 'Staff',
    guest: 'Guests',
    cards: 'Gift cards',
    sell: 'Sell a card',
    redeem: 'Redeem',
    settings: 'Settings › Gift cards',
    hq: 'HQ settings',
    reports: 'Reports',
    reservation: 'Booking with a package',
    booking: 'Booking page',
    voucher: 'Voucher page',
    shop: 'Online shop',
    codes: 'Codes: KERS-TARR-ANGE-MENT (package), CADE-AUBO-N50E-URO2 (€ 50), ABCD-EFGH-JKLM-NPQR (redeem)',
    reset: 'Start again',
    close: 'Collapse',
  },
} as const;

type Key = Exclude<keyof (typeof TEXT)['nl'], 'pill' | 'notice' | 'staff' | 'guest' | 'codes' | 'reset' | 'close'>;

const BASE = `/l/${LOC_UTRECHT}`;
const STAFF_LINKS: [Key, string][] = [
  ['cards', `${BASE}/gift-cards`],
  ['sell', `${BASE}/gift-cards#preview-sell`],
  ['redeem', `${BASE}/gift-cards#preview-redeem`],
  ['settings', `${BASE}/settings/gcards`],
  ['hq', `${BASE}/settings/hq`],
  ['reports', `${BASE}/reports`],
  ['reservation', `${BASE}/reservations?view=list&r=${RES_PACKAGE}`],
];
const guestLinks = (): [Key, string][] => [
  ['booking', `/book/${SLUG_UTRECHT}`],
  ['voucher', `/bon/${demoVoucherToken()}`],
  ['shop', `/shop/${SLUG_UTRECHT}`],
];

const isPublic = (path: string) => /^\/(book|manage|embed|bon|shop)(\/|$)/.test(path);
const OPEN_KEY = 'guestit.preview-demo.banner-open';

const STYLE = `
.pvd { position: fixed; right: 0; top: 50%; transform: translateY(-50%); z-index: 2147483000; font: 13px/1.4 system-ui, sans-serif; color: #1f1d17; }
.pvd * { box-sizing: border-box; }
.pvd-pill { display: flex; align-items: center; gap: 6px; writing-mode: vertical-rl; border: 0; border-radius: 8px 0 0 8px; padding: 10px 2px; background: #1f1d17; color: #fff; font: inherit; font-size: 11px; letter-spacing: .04em; font-weight: 600; cursor: pointer; box-shadow: 0 4px 14px rgba(0,0,0,.25); opacity: .92; }
.pvd-pill:hover, .pvd-pill:focus-visible { opacity: 1; }
.pvd-dot { width: 8px; height: 8px; border-radius: 50%; background: #f0726a; }
.pvd-panel { width: min(340px, calc(100vw - 16px)); max-height: calc(100vh - 24px); margin-right: 8px; overflow: auto; background: #fffdf8; border: 1px solid #d9d4c7; border-radius: 14px; padding: 14px; box-shadow: 0 10px 30px rgba(0,0,0,.22); }
.pvd-notice { margin: 0 0 10px; font-weight: 600; }
.pvd-h { margin: 10px 0 4px; font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: #6b675c; }
.pvd-links { display: flex; flex-wrap: wrap; gap: 6px; margin: 0; padding: 0; list-style: none; }
.pvd-links a { display: inline-block; padding: 5px 9px; border-radius: 8px; background: #efece3; color: #1f1d17; text-decoration: none; }
.pvd-links a:hover, .pvd-links a:focus-visible { background: #e2ddcf; }
.pvd-codes { margin: 10px 0 0; font-size: 12px; color: #4d4a41; }
.pvd-foot { display: flex; justify-content: space-between; gap: 8px; margin-top: 12px; }
.pvd-foot button { border: 1px solid #d9d4c7; background: #fff; border-radius: 8px; padding: 5px 10px; font: inherit; cursor: pointer; }
`;

function language(): 'nl' | 'en' {
  return document.documentElement.lang.startsWith('en') ? 'en' : 'nl';
}

/** Opens a link: inside the same app without a reload (the made-up data stays), else as a page load. */
function go(href: string) {
  const target = new URL(href, location.href);
  if (isPublic(target.pathname) !== isPublic(location.pathname)) {
    location.assign(target.href);
    return;
  }
  history.pushState(null, '', `${target.pathname}${target.search}${target.hash}`);
  dispatchEvent(new PopStateEvent('popstate'));
  void openFromHash();
}

/** `#preview-sell` / `#preview-redeem` on the gift card screen opens that panel. */
async function openFromHash() {
  const action = /^#preview-(sell|redeem)$/.exec(location.hash)?.[1];
  if (!action) return;
  history.replaceState(null, '', `${location.pathname}${location.search}`);
  const selector = action === 'sell' ? '.giftcards .screenhead .btn-primary' : '.giftcards .screenhead .btn-secondary';
  for (let i = 0; i < 50; i += 1) {
    const button = document.querySelector<HTMLButtonElement>(selector);
    if (button) {
      button.click();
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

function render(root: HTMLElement) {
  const t = TEXT[language()];
  const open = sessionStorage.getItem(OPEN_KEY) === '1';
  root.replaceChildren();
  if (!open) {
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'pvd-pill';
    pill.title = t.notice;
    pill.setAttribute('aria-label', t.notice);
    pill.setAttribute('aria-expanded', 'false');
    pill.innerHTML = '<span class="pvd-dot" aria-hidden="true"></span>';
    pill.append(t.pill);
    pill.addEventListener('click', () => {
      sessionStorage.setItem(OPEN_KEY, '1');
      render(root);
      root.querySelector<HTMLElement>('a')?.focus();
    });
    root.append(pill);
    return;
  }
  const panel = document.createElement('div');
  panel.className = 'pvd-panel';
  panel.setAttribute('role', 'region');
  panel.setAttribute('aria-label', t.pill);
  const notice = document.createElement('p');
  notice.className = 'pvd-notice';
  notice.textContent = t.notice;
  panel.append(notice);
  const group = (heading: string, links: [Key, string][]) => {
    const h = document.createElement('p');
    h.className = 'pvd-h';
    h.textContent = heading;
    const list = document.createElement('ul');
    list.className = 'pvd-links';
    for (const [key, href] of links) {
      const item = document.createElement('li');
      const a = document.createElement('a');
      a.href = href;
      a.textContent = t[key];
      a.addEventListener('click', (event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        go(href);
      });
      item.append(a);
      list.append(item);
    }
    panel.append(h, list);
  };
  group(t.staff, STAFF_LINKS);
  group(t.guest, guestLinks());
  const codes = document.createElement('p');
  codes.className = 'pvd-codes';
  codes.textContent = t.codes;
  panel.append(codes);
  const foot = document.createElement('div');
  foot.className = 'pvd-foot';
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.textContent = t.reset;
  reset.addEventListener('click', resetAll);
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = t.close;
  close.setAttribute('aria-expanded', 'true');
  close.addEventListener('click', () => {
    sessionStorage.setItem(OPEN_KEY, '0');
    render(root);
    root.querySelector<HTMLElement>('button')?.focus();
  });
  foot.append(reset, close);
  panel.append(foot);
  root.append(panel);
}

export function installBanner() {
  const style = document.createElement('style');
  style.textContent = STYLE;
  document.head.append(style);
  const root = document.createElement('div');
  root.className = 'pvd';
  root.dataset.previewDemo = 'banner';
  document.body.append(root);
  render(root);
  // Follow the app's language switch.
  new MutationObserver(() => render(root)).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['lang'],
  });
  void openFromHash();
}
