import {
  PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFObjectCopier, PDFPage, PDFPageLeaf, PDFRef, PDFStream, PDFString,
  type PDFContext, type PDFObject,
} from '@cantoo/pdf-lib';
import { readPhoto } from './photo.ts';

export type Source = { name: string; kind: 'pdf' | 'jpeg' | 'png'; bytes: Uint8Array; password?: string };
export type Page = { source: number; index: number; turn: number };
export type Limits = Partial<Record<'printing' | 'highQualityPrinting' | 'modifying' | 'copying' | 'annotating' | 'fillingForms' | 'contentAccessibility' | 'documentAssembly', boolean>>;
export type Lock = { password: string; limits?: Limits };

const name = PDFName.of;
const dict = (value: PDFObject | undefined) => value instanceof PDFDict ? value : undefined;
const array = (value: PDFObject | undefined) => value instanceof PDFArray ? value : undefined;
const text = (value: PDFObject | undefined) => value instanceof PDFString || value instanceof PDFHexString ? value.decodeText() : undefined;

export const open = (source: Source) => PDFDocument.load(source.bytes, { password: source.password ?? '', updateMetadata: false, preserveXFA: true });
export const save = async (doc: PDFDocument) => {
  sweep(doc.context);
  return doc.save({ updateFieldAppearances: false, addDefaultPage: false });
};

// A document can only be encrypted once, so this works on a finished copy.
export async function lock(bytes: Uint8Array, { password, limits }: Lock) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, preserveXFA: true });
  const all = { printing: true, modifying: true, copying: true, annotating: true, fillingForms: true, contentAccessibility: true, documentAssembly: true };
  const { highQualityPrinting, ...allowed } = { ...all, ...limits };
  const printing = allowed.printing && (highQualityPrinting === false ? 'lowResolution' : 'highResolution');
  doc.encrypt({
    userPassword: password,
    // Someone who can open the file must not be able to lift its limits.
    ownerPassword: limits || !password ? crypto.randomUUID() : password,
    permissions: { ...allowed, printing },
  });
  return doc.save({ updateFieldAppearances: false, addDefaultPage: false });
}

export function describe(doc: PDFDocument) {
  const { context, catalog } = doc;
  const names = context.lookupMaybe(catalog.get(name('Names')), PDFDict);
  return {
    signed: context.enumerateIndirectObjects().some(([, value]) => isSignature(value)),
    // The pages of a dynamic XFA form are placeholders. The form itself is XML.
    dynamic: String(catalog.get(name('NeedsRendering'))) === 'true',
    extras: [
      dict(context.lookup(catalog.get(name('Outlines'))))?.has(name('First')) && 'bookmarks',
      names?.has(name('EmbeddedFiles')) && 'attachments',
      catalog.has(name('OCProperties')) && 'layer settings',
    ].filter(value => typeof value === 'string'),
  };
}

const isSignature = (value: PDFObject) => value instanceof PDFDict && value.has(name('ByteRange')) && value.has(name('Contents'));

// Any change breaks a signature. Remove it so that readers do not report tampering.
export function unsign({ context, catalog }: PDFDocument) {
  for (const [, value] of context.enumerateIndirectObjects()) {
    if (value instanceof PDFDict && value.has(name('V'))) {
      const signature = context.lookup(value.get(name('V')));
      if (signature && isSignature(signature)) value.delete(name('V'));
    }
  }
  catalog.delete(name('Perms'));
  catalog.delete(name('DSS'));
  dict(context.lookup(catalog.get(name('AcroForm'))))?.delete(name('SigFlags'));
}

// Drop everything the document no longer uses, or removed pages would stay in the file.
export function sweep(context: PDFContext) {
  const used = new Set<PDFRef>();
  const queue: PDFObject[] = [];
  const { Root, Info } = context.trailerInfo;
  if (Root) queue.push(Root);
  if (Info) queue.push(Info);
  while (queue.length) {
    const value = queue.pop()!;
    if (value instanceof PDFRef) {
      if (used.has(value)) continue;
      used.add(value);
      const target = context.lookup(value);
      if (target) queue.push(target);
    } else if (value instanceof PDFArray) {
      for (const item of value.asArray()) queue.push(item);
    } else if (value instanceof PDFDict || value instanceof PDFStream) {
      for (const item of (value instanceof PDFStream ? value.dict : value).values()) queue.push(item);
    }
  }
  for (const [ref] of context.enumerateIndirectObjects()) if (!used.has(ref)) context.delete(ref);
}

