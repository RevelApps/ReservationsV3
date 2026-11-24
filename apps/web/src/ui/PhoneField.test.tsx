import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import { createI18n } from '../lib/i18n';
import { flagOf, joinPhone, PhoneField, splitPhone } from './PhoneField';

// The phone field with a country code (flag and calling code in front).

describe('joining and splitting a number', () => {
  it('reads a national number in the chosen country and sends it internationally', () => {
    expect(joinPhone('NL', '06 12345678')).toBe('+31612345678');
    expect(joinPhone('BE', '0470 12 34 56')).toBe('+32470123456');
    expect(joinPhone('MK', '070 123 456')).toBe('+38970123456');
  });

  it('keeps an international number as typed, 00 read as +, and empty stays empty', () => {
    expect(joinPhone('NL', '+44 20 7946 0958')).toBe('+44 20 7946 0958');
    expect(joinPhone('NL', '0032470123456')).toBe('+32470123456');
    expect(joinPhone('NL', '  ')).toBe('');
  });

  it('opens a stored number in its own country, and anything else in the default', () => {
    expect(splitPhone('+32470123456', 'NL')).toEqual({ country: 'BE', national: '0470 12 34 56' });
    expect(splitPhone('', 'DE')).toEqual({ country: 'DE', national: '' });
  });

  it('shows the flag of a country code', () => {
    expect(flagOf('NL')).toBe('🇳🇱');
  });
});

const i18n = createI18n();

function Harness({ initial = '', country }: { initial?: string; country?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <I18nextProvider i18n={i18n}>
      <PhoneField label="Telefoon" value={value} onChange={setValue} defaultCountry={country} />
      <output data-testid="value">{value}</output>
    </I18nextProvider>
  );
}

describe('the field', () => {
  it("starts in the location's country and sends the number with its code", () => {
    render(<Harness country="NL" />);
    expect(screen.getByRole('combobox', { name: 'Landcode' })).toHaveValue('NL');
    fireEvent.change(screen.getByLabelText('Telefoon'), { target: { value: '06 12345678' } });
    expect(screen.getByTestId('value')).toHaveTextContent('+31612345678');
  });

  it('another country changes the code of the number already typed', () => {
    render(<Harness country="NL" />);
    fireEvent.change(screen.getByLabelText('Telefoon'), { target: { value: '0470123456' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Landcode' }), { target: { value: 'BE' } });
    expect(screen.getByTestId('value')).toHaveTextContent('+32470123456');
    expect(screen.getByText('🇧🇪').parentElement).toHaveTextContent('🇧🇪 +32');
  });

  it('a pasted international number picks its own country', () => {
    render(<Harness country="NL" />);
    fireEvent.change(screen.getByLabelText('Telefoon'), { target: { value: '+49 30 12345678' } });
    expect(screen.getByRole('combobox', { name: 'Landcode' })).toHaveValue('DE');
    expect(screen.getByTestId('value')).toHaveTextContent('+493012345678');
  });

  it('a stored number opens in its country with the national part to edit', () => {
    render(<Harness initial="+32470123456" />);
    expect(screen.getByRole('combobox', { name: 'Landcode' })).toHaveValue('BE');
    expect(screen.getByLabelText('Telefoon')).toHaveValue('0470 12 34 56');
  });
});
