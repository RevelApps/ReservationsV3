/**
 * DEMO ONLY — a made-up campaign e-mail in the shape of the fixed layout
 * (FEAT-022), for the preview of FEAT-026. Used by the fetch shim (the
 * preview's JSON) and by vite.preview-demo.config.ts (the preview frame's
 * page, which an <iframe src> loads without fetch). No imports: it runs in the
 * browser and in Node.
 */

export interface DemoMail {
  heading: string | null;
  body: string;
  buttonLabel: string;
}

const escape = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The Christmas campaign of "De Gouden Lepel", the first draft in the preview. */
export const KERST_MAIL: DemoMail = {
  heading: 'Kerst bij De Gouden Lepel',
  body: 'Beste {firstname},\n\nOns kerstmenu staat klaar: vijf gangen, vanaf 18 december. Reserveer op tijd, de avonden lopen snel vol.',
  buttonLabel: 'Reserveer een tafel',
};

/** The e-mail as a guest would see it, with "Anna" as the sample guest. */
export function demoMailHtml(mail: DemoMail): string {
  const paragraphs = mail.body
    .replace(/\{firstname\}/g, 'Anna')
    .replace(/\{restaurant\}/g, 'De Gouden Lepel')
    .replace(/\{location\}/g, 'Utrecht')
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px;line-height:1.55">${escape(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
  const heading = mail.heading
    ? `<h1 style="font-size:24px;margin:0 0 16px;font-weight:700">${escape(mail.heading)}</h1>`
    : '';
  return (
    '<!doctype html><html lang="nl"><head><meta charset="utf-8"><title>Voorbeeld</title></head>' +
    '<body style="margin:0;padding:24px;background:#f4f2ec;font-family:Georgia,serif;color:#222">' +
    '<div style="max-width:560px;margin:0 auto;background:#fff;border-radius:12px;padding:28px">' +
    heading +
    paragraphs +
    `<p style="margin:20px 0"><a href="#" style="display:inline-block;background:#7d7b57;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none">${escape(mail.buttonLabel)}</a></p>` +
    '<p style="font-size:12px;color:#777;margin:24px 0 0">De Gouden Lepel · Oudegracht 1, 3511 AA Utrecht · ' +
    '<a href="#" style="color:#777">Afmelden</a></p></div></body></html>'
  );
}
