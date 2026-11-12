import { fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import { createI18n } from '../../lib/i18n';
import { PlaceholderPage } from './PlaceholderPage';

describe('PlaceholderPage', () => {
  it('renders Dutch by default and English after switching', () => {
    render(
      <I18nextProvider i18n={createI18n()}>
        <PlaceholderPage variant="staff" />
      </I18nextProvider>,
    );
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Werkplek');
    expect(screen.getByRole('button', { name: 'Nederlands' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'English' }));

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Workspace');
    expect(document.documentElement.lang).toBe('en');
  });

  it('renders the public variant from the locale files', () => {
    render(
      <I18nextProvider i18n={createI18n('en')}>
        <PlaceholderPage variant="public" />
      </I18nextProvider>,
    );
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Book online');
  });
});
