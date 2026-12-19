import { describe, expect, it } from 'vitest';
import { buttonTextColour, contrastRatio, defaultWidgetDesign, WidgetDesign } from './widget-design.ts';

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
    expect(design.welcome).toEqual({});
    const { welcome: _w, ...older } = design;
    expect(WidgetDesign.parse(older).welcome).toEqual({});
    const parsed = WidgetDesign.parse({
      ...design,
      welcome: { nl: '  Welkom!\nFijn dat je er bent.  ', en: 'Welcome' },
    });
    expect(parsed.welcome).toEqual({ nl: 'Welkom!\nFijn dat je er bent.', en: 'Welcome' });
    expect(WidgetDesign.safeParse({ ...design, welcome: { nl: 'x'.repeat(501) } }).success).toBe(false);
    expect(WidgetDesign.safeParse({ ...design, welcome: { xx: 'Hallo' } }).success).toBe(false);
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