export async function assemble(sources: Source[], pages: Page[]) {
  const notes: string[] = [];
  const kept = new Map<number, Set<number>>();
  for (const { source, index } of pages) kept.set(source, (kept.get(source) ?? new Set()).add(index));
  // Work inside the first PDF, which keeps its bookmarks, forms and attachments.
  const base = sources.findIndex((source, i) => source.kind === 'pdf' && kept.has(i));
  const doc = base < 0 ? await PDFDocument.create({ updateMetadata: false }) : await open(sources[base]);
  const { context, catalog } = doc;
  const places = new Map<string, PDFRef>();
  const before = base < 0 ? 0 : doc.getPageCount();
  let photoLength = 792;

  if (base >= 0) {
    const { width, height } = doc.getPage(0).getSize();
    photoLength = Math.max(width, height);
    const refs = keep(doc, kept.get(base)!);
    for (const [index, ref] of refs) places.set(base + ':' + index, ref);
    unsign(doc);
  }
  for (const [i, indices] of kept) {
    const source = sources[i];
    if (i === base) continue;
    if (source.kind === 'pdf') {
      const other = await open(source);
      const { extras } = describe(other);
      if (extras.length) notes.push(`The ${new Intl.ListFormat('en').format(extras)} from ${source.name} are not included.`);
      const refs = keep(other, indices);
      unsign(other);
      const copier = PDFObjectCopier.for(other.context, context);
      for (const [index, ref] of refs) places.set(i + ':' + index, copier.copy(ref) as PDFRef);
      mergeForm(other, doc, copier);
    } else {
      const photo = source.kind === 'jpeg' ? readPhoto(source.bytes) : { bytes: source.bytes, turn: 0 };
      const image = await (source.kind === 'jpeg' ? doc.embedJpg(photo.bytes) : doc.embedPng(photo.bytes));
      const scale = photoLength / Math.max(image.width, image.height);
      // Not addPage(), which would look for a place among pages that are gone.
      const page = PDFPage.create(doc);
      page.setSize(image.width * scale, image.height * scale);
      page.drawImage(image, { x: 0, y: 0, width: image.width * scale, height: image.height * scale });
      page.node.set(name('Rotate'), PDFNumber.of(photo.turn));
      places.set(i + ':0', page.ref);
    }
  }
  await doc.flush();

  const kids = pages.map(({ source, index, turn }) => {
    const ref = places.get(source + ':' + index)!;
    const node = context.lookup(ref, PDFDict);
    if (turn) {
      const now = context.lookupMaybe(node.get(name('Rotate')), PDFNumber)?.asNumber() ?? 0;
      node.set(name('Rotate'), PDFNumber.of((now + turn) % 360 + (now + turn < 0 ? 360 : 0)));
    }
    return ref;
  });
  const tree = context.register(context.obj({ Type: 'Pages', Kids: kids, Count: kids.length }));
  for (const ref of kids) context.lookup(ref, PDFDict).set(name('Parent'), tree);
  catalog.set(name('Pages'), tree);
  if (pages.length !== before || pages.some((page, i) => page.source !== base || page.index !== i)) catalog.delete(name('PageLabels'));
  // An XFA copy of the form would override the fields that remain.
  dict(context.lookup(catalog.get(name('AcroForm'))))?.delete(name('XFA'));
  // The library still remembers the old pages, so return a file instead of this document.
  return { bytes: await save(doc), notes };
}

// Remove all other pages along with the fields, tags and bookmarks that describe them.
function keep(doc: PDFDocument, indices: Set<number>) {
  const { context, catalog } = doc;
  const refs = new Map<number, PDFRef>();
  const removed = new Set<PDFRef>();
  const widgets = new Set<PDFRef>();
  for (const [index, { ref, node }] of doc.getPages().entries()) {
    if (indices.has(index)) {
      for (const key of PDFPageLeaf.InheritableEntries.map(name)) {
        const value = node.getInheritableAttribute(key);
        if (value && !node.has(key)) node.set(key, value);
      }
      refs.set(index, ref);
    } else {
      removed.add(ref);
      for (const item of array(context.lookup(node.get(name('Annots'))))?.asArray() ?? []) if (item instanceof PDFRef) widgets.add(item);
    }
  }
  if (!removed.size) return refs;

  const form = dict(context.lookup(catalog.get(name('AcroForm'))));
  const gone = (item: PDFObject): boolean => {
    const field = dict(context.lookup(item));
    if (!field) return true;
    const kids = array(context.lookup(field.get(name('Kids'))));
    const page = field.get(name('P'));
    const empty = kids ? !filter(kids, kid => !gone(kid)) :
      item instanceof PDFRef && widgets.has(item) || page instanceof PDFRef && removed.has(page);
    if (empty && item instanceof PDFRef) context.delete(item);
    return empty;
  };
  const fields = array(context.lookup(form?.get(name('Fields'))));
  if (fields) filter(fields, field => !gone(field));

  const tagged = (item: PDFObject, inherited?: PDFObject): boolean => {
    const value = context.lookup(item);
    if (value instanceof PDFNumber) return !(inherited instanceof PDFRef && removed.has(inherited));
    if (value instanceof PDFArray) return Boolean(filter(value, kid => tagged(kid, inherited)));
    if (!(value instanceof PDFDict)) return false;
    const page = value.get(name('Pg')) ?? inherited;
    const kids = value.get(name('K'));
    const stays = kids && value.has(name('S')) ? tagged(kids, page) : !(page instanceof PDFRef && removed.has(page));
    if (!stays && item instanceof PDFRef) context.delete(item);
    return stays;
  };
  const tags = dict(context.lookup(catalog.get(name('StructTreeRoot'))));
  const content = tags?.get(name('K'));
  if (tags && content && !tagged(content)) tags.delete(name('K'));

  const targets = destinations(doc);
  const leads = (item: PDFDict) => {
    let target = context.lookup(item.get(name('Dest')) ?? dict(context.lookup(item.get(name('A'))))?.get(name('D')));
    if (target instanceof PDFName) target = targets.get(target.decodeText());
    else if (text(target) !== undefined) target = targets.get(text(target)!);
    const page = (array(target) ?? array(dict(target)?.get(name('D'))))?.get(0);
    return !(page instanceof PDFRef && removed.has(page));
  };
  const outline = (parent: PDFDict) => {
    const items: PDFRef[] = [];
    const seen = new Set<PDFObject>();
    for (let ref = parent.get(name('First')); ref instanceof PDFRef && !seen.has(ref);) {
      seen.add(ref);
      const item = dict(context.lookup(ref));
      if (!item) break;
      if (outline(item) || leads(item)) items.push(ref);
      ref = item.get(name('Next'));
    }
    for (const key of ['First', 'Last', 'Count']) parent.delete(name(key));
    if (!items.length) return 0;
    parent.set(name('First'), items[0]);
    parent.set(name('Last'), items.at(-1)!);
    parent.set(name('Count'), PDFNumber.of(items.length));
    items.forEach((ref, i) => {
      const item = context.lookup(ref, PDFDict);
      for (const [key, near] of [['Prev', items[i - 1]], ['Next', items[i + 1]]] as const) near ? item.set(name(key), near) : item.delete(name(key));
    });
    return items.length;
  };
  const outlines = dict(context.lookup(catalog.get(name('Outlines'))));
  if (outlines && !outline(outlines)) catalog.delete(name('Outlines'));

  for (const ref of [...removed, ...widgets]) context.delete(ref);
  return refs;
}

