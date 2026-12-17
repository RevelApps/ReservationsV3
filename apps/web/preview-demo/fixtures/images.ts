/**
 * DEMO ONLY — small made-up images and a dummy PDF for the clickable preview,
 * embedded as base64 so the preview needs no files or canvas. Used both in the
 * browser (fetch shim) and by the preview server (an <img src="/api/…"> never
 * passes through fetch).
 */

/** A 160×80 warm gradient: the product's voucher design image (scaled up by CSS). */
export const PHOTO_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAKAAAABQCAIAAAARP+ljAAAJTUlEQVR42u2a6XYUVwyEu9/rsu/wLgHCFrYAJmyBd56cnqVnprsklZYe4xP/yXHssXxbqvok9aX/1R71fdd13fDfvuu71faL3Td3X6zWPx0/Nn5mtf3MwTfXX6xmES7jn0f8X+1Rd/Ctg9/cRe9Xx7+5/5PHJxs/s5pFUOOPjzQNtf+7Rvxuf07xUfX4Bz8aU7mNQMYnSoXjz0t19GEi/jSlq6MIP7cOlqPPj4Kij1mbRXBWV1DP+Hcj1Z1nZ1bdiVEc2f+989P/bA+h9wtTidRXlEqZXf/3848/HQus2bwEs8tkh20TScxe3Pz82x5KR4FsCR5l6fjoUZkhJSKFpeOr7PVKbShwECNLY+qixx+rcr7xf6wdbAvNYkthKnH8OpAwQxCITzNZix81Ymf1JsnomwLL0QMY4TEVwGygumpHxNVNZL8yP8hdbBsaf+VHe5ASGj8EpY0OTp8vVeH5LWYucv7ZZDA9//f2IGIUE1MmRkwhmxgvrS6alj1G+V3zMxQYeF/qiGbHQqnUhgizoxMdEW87dSA5CIi2qXCpzG1KMro5Wh9K4fse0Yns0EK+jH/q+N8GRGOm2U2eNLogNHHIkl4LkEImd3HptQZtRDzEeY0ug4QZ4kwp9N/afUYIcNM3OhaJcVI95OIhdKxgdUmMk9kn2xDZ5kh3fW33xY4ovSjXtx2yo8ipnBVMFjLZ0V3nl0BCGz1+fs4q7Da1ea5NgTFGCKGBEdRlRB2DMUzpINHbRInR9XcJmfxIbUhpE193iM4fRdsFM0ZURkRvR1SlAHtHUArIKuJLMcKIDEjwkPVl6+BodoSOWJ79E8WfVHfp+BP1LBC//9LuiUNWkZCZISvzqPi1RkAKAki0+HlQ6UMijO8C7VhgMTrTURiMMJhi1MNgtq66x8Uoyj6DWQbjTJv4p92THlUbUiqkwAwpGaO7z+8slTgkhqUMz8+ASgbJUOBp9nnMQqMwmJrNa+KuGc2OhtlwdSGooDphG4Ig4fMzZTt6KTY3+ue1g20jwhEabgteoYHVSNgWilIJhkTeiARImCExUip9mxWkvCkwnR0vprzZT2LQb5Sy6irxIaiWjj9+83O7i42iMFkwIhwR40aH950KSJSOpUwM/BBkdnTFiDLbcXzF6HLPwkPWWbuLoysd0RSaMIIamFU6uoLxjHpiGAxlX8O4aXQFhHDiObwPPts5GG8jmVIp20jeKMoQZL6WMXsKvKioAgm8qDCNGJbC2R7RKPumkMmOqIy4pBFNzJLZcVYXtCFSnabREQjF/ChtVAfVpwHRWGjG29HwUcwhy1UqGSTMEJcxiratBaQAL1o6zzaIQNJ/andszAayQxrF3AXDmDplfLO65uIUbhMmaD+2O7YQutl9p7Irp4XseK0RSqU2BAWkAO+DGZAoo3WngdAVf1tgPrqIcXPe6SLzVLl6NIy71MMtllQbCre5jng7/XGHaF8qO+FFfFRojBTsbSFzfnObSpfKHkJzUsbn/7B1cDb7bgwGOnpXWt2S88fyU65OOT/9h3abGVIyj3o+8eukYOzip4wfyM9Y4IVOb2D8Mv7S8f9utyUhOKb5kBEv49fHn0lhKPAFw1R3cdrEGP8c28T7tYNdpQpsU0fxO+KiotAo5efX81N+fj0/1vk3Ba7GSJ3RjwPWGbGwustj1s6Pcv737VZWaJnXAp2jVHgbSZYqtw26pADyUyoFnP937daJMJvLPovxIiOWV3dCVAfGc21iKLBvmncJjRwiXEKePaoWvyKVOD5ZKkJqB+r0gISU8rs9oq3opNFJzJoYL8RUF1cPjl9V3do2BPPzdkC09SI+bxTzRTn5/s/T0fGQlZeCOQTlrUIPicbEsy7wTUZoYvYzRsxg0AkSX3YyGC9S5/T84Tb3pt30Pqo9zStGJKTA7LL7R/UbhRnighNDbJtaMv/bAvuMomDQi/EYprxtQrlPra4uFd8EibfNKep5s0N0vlS+bYpnsndbixr9KH4JSOBFghdUNAhx/NdbB3OY5THCY4o3ivftdAIkBerh29CS+e9ftxuObYcZfeGLcmvI8pUKvuhPGlFOpTEEhaXMD3EZqY0FNrLPYDaMKWZx4owOdlkmOzwGA9UNtzlGnabR/2o3qBfxAaFZRwFsLJWaMWSlS0W9v0yAsCT/Q4ENIway45+nyrNvxGdA4jEiVd0AqAJtaBL/1drBLiPau6aLma74upC54WWp+PqQlS9VKP6mwHEhG7taxug6Zl0YlzruAtXFbS5j9GT+X7XrwVTOjKgNEWQq9YsEfQgipabfB+tDHAkq/b48ZnTCKnjIetmui9mPCU1/KSOpJ4bxmFEIkIDzx9oQidkYCGVQjeocCiwOWWSpLCEbQxBpRP2iwgsSj1Eg2ymjc8xnhtxI/jf/+3KP6BVSXzY7Dgx6QSJhyhufbBMSBnPVFduQFyRS/BcDonEqmSElU6qC+KrUQPxSKVfGly5avKCa3we/aNeYeQrvaiZmzY4rYTwvZOk+1TRiCCTl1fXlX+roXdc/b9e8RwHsLZQCN8RlSmUPKbxRpPtgc5viO650UcGBcFtgPvv4n60o2ecxa2KKn9doozvahDm6I1Cx1TVBxbe5iTqf7xAdNCI/RAQ61nx1MV87JKTG7PqZUolDIg8SdbTG+Xm2dXAagwym+I5b0iaY+BIGY/F5zCrxA9WVMd4/a1eZISjDtGx880V8eXzpomW5+CUghPHHArMYiRmFwWCgY8XiMxh3tYlEdRfH+J/tqpRKo8mnU8kMKZlUMkNiXMoX5PxDgSsxGzV6uXr2H16iusnzV2GcOf/TtYMpoXmafOZRtbWdeVRLCuy2dnhgjxTY/ESNruVnfh+8LrB6+jBmw0bJY5w24jT7YcyG21wY42T8p+1KzaN6p3l/qaj4CSlo8b1SQ1IuiK9aBaln1T9pV3B0kvg6BknMkh1XxxTZJkgMlmCWxHhtm5jcBz/ZOXg6pGSMoryIN7cdvxQg24EUoqWyhyC9p1hWOUipnB/dKsrE82SP6EWyr93XVqhniqmq7Cj3wTH1cyB0nJ8E1eMB0VjIkI1AyLwU4EWCvu3wTIMXCdYuyxodXiQQQ1CmVFp+aJD0j1uzhbZAdhyY4juuPO8UZ5/HeFT9EyPGqjt8+UdrPmYKIzTbEQkjRuJ7jG7ET4PEGLJOG/8/PH21A0lxQCQAAAAASUVORK5CYII=';

