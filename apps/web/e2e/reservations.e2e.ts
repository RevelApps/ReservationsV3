import { expect, type Locator, type Page, test } from '@playwright/test';
import { chooseLanguage, inLanguage, signIn, openAdvanced } from './support/actions';
import { type Person, readEnvironment } from './support/environment';

/** OS-002 § 8.2: Whole day / Per service sit in Meer opties (FEAT-024 P2: once the Filters popover). */
async function chooseView(page: Page, menu: string, view: string) {
  await page.getByRole('button', { name: new RegExp(`^${menu}`) }).click();
  await page.getByRole('group', { name: menu }).getByRole('button', { name: view, exact: true }).click();
  await page.keyboard.press('Escape');
}

// Block B17 end to end, against the real api and database: the reservation
// workflow of the staff workspace (translated from the prototype's acc,
// e2e_flows and e2e_dienst), a Floor Staff flow, both languages, the waitlist
// and the day-view performance check. The floor and services come from
// e2e/support/environment.ts (addFloor).

const env = readEnvironment();
const UTRECHT = env.locations.utrecht;
const AMERSFOORT = env.locations.amersfoort;
const DATE = env.dates.flow;

// The day opens as the time matrix (approved UI; DR-116); these steps read the list unless they ask for a view.
const day = (location: string, date: string, query = '') =>
  `/l/${location}/reservations?date=${date}${query.includes('view=') ? '' : '&view=list'}${query}`;
const list = (page: Page) => page.getByRole('table', { name: /^(Reserveringen|Reservations)$/ });
const row = (page: Page, name: string) => list(page).getByRole('row').filter({ hasText: name });
const editor = (page: Page) => page.locator('.edcard');

/** An open reservation is a slide-over above the screen (DR-116); Escape closes it so the list and header can be used. */
async function closePanel(page: Page) {
  const panel = page.getByRole('dialog');
  if ((await panel.count()) === 0) return;
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
}

async function signedIn(page: Page, person: Person) {
  await signIn(page, person);
  await expect(page).toHaveURL(/\/(l\/[^/]+\/reservations|select-location)/);
}

/** Switches the signed-in user's language; it is stored for the user (block B16). */
async function language(page: Page, name: 'English' | 'Nederlands') {
  if (await inLanguage(page, name)) return; // already the user's language
  const saved = page.waitForResponse((r) => r.url().endsWith('/api/auth/locale') && r.status() === 204);
  await chooseLanguage(page, name);
  await saved;
}

/** Picks the option of a select whose text starts with `text`. */
async function choose(select: Locator, text: string) {
  // The options follow the day's services, which may still be loading.
  let value: string | null = null;
  await expect
    .poll(
      async () => {
        value = await select.evaluate((element, wanted) => {
          const options = [...(element as HTMLSelectElement).options];
          return options.find((o) => o.textContent!.trim().startsWith(wanted))?.value ?? null;
        }, text);
        return value;
      },
      { message: `option "${text}"` },
    )
    .not.toBeNull();
  await select.selectOption(value!);
}

/** FEAT-024 P5: the table is a chip in the editor's "Tafel" group (prototype); `label` is its name, e.g. "K1 ". */
async function pickSeat(page: Page, label: string) {
  const chip = editor(page)
    .getByRole('group', { name: 'Tafel', exact: true })
    .getByRole('button')
    .filter({ hasText: new RegExp(`^${label.trim()} `) });
  await chip.first().click();
  await expect(chip.first()).toHaveAttribute('aria-pressed', 'true');
}

