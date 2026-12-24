import { defaultWidgetDesign, emailPromotion, type WidgetDesign } from '@guestit/contracts';
import { describe, expect, it } from 'vitest';
import { emailLayout } from './email-design.ts';
import { defaultTemplate, renderMessage } from './render.ts';

// FEAT-022 (register DR-147, DR-159): the guest e-mail designed with the
// widget — buttons from the message kind, the heading's fallback, the
// promotion card only when complete, and every own text escaped.

const values = { name: 'Anna', party: '2', date: 'zaterdag 3 oktober', time: '19:00', restaurant: 'De Gans' };
const link = 'https://reserve.example/manage/AAAAAAAAAAAAAAAAAAAAAA';
const image = (id: string) => `https://reserve.example/api/public/book/de-gans/images/${id}`;
const designed = (email: Partial<WidgetDesign['email']> = {}): WidgetDesign => {
  const base = defaultWidgetDesign({ accent: '#7D7B57', headings: 'serif', corners: 12 });
  return { ...base, email: { ...base.email, ...email } };
};

describe('the e-mail layout (FEAT-022)', () => {
  it('confirmation, change, reminder and request confirmed get Change and Cancel; a cancellation does not', () => {
    for (const template of ['confirmation', 'change', 'reminder', 'request_confirmed'] as const) {
      expect(emailLayout({ design: null, locale: 'nl', template, imageUrl: image, manageLink: link }).actions).toEqual({
        change: `${link}#change`,
        cancel: `${link}#cancel`,
      });
    }
    expect(
      emailLayout({ design: null, locale: 'nl', template: 'cancellation', imageUrl: image, manageLink: null }).actions,
    ).toBeNull();
    expect(
      emailLayout({ design: null, locale: 'nl', template: 'request_received', imageUrl: image, manageLink: link })
        .actions,
    ).toBeNull();
  });

  it('an empty own heading shows the standard one in the guest’s language (AC-3)', () => {
    const design = designed({ heading: { nl: 'Welkom!', en: '  ' } });
    const of = (locale: 'nl' | 'en' | 'de') =>
      emailLayout({ design, locale, template: 'confirmation', imageUrl: image, manageLink: link }).heading;
    expect(of('nl')).toBe('Welkom!');
    expect(of('en')).toBe('Your reservation is confirmed');
    expect(of('de')).toBe('Ihre Reservierung ist bestätigt');
  });

  it('the e-mail logo has its own height, apart from the widget logo (AC-1)', () => {
    const design = designed({ logo: { height: 64, background: '#FFFFFF', bar: true, centred: true, image: 'a1' } });
    design.logo.height = 30;
    const layout = emailLayout({ design, locale: 'nl', template: 'change', imageUrl: image, manageLink: link });
    expect(layout.logo).toEqual({ url: image('a1'), height: 64, background: '#FFFFFF', bar: true, centred: true });
    expect(renderMessage('nl', defaultTemplate('nl', 'change'), values, layout).html).toContain('height:64px');
  });

  it('FEAT-024 (DR-161 ao): the own opening line follows the heading, escaped; empty shows none', () => {
    const design = designed({ intro: { nl: 'Fijn dat je komt <b>!</b>', en: ' ' } });
    const nl = emailLayout({ design, locale: 'nl', template: 'confirmation', imageUrl: image, manageLink: link });
    expect(nl.intro).toBe('Fijn dat je komt <b>!</b>');
    const rendered = renderMessage('nl', defaultTemplate('nl', 'confirmation'), values, nl);
    expect(rendered.html).toContain('Fijn dat je komt &lt;b&gt;!&lt;/b&gt;');
    expect(rendered.html.indexOf('Fijn dat je komt')).toBeGreaterThan(rendered.html.indexOf('<h1'));
    expect(rendered.text).toContain('Fijn dat je komt <b>!</b>');
    expect(
      emailLayout({ design, locale: 'en', template: 'confirmation', imageUrl: image, manageLink: link }).intro,
    ).toBeNull();
    // Only the confirmation has it.
    expect(
      emailLayout({ design, locale: 'nl', template: 'change', imageUrl: image, manageLink: link }).intro,
    ).toBeUndefined();
  });

  it('the logo bar reaches the edges without negative margins, which web mail drops; its alt text is readable', () => {
    const htmlOf = (background: string, bar = true) => {
      const design = designed({ logo: { height: 56, background, bar, centred: true, image: 'a1' } });
      const layout = emailLayout({ design, locale: 'nl', template: 'confirmation', imageUrl: image, manageLink: link });
      return renderMessage('nl', defaultTemplate('nl', 'confirmation'), values, layout).html;
    };
    const dark = htmlOf('#425363');
    expect(dark).not.toMatch(/margin:[^;"]*-\d/);
    // The bar comes before the padded text, straight in the card.
    expect(dark).toMatch(
      /border-radius:12px"><div style="text-align:center;padding:20px 28px;[^"]*background:#425363;">/,
    );
    expect(dark.indexOf('<img')).toBeLessThan(dark.indexOf('padding:28px 28px 12px'));
    expect(dark).toMatch(/<img[^>]*color:#FFFFFF/);
    expect(htmlOf('#FFFFFF')).toMatch(/<img[^>]*color:#1D1D1B/);
    // Without the bar the logo stays inside the padded text.
    const loose = htmlOf('#425363', false);
    expect(loose.indexOf('<img')).toBeGreaterThan(loose.indexOf('padding:28px 28px 12px'));
    expect(dark.split('<div').length).toBe(dark.split('</div>').length);
  });

  it('FEAT-024 (DR-161 ao): a logo bar without its own colour takes the Kopbalk colour', () => {
    const design = designed({ logo: { height: 40, background: null, bar: true, centred: false, image: 'a1' } });
    design.palette.bar = '#2B2B2B';
    expect(
      emailLayout({ design, locale: 'nl', template: 'change', imageUrl: image, manageLink: link }).logo?.background,
    ).toBe('#2B2B2B');
    design.email.logo.bar = false;
    expect(
      emailLayout({ design, locale: 'nl', template: 'change', imageUrl: image, manageLink: link }).logo?.background,
    ).toBeNull();
  });

  it('the promotion card shows only when switched on and complete (AC-4)', () => {
    const complete = {
      enabled: true,
      photo: null,
      title: { nl: 'Proeverij' },
      text: {},
      button: { nl: 'Meer' },
      url: 'https://x.example/p',
    };
    expect(emailPromotion(designed({ promotion: complete }).email, 'en')).toMatchObject({ title: 'Proeverij' });
    expect(emailPromotion(designed({ promotion: { ...complete, enabled: false } }).email, 'nl')).toBeNull();
    expect(emailPromotion(designed({ promotion: { ...complete, url: null } }).email, 'nl')).toBeNull();
    expect(emailPromotion(designed({ promotion: { ...complete, button: {} } }).email, 'nl')).toBeNull();
  });

  it('own texts are escaped; Cancel is red with white text whatever the design', () => {
    const design = designed({
      heading: { nl: '<script>x</script>' },
      promotion: {
        enabled: true,
        photo: null,
        title: { nl: '"><img src=x>' },
        text: { nl: 'a & b' },
        button: { nl: 'Ga' },
        url: 'https://x.example/?a=1&b=2',
      },
    });
    const layout = emailLayout({ design, locale: 'nl', template: 'confirmation', imageUrl: image, manageLink: link });
    const { html, text } = renderMessage('nl', defaultTemplate('nl', 'confirmation'), { ...values, link }, layout);
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x>');
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt;');
    expect(html).toContain('a &amp; b');
    expect(html).toContain('href="https://x.example/?a=1&amp;b=2"');
    expect(html).toMatch(/background:#B42318;color:#FFFFFF;[^>]*>Annuleren<\/a>/);
    expect(text).toContain(`Reservering wijzigen: ${link}#change`);
  });
});