/** A QR-like pattern (finder squares and pseudo-random modules): the voucher QR stand-in; it holds no link. */
export const QR_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAN4AAADeAQAAAAB6HIMaAAABEElEQVR42u2YwQ0DIQwEV6IASnLrlEQBSI5sE3IQyHsjYfG4MPfIRWvPEei5Gi68kBfCSgC/sSJV+5xYYbI9afCVNVWJTVJoX1/60qJVAOGH/hz4C6gVqgVZ2aHGRq9dhohgtOAnKZv+JIK9qiBborezjwfGkIj+a9mW1hETOmhDwuYEpiHHCgHxbVj/eWrSU3Rk0C/LEJ3dSwyXnxy+Eiv0IH/lmhVGRoboPNG8MKm637rommX8+YLGBbErWrg8gV9DWWEzJ2OIruUS7xGk0MfDDwtSwdQtd7QgFXyLYis6OrgcMWfR0cHliDmLjg/OR8xZdLxwKzpOeLIgHZyPmLPo6GC04EF0dPD+dXnhv8EXGXVks3qvksEAAAAASUVORK5CYII=';

/** The bytes of a base64 string (browser and Node). */
export function bytes(base64: string): Uint8Array<ArrayBuffer> {
  const text = atob(base64);
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i);
  return out;
}

/**
 * Which demo image an /api path asks for, or null: the voucher image and QR,
 * widget images (editor and booking page) and the gift card product design.
 */
export function imageForPath(path: string): 'photo' | 'qr' | null {
  const clean = path.split('?')[0] ?? '';
  if (clean.endsWith('/qr.png')) return 'qr';
  if (/\/public\/vouchers\/[^/]+\/image$/.test(clean)) return 'photo';
  if (/\/widget-assets\/[^/]+\/content$/.test(clean)) return 'photo';
  if (/\/gift-card-images\/[^/]+\/content$/.test(clean)) return 'photo';
  if (/\/public\/book\/[^/]+\/images\/[^/]+$/.test(clean)) return 'photo';
  return null;
}

/** A one-page PDF that says it is a demo voucher; built here so its byte offsets are right. */
export function demoVoucherPdf(lines: string[]): string {
  const escape = (s: string) =>
    s
      .normalize('NFD')
      .replace(/[^\x20-\x7e]/g, '')
      .replace(/[\\()]/g, (c) => `\\${c}`);
  const text = lines
    .map((line, i) => `BT /F1 ${i === 0 ? 22 : 13} Tf 56 ${760 - i * 34} Td (${escape(line)}) Tj ET`)
    .join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return pdf;
}