/** Creates a reservation through the editor (Dutch) and waits for the server's answer. */
async function create(
  page: Page,
  values: { name: string; time: string; seat?: string; party?: number; occasion?: string; request?: boolean },
) {
  await closePanel(page);
  await page.getByRole('button', { name: 'Reservering', exact: true }).first().click();
  // FEAT-023: the full editor is behind "E-mail en arrangement" → "Open all options" in the quick panel.
  await page
    .locator('.qp')
    .getByRole('button', { name: /^(E-mail en arrangement|Email and type)/ })
    .click();
  await page.getByRole('button', { name: /^(Alle opties openen|Open all options)$/ }).click();
  await expect(editor(page).getByRole('heading', { name: 'Nieuwe reservering' })).toBeVisible();
  await choose(editor(page).getByLabel(/^Tijd/), values.time);
  if (values.party)
    await editor(page)
      .getByLabel(/^Personen/)
      .fill(String(values.party));
  if (values.seat) await pickSeat(page, values.seat);
  if (values.request) await editor(page).getByRole('button', { name: 'Aangevraagd' }).click();
  await editor(page).getByLabel(/^Naam/).fill(values.name);
  if (values.occasion) await editor(page).getByLabel('Gelegenheid').fill(values.occasion);
  await editor(page).getByRole('button', { name: 'Opslaan als reservering' }).click();
  await expect(page.getByText('Reservering opgeslagen.')).toBeVisible();
  await expect(row(page, values.name)).toHaveCount(1);
}

