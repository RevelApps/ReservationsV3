import { describe, expect, it } from 'vitest';
import { AttachmentLinks } from './attachment-links';

// Block B30 acceptance 4: a link works for one attachment, one user, until it expires.

const links = new AttachmentLinks('test-secret-of-at-least-thirty-two-characters');
const A = '0192f0a0-0000-7000-8000-00000000a001';
const U = '0192f0a0-0000-7000-8000-00000000u001'.replace('u', 'b');

describe('attachment links', () => {
  it('a link works for its attachment and user until it expires, and not a second after', () => {
    const token = links.sign({ attachmentId: A, userId: U, expiresAt: 1_000 });
    expect(links.verify(token, A, U, 999)).toBe(true);
    expect(links.verify(token, A, U, 1_000)).toBe(false);
  });

  it('another attachment, another user, a changed expiry or another secret is refused', () => {
    const token = links.sign({ attachmentId: A, userId: U, expiresAt: 1_000 });
    expect(links.verify(token, A.replace('a001', 'a002'), U, 10)).toBe(false);
    expect(links.verify(token, A, U.replace('b001', 'b002'), 10)).toBe(false);
    expect(links.verify(token.replace(/^1000/, '9999'), A, U, 10)).toBe(false);
    expect(new AttachmentLinks('another-secret-of-thirty-two-characters!').verify(token, A, U, 10)).toBe(false);
    expect(links.verify('garbage', A, U, 10)).toBe(false);
  });

  it('a short secret is refused at start-up', () => {
    expect(() => new AttachmentLinks('short')).toThrow(/at least 32/);
  });
});
