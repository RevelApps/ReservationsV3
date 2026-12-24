import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { buildOpenApiDocument } from '../openapi/registry.ts';
import {
  buttonTextColour,
  contrastRatio,
  defaultWidgetDesign,
  parseStoredWidgetDesign,
  SaveWidgetDraftRequest,
  storableWidgetDesign,
  WidgetDesign,
  WidgetDesignResponse,
  WidgetDesignState,
  WidgetDesignStateResponse,
  WidgetPackage,
} from './widget-design.ts';

// FEAT-021: the design document, its starting value and the automatic button text (AC-5).

const hex = (r: number, g: number, b: number) =>
  `#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`.toUpperCase();

describe('the widget design', () => {
  it('starts from the look settings and is a valid design', () => {
    const design = defaultWidgetDesign({ accent: '#1f5f4a', headings: 'serif', corners: 16 });
    expect(WidgetDesign.parse(design)).toEqual(design);
    expect(design.palette).toMatchObject({ button: '#1F5F4A', accent: '#1F5F4A', page: null });
    expect(design.font).toBe('classic_serif');
    expect(design.corners).toBe(16);
    expect(defaultWidgetDesign({ accent: 'not a colour', headings: 'sans', corners: 8 }).palette.button).toBe(
      '#7D7B57',
    );
  });

  it('refuses unknown fields and values out of range', () => {
    const design = defaultWidgetDesign({ accent: '#7D7B57', headings: 'sans', corners: 12 });
    expect(WidgetDesign.safeParse({ ...design, extra: 1 }).success).toBe(false);
    expect(WidgetDesign.safeParse({ ...design, corners: 25 }).success).toBe(false);
    expect(WidgetDesign.safeParse({ ...design, palette: { ...design.palette, page: 'white' } }).success).toBe(false);
    expect(WidgetDesign.safeParse({ ...design, texts: { nl: { title: 'x'.repeat(81) } } }).success).toBe(false);
  });

  it('a welcome text per language: optional, trimmed, at most 500 characters (ZC item 10)', () => {
    const design = defaultWidgetDesign({ accent: '#7D7B57', headings: 'sans', corners: 12 });
    // Codex finding 1: the starting design carries no welcome key, so code without item 10 still reads it.
    expect('welcome' in design).toBe(false);
    expect(WidgetDesign.parse(design).welcome).toBeUndefined();
    const parsed = WidgetDesign.parse({
      ...design,
      welcome: { nl: '  Welkom!\nFijn dat je er bent.  ', en: 'Welcome' },
    });
    expect(parsed.welcome).toEqual({ nl: 'Welkom!\nFijn dat je er bent.', en: 'Welcome' });
    expect(WidgetDesign.safeParse({ ...design, welcome: { nl: 'x'.repeat(500) } }).success).toBe(true);
    expect(WidgetDesign.safeParse({ ...design, welcome: { nl: 'x'.repeat(501) } }).success).toBe(false);
    expect(WidgetDesign.safeParse({ ...design, welcome: { xx: 'Hallo' } }).success).toBe(false);
  });

  it('a stored design keeps no empty welcome, so the previous release still reads it (ZC item 10, Codex 1)', () => {
    const design = defaultWidgetDesign({ accent: '#7D7B57', headings: 'sans', corners: 12 });
    // The previous release's reader: the same strict schema without the welcome field.
    const previous = WidgetDesign.omit({ welcome: true });
    expect(previous.safeParse({ ...design, welcome: {} }).success).toBe(false);
    expect(previous.safeParse(design).success).toBe(true);

    for (const welcome of [{}, { nl: '' }, { nl: '', en: '' }]) {
      const stored = storableWidgetDesign(WidgetDesign.parse({ ...design, welcome }));
      expect('welcome' in stored).toBe(false);
      expect(previous.safeParse(JSON.parse(JSON.stringify(stored))).success).toBe(true);
    }
    const kept = storableWidgetDesign(WidgetDesign.parse({ ...design, welcome: { nl: ' ', en: 'Welcome' } }));
    expect(kept.welcome).toEqual({ en: 'Welcome' });
  });

  it('opening by itself is optional and stored only when it says something (DR-204)', () => {
    const design = defaultWidgetDesign({ accent: '#7D7B57', headings: 'sans', corners: 12 });
    expect('autoOpen' in design).toBe(false);
    const off = { desktop: false, mobile: false, exceptPaths: [] };
    expect('autoOpen' in storableWidgetDesign(WidgetDesign.parse({ ...design, autoOpen: off }))).toBe(false);
    for (const autoOpen of [
      { ...off, desktop: true },
      { ...off, mobile: true },
      { ...off, exceptPaths: ['/menukaart'] },
    ])
      expect(storableWidgetDesign(WidgetDesign.parse({ ...design, autoOpen })).autoOpen).toEqual(autoOpen);
    for (const bad of ['menukaart', '/a b', '/a?b=1', `/${'x'.repeat(120)}`])
      expect(WidgetDesign.safeParse({ ...design, autoOpen: { ...off, exceptPaths: [bad] } }).success).toBe(false);
  });

  it('reads a stored design with a welcome text and an unknown field instead of dropping it (ZC item 10, Codex 1)', () => {
    const design = defaultWidgetDesign({ accent: '#7D7B57', headings: 'sans', corners: 12 });
    // Older designs (no welcome) and designs from a later release (an extra field) both still read.
    expect(parseStoredWidgetDesign(design)).toEqual(design);
    expect(parseStoredWidgetDesign({ ...design, welcome: { nl: 'Welkom' }, later: { x: 1 } })).toEqual({
      ...design,
      welcome: { nl: 'Welkom' },
    });
    // Reading does not clean (main's tolerant reader); cleaning happens when the design is stored.
    const empty = parseStoredWidgetDesign({ ...design, welcome: { nl: '' } });
    expect(empty).toEqual({ ...design, welcome: { nl: '' } });
    expect(storableWidgetDesign(empty!)).toEqual(design);
    // A design that is not one still does not read.
    expect(parseStoredWidgetDesign({ ...design, corners: 99 })).toBeNull();
    expect(parseStoredWidgetDesign(null)).toBeNull();
    // Requests stay strict.
    expect(WidgetDesign.safeParse({ ...design, later: 1 }).success).toBe(false);
  });

  it('the API contract does not require a welcome text (ZC item 10, Codex 2)', () => {
    const doc = buildOpenApiDocument('test') as unknown as {
      components: {
        schemas: Record<string, { required?: string[]; properties?: Record<string, { required?: string[] }> }>;
      };
    };
    const schemas = doc.components.schemas;
    const draftDesign = schemas.SaveWidgetDraftRequest!.properties!.design!;
    expect(draftDesign.required).toContain('texts');
    expect(draftDesign.required).not.toContain('welcome');
    expect(schemas.WidgetDesign!.required).not.toContain('welcome');
  });

  it('a package price may say per person or per reservation; an older package reads without it (ZC item 9)', () => {
    const design = defaultWidgetDesign({ accent: '#7D7B57', headings: 'sans', corners: 12 });
    const TYPE = '0190a000-0000-7000-8000-000000000001';
    const withItem = (item: Record<string, unknown>) => ({
      ...design,
      packages: { ...design.packages, items: { [TYPE]: item } },
    });
    const old = WidgetDesign.parse(withItem({ description: {}, priceCents: 6500, photo: null }));
    // An older package reads without a basis: the key stays absent (no default).
    expect('priceBasis' in old.packages.items[TYPE]!).toBe(false);
    const perPerson = WidgetDesign.parse(withItem({ description: {}, priceCents: 6500, priceBasis: 'per_person' }));
    expect(perPerson.packages.items[TYPE]).toEqual({
      description: {},
      priceCents: 6500,
      priceBasis: 'per_person',
      photo: null,
    });
    const unknown = withItem({ description: {}, priceCents: 6500, priceBasis: 'per_table' });
    expect(WidgetDesign.safeParse(unknown).success).toBe(false);
  });

  it('a package without a basis is stored without the key, so a release without item 9 still reads it (ZC item 9)', () => {
    const design = defaultWidgetDesign({ accent: '#7D7B57', headings: 'sans', corners: 12 });
    // The starting design names no basis anywhere.
    expect(JSON.stringify(storableWidgetDesign(design))).not.toContain('priceBasis');
    const [NONE, NULL, PER_PERSON] = [
      '0190a000-0000-7000-8000-000000000001',
      '0190a000-0000-7000-8000-000000000002',
      '0190a000-0000-7000-8000-000000000003',
    ];
    const parsed = WidgetDesign.parse({
      ...design,
      packages: {
        ...design.packages,
        items: {
          [NONE]: { description: {}, priceCents: 6500 },
          [NULL]: { description: {}, priceCents: 6500, priceBasis: null },
          [PER_PERSON]: { description: {}, priceCents: 6500, priceBasis: 'per_person' },
        },
      },
    });
    const stored = JSON.parse(JSON.stringify(storableWidgetDesign(parsed))) as WidgetDesign;
    expect(stored.packages.items[NONE]).toEqual({ description: {}, priceCents: 6500, photo: null });
    expect(stored.packages.items[NULL]).toEqual({ description: {}, priceCents: 6500, photo: null });
    expect(stored.packages.items[PER_PERSON]).toEqual({
      description: {},
      priceCents: 6500,
      priceBasis: 'per_person',
      photo: null,
    });
    // The previous release's strict reader reads the packages without a basis.
    const { priceBasis: _p, ...previousPackage } = WidgetPackage.shape;
    const previous = z.strictObject(previousPackage);
    expect(previous.safeParse(stored.packages.items[NONE]).success).toBe(true);
    expect(previous.safeParse(stored.packages.items[NULL]).success).toBe(true);
    expect(previous.safeParse(parsed.packages.items[NULL]).success).toBe(false);
  });

  it('the API contract does not require a price basis (ZC item 9)', () => {
    const found: string[][] = [];
    const walk = (node: unknown) => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (!node || typeof node !== 'object') return;
      const schema = node as { properties?: Record<string, unknown>; required?: string[] };
      if (schema.properties && 'priceBasis' in schema.properties) found.push(schema.required ?? []);
      Object.values(node).forEach(walk);
    };
    walk(buildOpenApiDocument('test'));
    expect(found.length).toBeGreaterThan(0);
    for (const required of found) {
      expect(required).toContain('priceCents');
      expect(required).not.toContain('priceBasis');
    }
  });

  describe('reading a stored design (ZC tolerant read)', () => {
    // A design with a value other than the default nearly everywhere, so that
    // "kept" cannot pass by falling back to the starting design.
    const PACKAGE = '0190a000-0000-7000-8000-0000000000a1';
    const PHOTO = '0190a000-0000-7000-8000-0000000000b2';
    const stored = (): WidgetDesign =>
      WidgetDesign.parse({
        ...defaultWidgetDesign({ accent: '#1F5F4A', headings: 'serif', corners: 16 }),
        layout: 'cards',
        logo: { height: 64, background: '#112233', bar: true, centred: true, image: PHOTO },
        top: { variant: 'photo', photo: PHOTO, height: 240, zoom: 150, x: 20, y: 80 },
        packages: {
          columns: 2,
          photo: 'left',
          items: {
            [PACKAGE]: { description: { nl: 'Drie gangen', en: 'Three courses' }, priceCents: 3950, photo: PHOTO },
          },
        },
        palette: {
          button: '#1E3A5F',
          accent: '#A8761F',
          page: '#FAF7F2',
          card: null,
          text: '#222222',
          heading: null,
          bar: '#000000',
        },
        buttonText: 'auto',
        font: 'modern_serif',
        texts: { nl: { title: 'Reserveer', button: 'Boek' }, en: { title: 'Book a table' } },
        placement: 'embedded',
        floatingCorner: 'left',
        identity: { name: 'Het Restaurant', sub: 'Aan het water' },
        email: {
          logo: { height: 48, background: null, bar: true, centred: false, image: PHOTO },
          heading: { nl: 'Tot snel!' },
          intro: { en: 'See you soon.' },
          promotion: {
            enabled: true,
            photo: PHOTO,
            title: { nl: 'Proeverij' },
            text: { nl: 'Vijf gangen.' },
            button: { nl: 'Bekijk' },
            url: 'https://restaurant.example/proeverij',
          },
        },
      });
    /** The stored JSON with `extra` merged in at `path` (a later release's field). */
    const withExtra = (path: string[], extra: Record<string, unknown>) => {
      const json = JSON.parse(JSON.stringify(stored())) as Record<string, unknown>;
      let at = json;
      for (const key of path) at = at[key] as Record<string, unknown>;
      Object.assign(at, extra);
      return json;
    };

    it('keeps every known value when there is an unknown top-level field', () => {
      const value = withExtra([], { later: { anything: 1 } });
      // The strict schema (requests; the reader before this change) refuses it.
      expect(WidgetDesign.safeParse(value).success).toBe(false);
      expect(parseStoredWidgetDesign(value)).toEqual(stored());
    });

    it('keeps every known value when a package has an unknown field', () => {
      const value = withExtra(['packages', 'items', PACKAGE], { deposit: 1000 });
      expect(WidgetDesign.safeParse(value).success).toBe(false);
      expect(parseStoredWidgetDesign(value)).toEqual(stored());
    });

    it('keeps every known value when a language text has an unknown field', () => {
      const value = withExtra(['texts', 'nl'], { subtitle: 'Welkom' });
      expect(WidgetDesign.safeParse(value).success).toBe(false);
      expect(parseStoredWidgetDesign(value)).toEqual(stored());
    });

    it('drops unknown fields at every level at once, and leaves the stored value as it was', () => {
      const value = withExtra([], { later: true });
      const at = (path: string[], extra: Record<string, unknown>) => {
        let target = value;
        for (const key of path) target = target[key] as Record<string, unknown>;
        Object.assign(target, extra);
      };
      at(['logo'], { shadow: true });
      at(['top'], { blur: 2 });
      at(['packages'], { order: [] });
      at(['packages', 'items', PACKAGE], { deposit: 1000 });
      at(['palette'], { border: '#FFFFFF' });
      at(['texts', 'en'], { subtitle: 'Hello' });
      at(['identity'], { tagline: 'x' });
      at(['email'], { footer: {} });
      at(['email', 'logo'], { shadow: true });
      at(['email', 'promotion'], { colour: '#000000' });
      // A language of a later release is a key the per-language records do not know either.
      at(['texts'], { xx: { title: 'Hallo' } });
      at(['email', 'heading'], { xx: 'Hallo' });
      const before = JSON.stringify(value);
      expect(parseStoredWidgetDesign(value)).toEqual(stored());
      expect(JSON.stringify(value)).toBe(before);
      // A design of the release before a field was added still reads, with its defaults.
      expect(parseStoredWidgetDesign(JSON.parse(JSON.stringify(stored())))).toEqual(stored());
    });

    it('still refuses an invalid known value, alone or next to an unknown field', () => {
      const design = stored();
      expect(parseStoredWidgetDesign({ ...design, corners: 99 })).toBeNull();
      expect(parseStoredWidgetDesign({ ...design, corners: 99, later: 1 })).toBeNull();
      expect(parseStoredWidgetDesign({ ...design, layout: 'grid' })).toBeNull();
      const badPackage = withExtra(['packages', 'items', PACKAGE], { priceCents: -1, deposit: 1000 });
      expect(parseStoredWidgetDesign(badPackage)).toBeNull();
      const badText = withExtra(['texts', 'nl'], { title: 'x'.repeat(81), subtitle: 'x' });
      expect(parseStoredWidgetDesign(badText)).toBeNull();
      expect(parseStoredWidgetDesign(withExtra(['email', 'promotion'], { url: 'http://x.example' }))).toBeNull();
      expect(
        parseStoredWidgetDesign(withExtra(['packages', 'items'], { 'not-an-id': { description: {}, priceCents: 1 } })),
      ).toBeNull();
      expect(parseStoredWidgetDesign({ ...design, palette: 'red' })).toBeNull();
      expect(parseStoredWidgetDesign(null)).toBeNull();
      expect(parseStoredWidgetDesign('design')).toBeNull();
      expect(parseStoredWidgetDesign([])).toBeNull();
    });

    it('a chosen price basis is kept here (item 9 knows it); main drops only that field', () => {
      // On main (fix/widget-design-tolerant-read) the same input is an unknown package field and
      // only it is dropped; see the test of that name there. On this branch it is a known value.
      for (const priceBasis of ['per_person', 'per_reservation'] as const) {
        const value = withExtra(['packages', 'items', PACKAGE], { priceBasis });
        const kept = stored();
        kept.packages.items[PACKAGE] = { ...kept.packages.items[PACKAGE]!, priceBasis };
        expect(parseStoredWidgetDesign(value)).toEqual(kept);
        expect(WidgetDesignResponse.parse(value)).toEqual(kept);
      }
    });

    it('API responses read by the web app are tolerant the same way; an invalid known value still fails', () => {
      const later = withExtra(['packages', 'items', PACKAGE], { deposit: 1000 });
      Object.assign(later, { later: true });
      const state = {
        draft: later,
        published: withExtra(['texts', 'nl'], { subtitle: 'x' }),
        everPublished: true,
        changed: true,
        version: 3,
        draftSavedAt: null,
        publishedAt: null,
        publishedBy: null,
      };
      expect(WidgetDesignState.safeParse(state).success).toBe(false);
      expect(WidgetDesignStateResponse.parse(state)).toEqual({ ...state, draft: stored(), published: stored() });
      expect(WidgetDesignResponse.safeParse({ ...later, corners: 99 }).success).toBe(false);
      expect(WidgetDesignResponse.safeParse(null).success).toBe(false);
      const before = JSON.stringify(later);
      WidgetDesignResponse.parse(later);
      expect(JSON.stringify(later)).toBe(before);
    });

    it('requests stay strict at every level', () => {
      for (const value of [
        withExtra([], { later: 1 }),
        withExtra(['packages', 'items', PACKAGE], { deposit: 1000 }),
        withExtra(['texts', 'nl'], { subtitle: 'x' }),
        withExtra(['email', 'promotion'], { colour: '#000000' }),
      ]) {
        expect(SaveWidgetDraftRequest.safeParse({ version: 1, design: value }).success).toBe(false);
      }
    });
  });

  it('automatic button text reaches at least 4.5:1 on every grey and a spread of colours (AC-5)', () => {
    const colours: string[] = [];
    for (let v = 0; v <= 255; v += 1) colours.push(hex(v, v, v));
    for (let r = 0; r <= 255; r += 17)
      for (let g = 0; g <= 255; g += 17) for (let b = 0; b <= 255; b += 17) colours.push(hex(r, g, b));
    for (const button of colours) {
      const ink = buttonTextColour({ buttonText: 'auto', palette: { button } as WidgetDesign['palette'] });
      expect(contrastRatio(button, ink), button).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('white and black are used as chosen', () => {
    const palette = { button: '#FFFFFF' } as WidgetDesign['palette'];
    expect(buttonTextColour({ buttonText: 'white', palette })).toBe('#FFFFFF');
    expect(buttonTextColour({ buttonText: 'black', palette })).toBe('#000000');
    expect(contrastRatio('#FFFFFF', '#000000')).toBeCloseTo(21, 5);
  });
});
