import { ImportFileError } from './errors.ts';

/**
 * A strict, minimal XML reader for import files and XLSX parts (block B23;
 * DR-101 c). It never loads a DTD, so it never expands an entity other than
 * the five predefined ones and character references: a document with a
 * DOCTYPE or ENTITY declaration is refused (`xml_unsafe`), as is one nested
 * deeper or holding more elements than the limits.
 */
export const XML_LIMITS = { depth: 64, elements: 3_000_000 } as const;

export interface XmlElement {
  name: string;
  attributes: Record<string, string>;
  children: XmlElement[];
  text: string;
}

/** The name without its namespace prefix. */
export const localName = (name: string) => name.slice(name.indexOf(':') + 1);

export function parseXml(source: string): XmlElement {
  if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw new ImportFileError('xml_unsafe');
  const stack: XmlElement[] = [];
  let root: XmlElement | null = null;
  let elements = 0;
  let i = 0;
  const n = source.length;
  const fail = (): never => {
    throw new ImportFileError('unreadable');
  };
  while (i < n) {
    const lt = source.indexOf('<', i);
    const textEnd = lt === -1 ? n : lt;
    if (textEnd > i) {
      const raw = source.slice(i, textEnd);
      if (stack.length > 0) stack[stack.length - 1]!.text += decode(raw);
      else if (raw.trim() !== '') fail();
    }
    if (lt === -1) break;
    if (source.startsWith('<?', lt)) {
      const end = source.indexOf('?>', lt + 2);
      if (end === -1) fail();
      i = end + 2;
    } else if (source.startsWith('<!--', lt)) {
      const end = source.indexOf('-->', lt + 4);
      if (end === -1) fail();
      i = end + 3;
    } else if (source.startsWith('<![CDATA[', lt)) {
      const end = source.indexOf(']]>', lt + 9);
      if (end === -1 || stack.length === 0) fail();
      stack[stack.length - 1]!.text += source.slice(lt + 9, end);
      i = end + 3;
    } else if (source.startsWith('</', lt)) {
      const end = source.indexOf('>', lt + 2);
      if (end === -1) fail();
      const name = source.slice(lt + 2, end).trim();
      const open = stack.pop();
      if (!open || open.name !== name) fail();
      i = end + 1;
    } else {
      const end = tagEnd(source, lt + 1);
      if (end === -1) fail();
      const selfClosing = source[end - 1] === '/';
      const body = source.slice(lt + 1, selfClosing ? end - 1 : end);
      const element = openTag(body);
      elements += 1;
      if (elements > XML_LIMITS.elements) throw new ImportFileError('xml_unsafe');
      if (stack.length > 0) stack[stack.length - 1]!.children.push(element);
      else if (root) fail();
      else root = element;
      if (!selfClosing) {
        stack.push(element);
        if (stack.length > XML_LIMITS.depth) throw new ImportFileError('xml_unsafe');
      }
      i = end + 1;
    }
  }
  if (!root || stack.length > 0) fail();
  return root!;
}

/** The `>` that ends a tag, skipping quoted attribute values. */
function tagEnd(source: string, from: number): number {
  let quote = '';
  for (let i = from; i < source.length; i += 1) {
    const c = source[i]!;
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '>') return i;
  }
  return -1;
}

const NAME = /^[A-Za-z_][\w.:-]*/;
const ATTRIBUTE = /\s*([A-Za-z_][\w.:-]*)\s*=\s*("([^"]*)"|'([^']*)')/y;

function openTag(body: string): XmlElement {
  const name = NAME.exec(body)?.[0];
  if (!name) throw new ImportFileError('unreadable');
  const attributes: Record<string, string> = {};
  let at = name.length;
  ATTRIBUTE.lastIndex = at;
  for (;;) {
    ATTRIBUTE.lastIndex = at;
    const match = ATTRIBUTE.exec(body);
    if (!match) break;
    attributes[match[1]!] = decode(match[3] ?? match[4] ?? '');
    at = ATTRIBUTE.lastIndex;
  }
  if (body.slice(at).trim() !== '') throw new ImportFileError('unreadable');
  return { name, attributes, children: [], text: '' };
}

const PREDEFINED: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function decode(raw: string): string {
  if (!raw.includes('&')) return raw;
  return raw.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-z]+);/g, (whole, ref: string) => {
    if (ref.startsWith('#x')) return safeCodePoint(parseInt(ref.slice(2), 16), whole);
    if (ref.startsWith('#')) return safeCodePoint(parseInt(ref.slice(1), 10), whole);
    const value = PREDEFINED[ref];
    if (value === undefined) throw new ImportFileError('xml_unsafe');
    return value;
  });
}

function safeCodePoint(code: number, whole: string): string {
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
}

/** All descendants with this local name (depth first). */
export function findAll(element: XmlElement, name: string, out: XmlElement[] = []): XmlElement[] {
  for (const child of element.children) {
    if (localName(child.name) === name) out.push(child);
    findAll(child, name, out);
  }
  return out;
}

export function child(element: XmlElement, name: string): XmlElement | undefined {
  return element.children.find((c) => localName(c.name) === name);
}
