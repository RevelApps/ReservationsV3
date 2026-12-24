import { ATTACHMENT_LIMITS, type Attachment } from '@guestit/contracts';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { error, fakeApi, type Handler, LOC_A, location, me, ok, ORG, renderAdvanced } from '../../test/harness';
import { ALL_PERMISSIONS, DATE, floor, operationalDay, reservation } from '../../test/reservation-fixtures';

// Block B30 component tests: the Attachments section of the reservation
// details (FEAT-005 P4, P8, P9; register DR-91) against a fake API — paste
// (keyboard and button), the picker, the size check before sending, the scan
// states, viewing inside the panel, the inline delete confirmation, the
// messages for the server's refusals, and read-only staff. The flow against
// the real API is in e2e/attachments.e2e.ts.

const BASE = `/orgs/${ORG}/locations/${LOC_A}`;
const r1 = reservation(1);
const FILES = `${BASE}/reservations/${r1.id}/attachments`;
const page = `/l/${LOC_A}/reservations?date=${DATE}&r=${r1.id}`;

beforeEach(() => {
  localStorage.clear();
  document.cookie = '__Host-guestit_csrf=csrf-token-1; Secure; Path=/';
});
afterEach(() => vi.unstubAllGlobals());

const file = (n: number, extra: Partial<Attachment> = {}): Attachment => ({
  id: `0192f0a0-0000-7000-8000-0000000000a${n}`,
  reservationId: r1.id,
  filename: `bestand-${n}.png`,
  contentType: 'image/png',
  sizeBytes: 245_760,
  sha256: String(n).repeat(64).slice(0, 64),
  scanStatus: 'clean',
  uploadedBy: { id: '0192f0a0-0000-7000-8000-0000000000b1', name: 'Anna Bakker' },
  createdAt: '2026-11-13T10:15:00.000Z',
  ...extra,
});

function setup(options: { permissions?: string[]; items?: Attachment[]; handlers?: Record<string, Handler> } = {}) {
  let items = options.items ?? [];
  return fakeApi({
    'GET /me': () => ok(me({ locationId: LOC_A, permissions: options.permissions ?? ALL_PERMISSIONS })),
    [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
    [`GET ${BASE}/reservations`]: () => ok({ items: [r1] }),
    [`GET ${BASE}/operational-day`]: () => ok(operationalDay()),
    [`GET ${BASE}/floor`]: () => ok(floor()),
    [`GET ${FILES}`]: () => ok({ items, limits: ATTACHMENT_LIMITS, locationBytes: 1024 }),
    [`POST ${FILES}`]: () => {
      const added = file(9, { filename: 'schermafbeelding-2026-11-13-1115.png', scanStatus: 'quarantined' });
      items = [...items, added];
      return { status: 201, body: { attachment: added, duplicate: false } };
    },
    [`DELETE ${BASE}/attachments/${file(1).id}`]: () => {
      items = items.filter((a) => a.id !== file(1).id);
      return { status: 204, body: undefined };
    },
    [`GET ${BASE}/attachments/${file(1).id}/link`]: () =>
      ok({ url: `${BASE}/attachments/${file(1).id}/content?token=123.abc`, expiresAt: '2026-11-13T10:20:00.000Z' }),
    ...options.handlers,
  });
}

const section = async () => screen.findByTestId('attachments');

function pasteImage(target: EventTarget = document) {
  const image = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'image.png', { type: 'image/png' });
  const event = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
  event.clipboardData = { files: [image] };
  act(() => {
    target.dispatchEvent(event);
  });
  return { event, image };
}