test.describe('the reservation workflow (Dutch)', () => {
  test('create with a double click, change, and read the history (acceptances 1, 3 and 6)', async ({ page }) => {
    await signedIn(page, env.people.manager);
    await page.goto(day(UTRECHT, DATE));
    await page.getByRole('button', { name: 'Reservering', exact: true }).first().click();
    // FEAT-023: the full editor is behind "E-mail en arrangement" → "Open all options" in the quick panel.
    await page
      .locator('.qp')
      .getByRole('button', { name: /^(E-mail en arrangement|Email and type)/ })
      .click();
    await page.getByRole('button', { name: /^(Alle opties openen|Open all options)$/ }).click();
    await choose(editor(page).getByLabel(/^Tijd/), '19:00');
    await pickSeat(page, 'K1 ');
    await editor(page).getByLabel(/^Naam/).fill('E2E Bakker');
    await editor(page).getByLabel('Gelegenheid').fill('Verjaardag');
    const posts: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().endsWith('/reservations')) posts.push(r.headers()['idempotency-key']!);
    });
    await editor(page).getByRole('button', { name: 'Opslaan als reservering' }).dblclick();
    await expect(page.getByText('Reservering opgeslagen.')).toBeVisible();
    // However many requests left the browser, they carried one key: one reservation.
    expect(new Set(posts).size).toBe(1);
    await page.reload();
    await expect(row(page, 'E2E Bakker')).toHaveCount(1);
    await expect(row(page, 'E2E Bakker')).toContainText('Verjaardag');
    await expect(row(page, 'E2E Bakker')).toContainText('K1');

    await closePanel(page);
    await row(page, 'E2E Bakker').getByRole('button', { name: 'E2E Bakker', exact: true }).click();
    await openAdvanced(page);
    await expect(editor(page).getByLabel('Gelegenheid')).toHaveValue('Verjaardag');
    await editor(page)
      .getByLabel(/^Personen/)
      .fill('3');
    await editor(page).getByLabel('Gelegenheid').fill('Jubileum');
    // FEAT-024 P5: each change saves itself when the field is left — no Save button.
    await editor(page).getByLabel('Gelegenheid').press('Tab');
    await expect(editor(page).getByText('Alle wijzigingen opgeslagen')).toBeVisible();
    await expect(row(page, 'E2E Bakker')).toContainText('Jubileum');
    await expect(row(page, 'E2E Bakker').getByRole('cell').nth(2)).toHaveText('3');

    await editor(page).getByRole('tab', { name: 'Historie' }).click();
    // FEAT-016 item 9: the history names what happened and shows old → new.
    await expect(editor(page).getByText('Reservering aangemaakt', { exact: true })).toBeVisible();
    await expect(editor(page).getByText('Groepsgrootte gewijzigd', { exact: true })).toBeVisible();
    await expect(editor(page).getByText(/^2 → 3 · /)).toBeVisible();
  });

  test('a refused change leaves the reservation visibly unchanged (acceptance 2)', async ({ page }) => {
    await signedIn(page, env.people.manager);
    await page.goto(day(UTRECHT, DATE));
    await create(page, { name: 'E2E Klein', time: '18:00', seat: 'S1 ' });
    await openAdvanced(page);
    await editor(page)
      .getByLabel(/^Personen/)
      .fill('6');
    // FEAT-024 P5: leaving the field saves; the refusal says why and nothing is saved.
    await editor(page)
      .getByLabel(/^Personen/)
      .press('Tab');
    await expect(editor(page).getByRole('alert')).toBeVisible();
    await expect(editor(page).getByText('Niet opgeslagen')).toBeVisible();
    await expect(row(page, 'E2E Klein').getByRole('cell').nth(2)).toHaveText('2');
    await page.reload();
    await expect(row(page, 'E2E Klein').getByRole('cell').nth(2)).toHaveText('2');
    await expect(row(page, 'E2E Klein')).toContainText('S1');
  });

  test('cancel, restore, no-show, visit and confirming a request (acceptance 1)', async ({ page }) => {
    await signedIn(page, env.people.manager);
    await page.goto(day(UTRECHT, DATE));
    await create(page, { name: 'E2E Status', time: '20:00', seat: 'K2 ' });

    await closePanel(page);
    await row(page, 'E2E Status').getByRole('button', { name: 'Annuleren: E2E Status' }).click();
    await expect(page.getByText('Reservering geannuleerd.')).toBeVisible();
    await expect(row(page, 'E2E Status')).toContainText('Geannuleerd');
    await row(page, 'E2E Status').getByRole('button', { name: 'E2E Status', exact: true }).click();
    await openAdvanced(page);
    await editor(page).getByRole('button', { name: 'Meer acties' }).click();
    await page.getByRole('menuitem', { name: 'Terugzetten naar bevestigd' }).click();
    await expect(page.getByText('Reservering teruggezet.')).toBeVisible();
    await expect(row(page, 'E2E Status')).toContainText('Bevestigd');

    await closePanel(page);
    await row(page, 'E2E Status').getByRole('button', { name: 'Aangekomen: E2E Status' }).click();
    await expect(row(page, 'E2E Status')).toContainText('Aangekomen');
    await row(page, 'E2E Status').getByRole('button', { name: 'E2E Status', exact: true }).click();
    await editor(page).getByRole('button', { name: 'Gezeten' }).click();
    await expect(row(page, 'E2E Status')).toContainText('Aan tafel');

    await create(page, { name: 'E2E Weg', time: '20:15', seat: 'S2 ' });
    await closePanel(page);
    await row(page, 'E2E Weg').getByRole('button', { name: 'No-show: E2E Weg' }).click();
    await expect(page.getByText('Gemarkeerd als no-show.')).toBeVisible();
    await expect(row(page, 'E2E Weg')).toContainText('No-show');

    await create(page, { name: 'E2E Aanvraag', time: '18:30', request: true });
    await expect(row(page, 'E2E Aanvraag')).toContainText('Aangevraagd');
    await openAdvanced(page);
    await editor(page).getByRole('button', { name: 'Meer acties' }).click();
    await page.getByRole('menuitem', { name: 'Aanvraag bevestigen' }).click();
    await expect(page.getByText('Aanvraag bevestigd.')).toBeVisible();
    await expect(row(page, 'E2E Aanvraag')).toContainText('Bevestigd');
  });

  test('the service view keeps an arrival after midnight inside the late service, marked +1 (acceptances 4 and 6)', async ({
    page,
  }) => {
    await signedIn(page, env.people.manager);
    await page.goto(day(UTRECHT, DATE));
    await create(page, { name: 'E2E Nacht', time: '00:30 +1', occasion: 'Afscheid' });
    await expect(row(page, 'E2E Nacht').getByRole('cell').first()).toHaveText('00:30+1');

    await closePanel(page);
    await chooseView(page, 'Meer opties', 'Per dienst');
    await page.getByRole('button', { name: /^Laat · 22:00–01:00 \+1/ }).click();
    await expect(row(page, 'E2E Nacht')).toContainText('00:30+1');
    await expect(row(page, 'E2E Nacht')).toContainText('Afscheid');
    await expect(row(page, 'E2E Bakker')).toHaveCount(0);
    await page.getByRole('button', { name: /^Diner · 17:00–21:45/ }).click();
    await expect(row(page, 'E2E Nacht')).toHaveCount(0);
    await expect(row(page, 'E2E Bakker')).toHaveCount(1);
  });

  test('the time matrix shows the bookings per table and opens one', async ({ page }) => {
    await signedIn(page, env.people.manager);
    await page.goto(day(UTRECHT, DATE, '&view=matrix'));
    const block = page.getByRole('button', { name: /^E2E Bakker, 19:00/ });
    await expect(block).toBeVisible();
    await expect(page.getByLabel(/^Tafel K1/)).toContainText('E2E Bakker');
    await block.click();
    await expect(editor(page).getByRole('heading', { level: 2, name: 'E2E Bakker' })).toBeVisible();
  });

  test('dragging in the time matrix: onto a taken table offers a swap, a shorter stay saved (block B26; RES-011; FEAT-024 P2)', async ({
    page,
  }) => {
    await signedIn(page, env.people.manager);
    await page.goto(day(UTRECHT, DATE));
    await create(page, { name: 'E2E Sleep', time: '17:00', seat: 'K1 ', party: 2 });
    await create(page, { name: 'E2E Bezet', time: '17:00', seat: 'K2 ', party: 2 });
    await page.goto(day(UTRECHT, DATE, '&view=matrix'));
    const k1 = page.getByLabel(/^Tafel K1,/);
    const k2 = page.getByLabel(/^Tafel K2,/);
    const sleep = () => page.getByRole('button', { name: /^E2E Sleep, 17:00/ });
    await expect(k1).toContainText('E2E Sleep');

    // Move onto K2, where E2E Bezet sits at the same time: FEAT-024 P2 asks to swap.
    const drop = async () => {
      const from = (await sleep().boundingBox())!;
      const lane = (await k2.boundingBox())!;
      await page.mouse.move(from.x + 10, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(from.x + 14, from.y + from.height / 2 + 4);
      await page.mouse.move(from.x + 10, lane.y + lane.height / 2, { steps: 5 });
      await page.mouse.up();
    };
    await drop();
    const bar = page.locator('.movebar');
    await expect(bar).toContainText('Wisselen met tafel K2?');
    await expect(bar).toContainText('E2E Bezet');
    // "Do not move" changes nothing; nothing is reported saved.
    await bar.getByRole('button', { name: 'Nee' }).click();
    await expect(bar).toHaveCount(0);
    await expect(page.getByText('Wijzigingen opgeslagen.')).toHaveCount(0);
    await expect(k1).toContainText('E2E Sleep');
    await expect(k2).not.toContainText('E2E Sleep');
    // "Swap tables" moves both in one change on the server.
    await drop();
    await bar.getByRole('button', { name: 'Akkoord' }).click();
    await expect(page.locator('.toast', { hasText: 'E2E Sleep zit nu op K2' })).toBeVisible();
    await page.reload();
    await expect(k2).toContainText('E2E Sleep');
    await expect(k1).toContainText('E2E Bezet');
    await expect(k1).not.toContainText('E2E Sleep');

    // Drag the right edge two columns back: a shorter stay fits and is saved.
    const grip = sleep().locator('[data-grip]');
    const edge = (await grip.boundingBox())!;
    const before = (await sleep().boundingBox())!.width;
    await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
    await page.mouse.down();
    await page.mouse.move(edge.x + edge.width / 2 - 130, edge.y + edge.height / 2, { steps: 5 });
    await page.mouse.up();
    await expect(page.locator('.toast', { hasText: 'Wijzigingen opgeslagen.' })).toBeVisible();
    await page.reload();
    await expect.poll(async () => (await sleep().boundingBox())!.width).toBeLessThan(before);
  });
});