function filter(list: PDFArray, wanted: (item: PDFObject) => boolean) {
  for (let i = list.size() - 1; i >= 0; i--) if (!wanted(list.get(i))) list.remove(i);
  return list.size();
}

function destinations({ context, catalog }: PDFDocument) {
  const found = new Map<string, PDFObject>();
  for (const [key, value] of dict(context.lookup(catalog.get(name('Dests'))))?.entries() ?? []) {
    const target = context.lookup(value);
    if (target) found.set(key.decodeText(), target);
  }
  const queue = [dict(context.lookup(catalog.get(name('Names'))))?.get(name('Dests'))];
  const seen = new Set<unknown>();
  while (queue.length) {
    const node = dict(context.lookup(queue.pop()));
    if (!node || seen.has(node)) continue;
    seen.add(node);
    queue.push(...array(context.lookup(node.get(name('Kids'))))?.asArray() ?? []);
    const names = array(context.lookup(node.get(name('Names'))));
    for (let i = 0; names && i + 1 < names.size(); i += 2) {
      const key = text(context.lookup(names.get(i)));
      const target = context.lookup(names.get(i + 1));
      if (key !== undefined && target) found.set(key, target);
    }
  }
  return found;
}

function mergeForm(from: PDFDocument, to: PDFDocument, copier: PDFObjectCopier) {
  const source = dict(from.context.lookup(from.catalog.get(name('AcroForm'))));
  const fields = array(from.context.lookup(source?.get(name('Fields'))));
  if (!source || !fields?.size()) return;
  const { context, catalog } = to;
  let form = dict(context.lookup(catalog.get(name('AcroForm'))));
  if (!form) catalog.set(name('AcroForm'), context.register(form = context.obj({ Fields: [] })));
  let list = array(context.lookup(form.get(name('Fields'))));
  if (!list) form.set(name('Fields'), list = context.obj([]));
  for (const key of ['DA', 'Q', 'NeedAppearances'].map(name)) {
    const value = source.get(key);
    if (value && !form.has(key)) form.set(key, copier.copy(value));
  }
  mergeResources(context, form, copier.copy(source.get(name('DR')) ?? from.context.obj({})));
  const title = (ref: PDFObject) => text(context.lookup(dict(context.lookup(ref))?.get(name('T'))));
  const taken = new Set(list.asArray().map(title));
  for (const field of fields.asArray()) {
    const copy = copier.copy(field);
    const original = title(copy) ?? 'Field';
    let unique = original;
    // Fields with the same name would share one value.
    for (let i = 2; taken.has(unique); i++) unique = `${original} (${i})`;
    taken.add(unique);
    if (unique !== original) context.lookup(copy, PDFDict).set(name('T'), PDFHexString.fromText(unique));
    list.push(copy);
  }
}

function mergeResources(context: PDFContext, form: PDFDict, added: PDFObject) {
  const from = dict(context.lookup(added));
  const to = dict(context.lookup(form.get(name('DR'))));
  if (!from) return;
  if (!to) return form.set(name('DR'), added);
  for (const [kind, value] of from.entries()) {
    const extra = dict(context.lookup(value));
    const existing = dict(context.lookup(to.get(kind)));
    if (!existing) to.set(kind, value);
    else for (const [key, item] of extra?.entries() ?? []) if (!existing.has(key)) existing.set(key, item);
  }
}
