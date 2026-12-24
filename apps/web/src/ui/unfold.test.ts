import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clipFrom, unfold, UNFOLD } from './unfold';

const box = (left: number, top: number, width: number, height: number) => ({
  left,
  top,
  width,
  height,
  right: left + width,
  bottom: top + height,
});

afterEach(() => vi.unstubAllGlobals());

describe('the motion of the widget button', () => {
  it('has the times and the curve of the website widget', () => {
    const embed = readFileSync(resolve(__dirname, '../../public/embed.js'), 'utf8');
    expect(embed).toContain(`var EASE = '${UNFOLD.ease}'`);
    expect(embed).toContain(`var OPEN_MS = ${UNFOLD.openMs}`);
    expect(embed).toContain(`var CLOSE_MS = ${UNFOLD.closeMs}`);
  });

  it('starts at the shape of the button', () => {
    expect(clipFrom(box(1000, 500, 440, 300), box(1160, 716, 264, 52))).toBe('inset(216px 16px 32px 160px round 26px)');
  });

  it('stays inside a panel lower than the button, and works without a button', () => {
    expect(clipFrom(box(0, 780, 390, 20), box(12, 700, 260, 52))).toBe('inset(0px 118px 19px 12px round 26px)');
    expect(clipFrom(box(0, 0, 390, 400), null)).toBe('inset(40% 0px 0px 0px round 20px)');
  });

  it('is done at once when the device asks for no motion', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const panel = document.createElement('div');
    panel.animate = vi.fn();
    const done = vi.fn();
    unfold(panel, null, null, 'close', done);
    expect(done).toHaveBeenCalledOnce();
    expect(panel.animate).not.toHaveBeenCalled();
  });
});
