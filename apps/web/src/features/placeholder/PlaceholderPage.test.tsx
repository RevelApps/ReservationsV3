import { fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import { createI18n } from '../../lib/i18n';
import { PlaceholderPage } from './PlaceholderPage';

describe('PlaceholderPage (public entry point)', () => {
  it('renders Dutch by default and English after switching', () => {
    render(
      <I18nextProvider i18n={createI18n()}>
        <PlaceholderPage />
      </I18nextProvider>,
    );
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Online reserveren');
    expect(screen.getByRole('button', { name: 'Nederlands' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'English' }));

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Book online');
    expect(document.documentElement.lang).toBe('en');
  });
});
