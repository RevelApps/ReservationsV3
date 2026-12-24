import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// B37 (product owner, 21-12-2026): the floating button and the panel of
// embed.js wear guestit. one. embed.js runs on the restaurant's own site and
// cannot import the vendor package, so it carries the brand values itself;
// this test keeps them equal to the vendored tokens (never copied by hand).

const root = resolve(import.meta.dirname, '../..');
const embed = readFileSync(resolve(root, 'public/embed.js'), 'utf8');
const tokens = JSON.parse(readFileSync(resolve(root, 'vendor/guestit-one/tokens.json'), 'utf8')) as {
  brand: { color: Record<string, string> };
};

describe('embed.js launcher', () => {
  it('uses the guestit. one brand colours of the vendored tokens', () => {
    const line = /var G1 = \{([^}]*)\}/.exec(embed);
    expect(line).not.toBeNull();
    const values = Object.fromEntries(
      [...line![1]!.matchAll(/(\w+): '(#[0-9A-Fa-f]{6})'/g)].map((m) => [m[1]!, m[2]!.toUpperCase()]),
    );
    const color = tokens.brand.color;
    expect(values).toEqual({
      graphite: color.graphite!.toUpperCase(),
      linen: color.linen!.toUpperCase(),
      action: color.action!.toUpperCase(),
      outline: color.selectedOutline!.toUpperCase(),
    });
  });

  it('on a phone keeps the top of the panel in view and says "Sluiten" (owner, 2026-12-24)', () => {
    // vh counts the bars of Safari: on a small iPhone the languages and the close button fell off the screen.
    expect(embed).not.toMatch(/\d(vh|dvh|svh)\b/);
    expect(embed).toContain('height:84%;max-height:720px');
    expect(embed).toContain('word.textContent = closeLabel');
  });

  it('respects reduced motion and opens by itself only through the published setting (DR-204)', () => {
    expect(embed).toContain('prefers-reduced-motion');
    // open() is called from a click on the floating or the site's own button, and once from openByItself.
    const calls = embed.match(/\bopen\((?!from\))[^)]*\)/g) ?? [];
    expect(calls.sort()).toEqual(['open(button)', 'open(button)', 'open(target)']);
    expect(embed).toContain('if (!auto || !ready || seen || wasOpen()) return;');
    expect(embed).toContain('auto = wantsAuto(design.autoOpen);');
  });
});