test('an ambiguous autumn time shows both occurrences inline; the chosen one is stored (acceptance 7)', async ({
  page,
}) => {
  await signedIn(page, env.people.admin);
  // The next night the clocks go back in the Netherlands; Amersfoort serves all day.
  const autumn = `${Number(DATE.slice(0, 4)) + (DATE.slice(5) > '10-25' ? 1 : 0)}-10-31`;
  const lastSunday = (() => {
    const d = new Date(`${autumn}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - d.getUTCDay());
    return d.toISOString().slice(0, 10);
  })();
  await page.goto(day(AMERSFOORT, lastSunday, '&r=new'));
  // FEAT-023: the full editor is behind "E-mail en arrangement" → "Open all options" in the quick panel.
  await page
    .locator('.qp')
    .getByRole('button', { name: /^(E-mail en arrangement|Email and type)/ })
    .click();
  await page.getByRole('button', { name: /^(Alle opties openen|Open all options)$/ }).click();
  await choose(editor(page).getByLabel(/^Tijd/), '02:30');
  await editor(page).getByLabel(/^Naam/).fill('E2E Klokwissel');
  await editor(page).getByRole('button', { name: 'Opslaan als reservering' }).click();
  await expect(editor(page).getByText(/komt die nacht twee keer voor/)).toBeVisible();
  await expect(editor(page).getByRole('button', { name: /02:30 de eerste keer \(zomertijd, UTC\+2\)/ })).toBeVisible();
  const saved = page.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url().endsWith('/reservations') && r.ok(),
  );
  await editor(page)
    .getByRole('button', { name: /02:30 de tweede keer \(wintertijd, UTC\+1\)/ })
    .click();
  const body = (await (await saved).json()) as { reservation: { startAt: string } };
  expect(body.reservation.startAt).toBe(`${lastSunday}T01:30:00.000Z`);
  await expect(page.getByText('Reservering opgeslagen.')).toBeVisible();
});

test('Floor Staff see the day and service views with visit actions only; the API refuses the rest (acceptance 5)', async ({
  browser,
}) => {
  // A manager books, in the full form, the guest the Floor Staff member will welcome.
  const managerContext = await browser.newContext();
  const manager = await managerContext.newPage();
  await signedIn(manager, env.people.manager);
  await manager.goto(day(UTRECHT, DATE));
  await create(manager, { name: 'E2E Vloer', time: '19:30', seat: 'S2 ' });
  await managerContext.close();

  const context = await browser.newContext();
  const page = await context.newPage();
  await signedIn(page, env.people.floorStaff);
  await page.goto(day(UTRECHT, DATE));
  await expect(row(page, 'E2E Vloer')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Reservering', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Annuleren:/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^No-show:/ })).toHaveCount(0);
  await row(page, 'E2E Vloer').getByRole('button', { name: 'Aangekomen: E2E Vloer' }).click();
  await expect(row(page, 'E2E Vloer')).toContainText('Aangekomen');

  await row(page, 'E2E Vloer').getByRole('button', { name: 'E2E Vloer', exact: true }).click();
  // The simple panel: the next step only, nothing to change and no full editor (DR-202).
  await expect(editor(page).getByRole('button', { name: 'Wijzigen' })).toHaveCount(0);
  await expect(editor(page).getByRole('button', { name: 'Geavanceerd' })).toHaveCount(0);
  await expect(editor(page).getByRole('button', { name: 'Meer acties' })).toHaveCount(0);
  await expect(editor(page).getByRole('button', { name: 'Gezeten' })).toBeVisible();

  await closePanel(page);
  await chooseView(page, 'Meer opties', 'Per dienst');
  await page.getByRole('button', { name: /^Diner · 17:00–21:45/ }).click();
  await expect(row(page, 'E2E Vloer')).toHaveCount(1);

  // The controls are absent, and the server refuses the mutations anyway.
  const statuses = await page.evaluate(
    async ({ location, date }) => {
      const csrf = decodeURIComponent(document.cookie.match(/__Host-guestit_csrf=([^;]+)/)?.[1] ?? '');
      const me = (await (await fetch('/api/me')).json()) as { memberships: { organisationId: string }[] };
      const base = `/api/orgs/${me.memberships[0]!.organisationId}/locations/${location}/reservations`;
      const send = async (method: string, path: string, body: unknown) =>
        (
          await fetch(`${base}${path}`, {
            method,
            headers: {
              'content-type': 'application/json',
              'X-CSRF-Token': csrf,
              'Idempotency-Key': crypto.randomUUID(),
            },
            body: JSON.stringify(body),
          })
        ).status;
      const items = (
        (await (await fetch(`${base}?businessDate=${date}`)).json()) as { items: { id: string; version: number }[] }
      ).items;
      const target = items[0]!;
      return [
        await send('POST', '', {
          date,
          time: '19:00',
          partySize: 2,
          channel: 'counter',
          source: 'phone',
          guest: { name: 'X' },
        }),
        await send('PATCH', `/${target.id}`, { version: target.version, patch: { partySize: 3 } }),
        await send('POST', `/${target.id}/cancel`, { version: target.version }),
      ];
    },
    { location: UTRECHT, date: DATE },
  );
  expect(statuses).toEqual([403, 403, 403]);
  await context.close();
});

test('the waitlist: add, offer, the answers and book now (RES-009)', async ({ page }) => {
  await signedIn(page, env.people.admin);
  await page.goto(`/l/${AMERSFOORT}/waitlist`);
  await expect(page.getByRole('heading', { level: 1, name: 'Wachtlijst' })).toBeVisible();
  const add = async (name: string) => {
    await page.getByRole('button', { name: 'Gast toevoegen' }).first().click();
    await page.getByLabel(/^Naam/).fill(name);
    await page.getByLabel('Telefoon').fill('+31612345678');
    await page.getByRole('button', { name: 'Gast toevoegen' }).last().click();
    await expect(page.getByText('Gast op de wachtlijst gezet.')).toBeVisible();
  };

  await add('E2E Wachter');
  await page.getByRole('button', { name: 'Tafel aanbieden' }).click();
  await expect(page.getByText(/^Tafel A\d aangeboden\. Bel de gast\.$/)).toBeVisible();
  await page.getByRole('button', { name: 'Gast wil niet' }).click();
  await expect(page.getByText('Aanbod ingetrokken; de gast blijft op de lijst.')).toBeVisible();
  await page.getByRole('button', { name: 'Tafel aanbieden' }).click();
  await page.getByRole('button', { name: 'Gast komt' }).click();
  await expect(page.getByText(/^De gast zit aan tafel A\d\.$/)).toBeVisible();
  await expect(page.getByRole('table', { name: 'Wachtlijst' }).getByText('E2E Wachter')).toHaveCount(0);

  await add('E2E Direct');
  await page.getByRole('button', { name: 'Direct inboeken' }).click();
  await expect(page.getByText(/^Reservering om \d\d:\d\d aangemaakt\.$/)).toBeVisible();

  await add('E2E Weggaan');
  await page.getByRole('button', { name: 'Van de lijst halen' }).click();
  await expect(page.getByText('Gast van de wachtlijst gehaald.')).toBeVisible();
  await expect(page.getByRole('table', { name: 'Wachtlijst' }).getByText('E2E Weggaan')).toHaveCount(0);
});

test('every screen of the block in English (acceptance 9)', async ({ page }) => {
  await signedIn(page, env.people.admin);
  await page.goto(day(UTRECHT, DATE));
  await language(page, 'English');
  await expect(page.getByRole('heading', { level: 1, name: 'Reservations' })).toBeVisible();
  await expect(list(page).getByRole('columnheader', { name: 'Guest', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Reservation', exact: true }).first().click();
  // FEAT-023: the full editor is behind "E-mail en arrangement" → "Open all options" in the quick panel.
  await page
    .locator('.qp')
    .getByRole('button', { name: /^(E-mail en arrangement|Email and type)/ })
    .click();
  await page.getByRole('button', { name: /^(Alle opties openen|Open all options)$/ }).click();
  await expect(editor(page).getByRole('heading', { name: 'New reservation' })).toBeVisible();
  await choose(editor(page).getByLabel(/^Time/), '21:00');
  await editor(page).getByLabel(/^Name/).fill('E2E English');
  await editor(page).getByLabel('Occasion').fill('Anniversary');
  await editor(page).getByRole('button', { name: 'Save as reservation' }).click();
  await expect(page.getByText('Reservation saved.')).toBeVisible();
  await expect(row(page, 'E2E English')).toContainText('Anniversary');
  await expect(row(page, 'E2E English')).toContainText('Confirmed');
  await closePanel(page);
  await chooseView(page, 'More options', 'Per service');
  await expect(page.getByRole('button', { name: /^Laat · 22:00–01:00 \+1/ })).toBeVisible();
  // The time matrix shows one day: in the service view its button is disabled.
  const views = page.getByRole('group', { name: 'List or time matrix' });
  await expect(views.getByRole('button', { name: 'Time matrix' })).toBeDisabled();
  await chooseView(page, 'More options', 'All day');
  await views.getByRole('button', { name: 'Time matrix' }).click();
  await expect(page.getByRole('button', { name: /^E2E English, 21:00/ })).toBeVisible();
  await page.goto(`/l/${UTRECHT}/waitlist`);
  await expect(page.getByRole('heading', { level: 1, name: 'Waiting list' })).toBeVisible();
  // No raw key anywhere on the screens.
  await expect(page.locator('body')).not.toContainText(/\b(res|wait|day|shell)\.[a-z]+\.[a-zA-Z]/);
  // Back to Dutch for the other tests.
  await language(page, 'Nederlands');
});

test('the day view with 1,000 reservations is interactive within 1 s (acceptance 8)', async ({ page }) => {
  await signedIn(page, env.people.manager);
  await page.goto(day(UTRECHT, env.dates.busy));
  // Measured in the browser, frame by frame, so the test's own polling does not count:
  // from the moment the day's reservations arrived to the moment all 1,000 rows are on screen …
  const rendered = await page.evaluate(
    (busy) =>
      new Promise<number>((resolve) => {
        const check = () => {
          const rows = document.querySelectorAll('table.tbl tbody tr').length;
          const entry = performance
            .getEntriesByType('resource')
            .find((e) => e.name.includes('/reservations?businessDate=') && e.name.includes(busy)) as
            PerformanceResourceTiming | undefined;
          if (rows === 1000 && entry) resolve(performance.now() - entry.responseEnd);
          else requestAnimationFrame(check);
        };
        check();
      }),
    env.dates.busy,
  );
  // … and from a click on a guest to the open editor.
  const opened = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const button = [...document.querySelectorAll<HTMLButtonElement>('button.rowlink')].find(
          (b) => b.textContent === 'Drukte 0500',
        )!;
        const started = performance.now();
        button.click();
        const check = () => {
          const heading = document.querySelector('.edcard h2');
          if (heading?.textContent === 'Drukte 0500') resolve(performance.now() - started);
          else requestAnimationFrame(check);
        };
        check();
      }),
  );
  await expect(list(page).getByRole('row')).toHaveCount(1001);
  console.warn(
    `day view, 1000 reservations: on screen ${rendered.toFixed(0)} ms after the data arrived; editor open ${opened.toFixed(0)} ms after the click`,
  );
  expect(rendered).toBeLessThan(1000);
  expect(opened).toBeLessThan(1000);
});

const WIDTHS = [
  { width: 390, height: 844 },
  { width: 1024, height: 768 },
  { width: 1180, height: 820 },
];

for (const viewport of WIDTHS) {
  test(`the editor scrolls to its last field and footer at ${viewport.width} px (acceptance 10; DEF-003, DEF-004)`, async ({
    browser,
  }) => {
    // Book (or open) the guest at desktop width, then look at the open editor on the narrow screen,
    // where the panel takes the place of the list.
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await signedIn(page, env.people.manager);
    await page.goto(day(UTRECHT, DATE));
    const name = 'Annemarie van den Berg-Oosterhout';
    // The day may still be empty (this test does not rely on others having booked): then there is no table yet.
    await expect(list(page).or(page.getByRole('heading', { level: 2, name: 'Geen reserveringen' }))).toBeVisible();
    if ((await row(page, name).count()) === 0) await create(page, { name, time: '17:30' });
    else await row(page, name).getByRole('button', { name, exact: true }).click();
    await page.setViewportSize(viewport);
    // At phone width wait for the phone screen itself, so the editor found below is the remounted one.
    if (viewport.width < 600) await expect(page.locator('.phonebookings')).toBeVisible();
    await openAdvanced(page);
    const note = editor(page).getByLabel('Notitie voor het team');
    // At phone width the screen becomes Bookings (FEAT-017) and the editor mounts again: wait for it.
    await expect(note).toBeVisible();
    // Scroll and check again if the panel is rebuilt meanwhile (a detached field cannot be scrolled).
    await expect(async () => {
      await note.scrollIntoViewIfNeeded({ timeout: 1000 });
      await expect(note).toBeInViewport({ timeout: 1000 });
    }).toPass({ timeout: 10_000 });
    // FEAT-024 P5: no Save button any more; the footer ("+ Add") must be reachable.
    await expect(editor(page).getByRole('button', { name: 'Toevoegen', exact: true })).toBeInViewport();
    const heading = editor(page).getByRole('heading', { level: 2, name });
    await expect(heading).toBeInViewport();
    // The whole name is readable: nothing of it is cut off.
    expect(await heading.evaluate((h) => h.scrollWidth <= h.clientWidth + 1)).toBe(true);
    // Nothing of the reservations screen sticks out sideways (on a phone: Bookings, FEAT-017).
    expect(await page.locator('.resscreen, .phonebookings').evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(
      true,
    );
    await context.close();
  });
}

test('at 1024 px with the forecast and "zonder tafel" pills the header wraps instead of sticking out (DR-104; block B26)', async ({
  page,
}) => {
  // The forecast needs months of history; its answer is stubbed so the real pill appears (block B21b).
  await page.route('**/api/**/predictions?*', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      response,
      json: { ...body, expected: { reservations: 24, noShows: 1.4, cancellations: 2.6 } },
    });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await signedIn(page, env.people.manager);
  // A day of its own (the day after the flow date), so the other tests' bookings never fill its zones.
  const own = new Date(`${DATE}T12:00:00Z`);
  own.setUTCDate(own.getUTCDate() + 1);
  await page.goto(day(UTRECHT, own.toISOString().slice(0, 10)));
  await expect(page.locator('#day-title')).toBeVisible();
  const name = 'Rozemarijn Zonder-Tafel';
  if ((await row(page, name).count()) === 0) await create(page, { name, time: '19:00', request: true });
  else await row(page, name).getByRole('button', { name, exact: true }).click();
  await page.setViewportSize({ width: 1024, height: 768 });
  // OS-002 § 8.2: one compact row; "N without table" and the forecast are in Meer opties.
  expect(await page.locator('.resscreen').evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
  await closePanel(page);
  await page.getByRole('button', { name: /^Meer opties/ }).click();
  await expect(
    page
      .getByRole('group', { name: 'Meer opties' })
      .getByRole('button', { name: /zonder tafel/ })
      .first(),
  ).toBeInViewport({ ratio: 1 });
  // The forecast is the last row of a long menu: it scrolls into view inside the menu and is then whole.
  await page.getByTestId('day-forecast').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('day-forecast')).toBeInViewport({ ratio: 1 });
});

test('Week and Month show the figures per day from the server; a day opens the day (FEAT-024 P3)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signedIn(page, env.people.manager);
  await page.goto(day(UTRECHT, DATE));
  await expect(page.locator('#day-title')).toBeVisible();
  // OS-002 § 8.2: Dag/Week/Maand is a select list.
  const period = page.getByRole('combobox', { name: 'Periode' });
  await period.selectOption('week');
  const week = page.getByTestId('period-week');
  await expect(week.locator('.pw-dag')).toHaveCount(7);
  // The flow date has bookings from the other tests: its card counts them.
  const card = week
    .getByRole('button', { name: /reservering/ })
    .filter({ hasText: /[1-9]\d* gast/ })
    .first();
  await expect(card).toBeVisible();
  // The search is a day action in Meer opties, not in the toolbar.
  await expect(page.getByRole('button', { name: 'Zoek een gast of tafel' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Volgende week' }).click();
  await page.getByRole('button', { name: 'Vorige week' }).click();
  await period.selectOption('month');
  const month = page.getByTestId('period-month');
  await expect(month.locator('.pw-cel').first()).toBeVisible();
  expect((await month.locator('.pw-cel').count()) % 7).toBe(0);
  await month.locator('.pw-cel:not(.buiten)').first().click();
  await expect(period).toHaveValue('day');
  await expect(page.getByTestId('period-month')).toHaveCount(0);
});