describe('the Attachments section (FEAT-005 P9)', () => {
  it('lists each file with its size, uploader and time, and the count against the limit', async () => {
    setup({ items: [file(1), file(2, { contentType: 'application/pdf', filename: 'bon.pdf', sizeBytes: 2_400_000 })] });
    await renderAdvanced(page);
    const box = await section();
    await waitFor(() => expect(within(box).getByRole('heading', { name: /Bijlagen/ })).toHaveTextContent('2 van 10'));
    const rows = await within(box).findAllByTestId('attachment-row');
    expect(rows[0]).toHaveTextContent('bestand-1.png');
    expect(rows[0]).toHaveTextContent('240 kB · Anna Bakker · ');
    expect(rows[1]).toHaveTextContent('bon.pdf');
    expect(rows[1]).toHaveTextContent('2,3 MB');
  });

  it('a file waiting for its scan or blocked by it cannot be viewed', async () => {
    setup({
      items: [
        file(1, { scanStatus: 'quarantined' }),
        file(2, { scanStatus: 'infected' }),
        file(3, { scanStatus: 'failed' }),
      ],
    });
    await renderAdvanced(page);
    const rows = await within(await section()).findAllByTestId('attachment-row');
    expect(rows[0]).toHaveTextContent('Wordt gecontroleerd');
    expect(rows[1]).toHaveTextContent('Geblokkeerd: virus gevonden');
    expect(rows[2]).toHaveTextContent('Controle mislukt');
    expect(within(await section()).queryByRole('button', { name: 'Bekijken' })).not.toBeInTheDocument();
  });

  it('View expands a clean image inside the panel with a new-tab link; Hide closes it', async () => {
    const api = setup({ items: [file(1)] });
    await renderAdvanced(page);
    fireEvent.click(await within(await section()).findByRole('button', { name: 'Bekijken' }));
    const image = await screen.findByRole('img', { name: 'bestand-1.png' });
    expect(image).toHaveAttribute('src', `/api${BASE}/attachments/${file(1).id}/content?token=123.abc`);
    expect(screen.getByRole('link', { name: 'Openen in nieuw tabblad' })).toHaveAttribute('target', '_blank');
    expect(api.count(`GET ${BASE}/attachments/${file(1).id}/link`)).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Verbergen' }));
    expect(screen.queryByRole('img', { name: 'bestand-1.png' })).not.toBeInTheDocument();
  });

  it('delete asks for confirmation inline; the row disappears after it', async () => {
    const api = setup({ items: [file(1)] });
    await renderAdvanced(page);
    fireEvent.click(await within(await section()).findByRole('button', { name: 'bestand-1.png verwijderen' }));
    expect(api.count(`DELETE ${BASE}/attachments/${file(1).id}`)).toBe(0);
    const confirm = screen.getByRole('group', { name: 'Verwijderen bevestigen' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Ja, verwijderen' }));
    expect(await screen.findByText('bestand-1.png is verwijderd.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('attachment-row')).not.toBeInTheDocument());
    expect(api.count(`DELETE ${BASE}/attachments/${file(1).id}`)).toBe(1);
  });
});

describe('adding files (FEAT-005 P4)', () => {
  it('Ctrl/Cmd+V with an image attaches it as raw bytes, without a name (the server names a screenshot)', async () => {
    const api = setup();
    await renderAdvanced(page);
    await section();
    const { event, image } = pasteImage();
    expect(event.defaultPrevented).toBe(true);
    expect(await screen.findByText(/schermafbeelding-2026-11-13-1115\.png is toegevoegd/)).toBeInTheDocument();
    const call = api.calls.find((c) => c.key === `POST ${FILES}`)!;
    expect(call.body).toBe(image);
    expect(call.headers['Content-Type']).toBe('image/png');
    expect(call.headers['Idempotency-Key']).toBeTruthy();
    expect(await screen.findByText('Wordt gecontroleerd')).toBeInTheDocument();
  });

  it('a text paste into a field is left alone; a paste without an image elsewhere says so', async () => {
    const api = setup();
    await renderAdvanced(page);
    await section();
    const note = screen.getByLabelText('Notitie voor het team');
    const text = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
    text.clipboardData = { files: [] };
    act(() => {
      note.dispatchEvent(text);
    });
    expect(text.defaultPrevented).toBe(false);
    expect(screen.queryByText('Er staat geen afbeelding op het klembord.')).not.toBeInTheDocument();
    const empty = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown };
    empty.clipboardData = { files: [] };
    act(() => {
      document.body.dispatchEvent(empty);
    });
    expect(await screen.findByText('Er staat geen afbeelding op het klembord.')).toBeInTheDocument();
    expect(api.count(`POST ${FILES}`)).toBe(0);
  });

  it('the paste button reads an image from the clipboard; without permission it points to Ctrl/Cmd+V', async () => {
    const api = setup();
    const png = new Blob([new Uint8Array([0x89, 0x50])], { type: 'image/png' });
    const read = vi
      .fn()
      .mockResolvedValueOnce([{ types: ['text/plain', 'image/png'], getType: () => Promise.resolve(png) }])
      .mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'));
    vi.stubGlobal('navigator', { ...navigator, clipboard: { read } });
    await renderAdvanced(page);
    const button = await within(await section()).findByRole('button', { name: 'Plakken uit klembord' });
    fireEvent.click(button);
    await waitFor(() => expect(api.count(`POST ${FILES}`)).toBe(1));
    fireEvent.click(button);
    expect(
      await screen.findByText('Geen toegang tot het klembord. Gebruik Ctrl/Cmd+V terwijl deze reservering open is.'),
    ).toBeInTheDocument();
  });

  it('a picked file is sent with its name; one over 10 MB is refused before sending, with the limit', async () => {
    const api = setup();
    await renderAdvanced(page);
    const box = await section();
    const input = box.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input.accept).toContain('application/pdf');
    const pdf = new File(['%PDF-1.4'], 'factuur.pdf', { type: 'application/pdf' });
    fireEvent.change(input, { target: { files: [pdf] } });
    await waitFor(() => expect(api.count(`POST ${FILES}`)).toBe(1));
    expect(api.calls.find((c) => c.key === `POST ${FILES}`)!.headers['Content-Type']).toBe('application/pdf');
    const big = new File([new Uint8Array(1)], 'groot.pdf', { type: 'application/pdf' });
    Object.defineProperty(big, 'size', { value: ATTACHMENT_LIMITS.fileBytes + 1 });
    fireEvent.change(input, { target: { files: [big] } });
    expect(await screen.findByText('Een bestand mag maximaal 10 MB zijn.')).toBeInTheDocument();
    expect(api.count(`POST ${FILES}`)).toBe(1);
  });

  it.each([
    [415, 'ATTACHMENT_TYPE', 'Alleen JPEG-, PNG- en WebP-afbeeldingen en PDF-documenten kunnen worden toegevoegd.'],
    [422, 'ATTACHMENT_LIMIT_RESERVATION', 'Een reservering kan maximaal 10 bijlagen hebben.'],
    [422, 'ATTACHMENT_LIMIT_LOCATION', 'Deze locatie heeft haar 2 GB voor bijlagen gebruikt.'],
    [503, 'ATTACHMENTS_UNAVAILABLE', 'Bijlagen zijn op dit moment niet beschikbaar.'],
  ])('the server’s %i %s is explained', async (status, code, message) => {
    setup({ handlers: { [`POST ${FILES}`]: () => error(status, code) } });
    await renderAdvanced(page);
    await section();
    pasteImage();
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
  });

  it('the same file again says it is already attached', async () => {
    setup({
      items: [file(1)],
      handlers: { [`POST ${FILES}`]: () => ok({ attachment: file(1), duplicate: true }) },
    });
    await renderAdvanced(page);
    await section();
    pasteImage();
    expect(await screen.findByText('Dit bestand hangt al aan deze reservering.')).toBeInTheDocument();
  });
});

describe('permissions (FEAT-005 P8)', () => {
  it('reservation.read without reservation.modify: view only — no paste, picker or delete', async () => {
    const api = setup({ items: [file(1)], permissions: ['location.read', 'reservation.read', 'settings.modify'] });
    await renderAdvanced(page);
    const box = await section();
    expect(await within(box).findByRole('button', { name: 'Bekijken' })).toBeInTheDocument();
    expect(within(box).queryByRole('button', { name: 'Plakken uit klembord' })).not.toBeInTheDocument();
    expect(box.querySelector('input[type="file"]')).toBeNull();
    expect(within(box).queryByRole('button', { name: /verwijderen/ })).not.toBeInTheDocument();
    pasteImage();
    expect(api.count(`POST ${FILES}`)).toBe(0);
  });

  it('in English', async () => {
    const api = fakeApi({
      'GET /me': () => ok(me({ locationId: LOC_A, permissions: ALL_PERMISSIONS, locale: 'en' })),
      [`GET /orgs/${ORG}/locations`]: () => ok({ items: [location(LOC_A, 'Noord Utrecht')] }),
      [`GET ${BASE}/reservations`]: () => ok({ items: [r1] }),
      [`GET ${BASE}/operational-day`]: () => ok(operationalDay()),
      [`GET ${BASE}/floor`]: () => ok(floor()),
      [`GET ${FILES}`]: () =>
        ok({ items: [file(1, { scanStatus: 'quarantined' })], limits: ATTACHMENT_LIMITS, locationBytes: 0 }),
    });
    await renderAdvanced(page);
    const box = await section();
    await waitFor(() => expect(within(box).getByRole('heading', { name: /Attachments/ })).toHaveTextContent('1 of 10'));
    expect(await within(box).findByText('Being checked')).toBeInTheDocument();
    expect(within(box).getByRole('button', { name: 'Paste from clipboard' })).toBeInTheDocument();
    expect(api.count(`GET ${FILES}`)).toBeGreaterThan(0);
  });
});
