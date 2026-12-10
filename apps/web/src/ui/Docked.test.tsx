import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createI18n } from '../lib/i18n';
import { I18nextProvider } from 'react-i18next';
import { DockedLayout } from './Docked';
import { SlideOver } from './SlideOver';

// FEAT-024 P4 (DR-161): the docked right column of the prototype.

function wide(matches: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
}

function Screen() {
  const [open, setOpen] = useState(false);
  return (
    <DockedLayout id="test" empty={{ title: 'Geen gast geopend', body: 'Kies iemand.' }}>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      {open ? (
        <SlideOver label="Gast" onClose={() => setOpen(false)}>
          <div className="edcard">Editor</div>
        </SlideOver>
      ) : null}
    </DockedLayout>
  );
}

const view = () =>
  render(
    <I18nextProvider i18n={createI18n('nl')}>
      <Screen />
    </I18nextProvider>,
  );

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('the docked right column', () => {
  it('shows the empty state, then the panel in its place; Escape brings the empty state back', async () => {
    wide(true);
    view();
    expect(screen.getByText('Geen gast geopend')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    const panel = await screen.findByRole('dialog', { name: 'Gast' });
    expect(panel).not.toHaveAttribute('aria-modal');
    expect(panel.closest('.edwrap')).not.toBeNull();
    expect(screen.queryByText('Geen gast geopend')).toBeNull();
    expect(document.querySelector('.scrim')).toBeNull();
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await screen.findByText('Geen gast geopend')).toBeInTheDocument();
  });

  it('folds into a Details rail with a dot while something is open, and remembers the fold', async () => {
    wide(true);
    view();
    fireEvent.click(screen.getByRole('button', { name: 'Paneel inklappen' }));
    expect(localStorage.getItem('guestit.dock.test.folded')).toBe('1');
    const rail = screen.getByRole('button', { name: 'Paneel uitklappen' });
    expect(rail).toHaveTextContent('Details');
    fireEvent.click(rail);
    expect(screen.getByText('Geen gast geopend')).toBeInTheDocument();
  });

  it('on a narrow screen the panel stays an overlay with a backdrop', async () => {
    wide(false);
    view();
    expect(screen.queryByText('Geen gast geopend')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(await screen.findByRole('dialog', { name: 'Gast' })).toHaveAttribute('aria-modal', 'true');
    expect(document.querySelector('.scrim')).not.toBeNull();
  });
});
