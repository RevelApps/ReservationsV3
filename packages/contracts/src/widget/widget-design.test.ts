import { describe, expect, it } from 'vitest';
import { buildOpenApiDocument } from '../openapi/registry.ts';
import {
  buttonTextColour,
  contrastRatio,
  defaultWidgetDesign,
  parseStoredWidgetDesign,
  storableWidgetDesign,
  WidgetDesign,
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

  it('reads a stored design with an unknown top-level field instead of dropping it (ZC item 10, Codex 1)', () => {
    const design = defaultWidgetDesign({ accent: '#7D7B57', headings: 'sans', corners: 12 });
    // Older designs (no welcome) and designs from a later release (an extra field) both still read.
    expect(parseStoredWidgetDesign(design)).toEqual(design);
    expect(parseStoredWidgetDesign({ ...design, welcome: { nl: 'Welkom' }, later: { x: 1 } })).toEqual({
      ...design,
      welcome: { nl: 'Welkom' },
    });
    expect(parseStoredWidgetDesign({ ...design, welcome: { nl: '' } })).toEqual(design);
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
