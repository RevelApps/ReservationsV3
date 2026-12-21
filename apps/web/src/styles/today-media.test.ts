import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// read from disk: the test setup does not load CSS, so a ?raw import is empty here
const css = readFileSync('src/styles/today.css', 'utf8');

/** The condition of the @media block that holds `selector {`, or null outside any. */
function mediaOf(selector: string): string | null {
  const at = css.indexOf(`\n  ${selector} {`);
  if (at < 0) throw new Error(`${selector} not found in a media block`);
  const open = css.lastIndexOf('@media', at);
  const head = css.slice(open, css.indexOf('{', open));
  // the block must still be open at `at`: count braces from the media's opening brace
  let depth = 0;
  for (let i = css.indexOf('{', open); i < at; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}') depth--;
  }
  return depth > 0 ? head.replace('@media', '').trim() : null;
}

// Codex a81ed4c7: the 320 px fix split the phone block, so a 390 px phone lost its two-column Today grid.
describe('Today on a phone (today.css)', () => {
  it.each(['.todaygrid', '.card.todaycard', '.todaycard .todayicon'])('%s keeps its phone rule up to 560 px', (sel) => {
    expect(mediaOf(sel)).toBe('(max-width: 560px)');
  });
});
