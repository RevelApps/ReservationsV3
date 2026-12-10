import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it } from 'vitest';
import { createI18n } from '../lib/i18n';
import { flagOf, joinPhone, PhoneField, phoneState, splitPhone } from './PhoneField';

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

  it('judges a number valid for its country, as the server does (owner 2026-12-10)', () => {
    expect(phoneState('NL', '06 12345678')).toBe('valid');
    expect(phoneState('NL', '06 1234')).toBe('invalid'); // too short
    expect(phoneState('NL', '06 123456789')).toBe('invalid'); // too long
    expect(phoneState('BE', '0470 12 34 56')).toBe('valid');
    expect(phoneState('NL', '+32 470 12 34 56')).toBe('valid'); // its own country code
    expect(phoneState('NL', '')).toBe('empty');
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

  it('a valid number shows a check; the placeholder is an example of the country (owner 2026-12-10)', () => {
    render(<Harness country="NL" />);
    const input = screen.getByLabelText('Telefoon');
    expect(input.getAttribute('placeholder')).toMatch(/^06 /);
    expect(screen.queryByRole('img', { name: 'Geldig nummer' })).toBeNull();
    fireEvent.change(input, { target: { value: '06 12345678' } });
    expect(screen.getByRole('img', { name: 'Geldig nummer' })).toBeInTheDocument();
    expect(input).not.toHaveAttribute('aria-invalid');
  });

  it('a wrong number is marked once the field is left, then follows every keystroke', () => {
    render(<Harness country="NL" />);
    const input = screen.getByLabelText('Telefoon');
    fireEvent.change(input, { target: { value: '06 1234' } });
    // Not while the number is still being typed.
    expect(screen.queryByText('Geen geldig nummer voor Nederland')).toBeNull();
    fireEvent.blur(input);
    expect(screen.getByText('Geen geldig nummer voor Nederland')).toBeInTheDocument();
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Geen geldig nummer voor Nederland');
    fireEvent.change(input, { target: { value: '06 12345678' } });
    expect(screen.queryByText('Geen geldig nummer voor Nederland')).toBeNull();
    expect(screen.getByRole('img', { name: 'Geldig nummer' })).toBeInTheDocument();
  });

  it("a server error wins over the field's own message", () => {
    render(
      <I18nextProvider i18n={i18n}>
        <PhoneField label="Telefoon" value="+3161" onChange={() => {}} errors={['Ongeldig telefoonnummer.']} />
      </I18nextProvider>,
    );
    expect(screen.getByText('Ongeldig telefoonnummer.')).toBeInTheDocument();
    expect(screen.queryByText(/Geen geldig nummer/)).toBeNull();
  });

  it('a number set from outside (a chosen guest) replaces what the field shows', () => {
    function Outside() {
      const [value, setValue] = useState('');
      return (
        <I18nextProvider i18n={i18n}>
          <PhoneField label="Telefoon" value={value} onChange={setValue} defaultCountry="NL" />
          <button type="button" onClick={() => setValue('+32470123456')}>
            choose
          </button>
        </I18nextProvider>
      );
    }
    render(<Outside />);
    fireEvent.click(screen.getByRole('button', { name: 'choose' }));
    expect(screen.getByRole('combobox', { name: 'Landcode' })).toHaveValue('BE');
    expect(screen.getByLabelText('Telefoon')).toHaveValue('0470 12 34 56');
    expect(screen.getByRole('img', { name: 'Geldig nummer' })).toBeInTheDocument();
  });
});
