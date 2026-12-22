/**
 * docxFile.js — builds a Word file from Tiptap JSON (editor.getJSON()).
 *
 * Every block is handled by blocks(), also inside a quote, a list or a table
 * cell, so nothing is left out of the file because of where it sits. What the
 * surroundings add (a quote's indent, a header cell's bold) travels along in
 * `ctx`. The `docx` library is loaded only when a file is exported.
 */
const TWIPS_PER_INDENT = 720; // half an inch, one step of the Home tab's indent
const PAGE_WIDTH_PX = 602; // the text width of an A4 page with Word's normal margins
const LIST_LEVELS = [0, 1, 2, 3, 4, 5, 6, 7, 8];

const plain = { left: 0, bold: false, italics: false };

/** "#c00000", "#c00" or "rgb(192, 0, 0)" → "C00000". Anything else → undefined. */
export function hexOf(color) {
  const value = String(color ?? '').trim();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(value);
  if (short) return short.slice(1).map((digit) => digit + digit).join('').toUpperCase();
  if (/^#[0-9a-f]{6}$/i.test(value)) return value.slice(1).toUpperCase();
  const rgb = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/i.exec(value);
  if (!rgb) return undefined;
  return rgb.slice(1).map((part) => Math.min(255, Number(part)).toString(16).padStart(2, '0')).join('').toUpperCase();
}

/** "18pt" → 36 and "16px" → 24: Word counts text size in half points. */
export function halfPoints(size) {
  const number = parseFloat(size);
  if (!(number > 0)) return undefined;
  return Math.round(/px$/i.test(size) ? number * 1.5 : number * 2);
}

/** Word bookmark names start with a letter and hold letters, digits and _ only. */
const anchorName = (id) => `dm_${String(id).replace(/\W/g, '_')}`.slice(0, 40);

/** A picture's own size, read from its first bytes. */
export function pictureSize(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes[0] === 0x89 && bytes[1] === 0x50) return { width: view.getUint32(16), height: view.getUint32(20) };
  let at = 2; // JPEG: walk the segments until the one with the size
  while (at + 9 < bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { width: view.getUint16(at + 7), height: view.getUint16(at + 5) };
    }
    at += 2 + view.getUint16(at + 2);
  }
  return null;
}

export async function buildDocx(title, json) {
  const {
    AlignmentType, Bookmark, BorderStyle, DeletedTextRun, Document, ExternalHyperlink, HeadingLevel, ImageRun,
    InsertedTextRun, InternalHyperlink, LevelFormat, LineRuleType, PageBreak, Paragraph, ShadingType, Table, TableCell,
    TableRow, TextRun, WidthType,
  } = await import('docx');

  const HEADINGS = { 1: HeadingLevel.HEADING_1, 2: HeadingLevel.HEADING_2, 3: HeadingLevel.HEADING_3 };
  const ALIGN = {
    left: AlignmentType.LEFT,
    center: AlignmentType.CENTER,
    right: AlignmentType.RIGHT,
    justify: AlignmentType.JUSTIFIED,
  };
  const BULLETS = ['•', '◦', '▪'];
  const starts = new Set([1]); // the numbers ordered lists begin with
  const named = new Set(); // a bookmark name may be in the file once
  let lists = 0;
  let changes = 0;

  const line = { style: BorderStyle.SINGLE, size: 6, space: 4, color: 'auto' };
  const BORDERS = { top: { top: line }, bottom: { bottom: line }, box: { top: line, bottom: line, left: line, right: line } };

  const runsOf = (node, ctx = plain) => (node.content ?? []).flatMap((child) => {
    if (child.type === 'hardBreak') return [new TextRun({ text: '', break: 1 })];
    if (child.type !== 'text') return [];
    const marks = Object.fromEntries((child.marks ?? []).map((mark) => [mark.type, mark.attrs ?? {}]));
    const look = marks.textStyle ?? {};
    const fill = marks.highlight ? hexOf(marks.highlight.color) ?? 'F4D995' : hexOf(look.backgroundColor);
    // Left undefined, not false: "not bold" would override what a heading's style says.
    const options = {
      text: child.text,
      bold: marks.bold || ctx.bold ? true : undefined,
      italics: marks.italic || ctx.italics ? true : undefined,
      underline: marks.underline || marks.link ? {} : undefined,
      strike: marks.strike ? true : undefined,
      superScript: marks.superscript ? true : undefined,
      subScript: marks.subscript ? true : undefined,
      color: hexOf(look.color) ?? (marks.link ? '0563C1' : undefined),
      size: halfPoints(look.fontSize),
      font: look.fontFamily?.split(',')[0].replace(/['"]/g, '').trim() || (marks.code ? 'Courier New' : undefined),
      shading: fill ? { type: ShadingType.CLEAR, color: 'auto', fill } : undefined,
    };
    const change = marks.insertion ?? marks.deletion;
    let run;
    if (change) {
      changes += 1;
      const about = { id: changes, author: change.by || 'DocuMend', date: new Date(change.at || 0).toISOString() };
      run = marks.deletion ? new DeletedTextRun({ ...options, ...about }) : new InsertedTextRun({ ...options, ...about });
    } else {
      run = new TextRun(options);
    }
    if (marks.link?.href) return [new ExternalHyperlink({ link: marks.link.href, children: [run] })];
    if (marks.jump?.to) return [new InternalHyperlink({ anchor: anchorName(marks.jump.to), children: [run] })];
    return [run];
  });

  /** Urdu, Arabic or Hebrew first: the paragraph runs right to left, as it does on screen. */
  const textOf = (node) => node.text ?? (node.content ?? []).map(textOf).join('');
  const rightToLeft = (node) => /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/.test(textOf(node).match(/\p{L}/u)?.[0] ?? '');

  /** One paragraph. `extra` wins over what the paragraph itself asks for. */
  const paragraph = (node, ctx, extra = {}) => {
    const { textAlign, indent, lineHeight, spacing, styleName, border, anchor } = node.attrs ?? {};
    const left = ctx.left + (indent || 0) * TWIPS_PER_INDENT;
    const runs = runsOf(node, ctx);
    const name = anchor && !named.has(anchor) ? anchorName(anchor) : null;
    named.add(anchor);
    const space = {
      ...(spacing === 'none' ? { after: 0 } : {}),
      ...(spacing === 'wide' ? { after: 320 } : {}),
      ...(Number(lineHeight) ? { line: Math.round(Number(lineHeight) * 240), lineRule: LineRuleType.AUTO } : {}),
    };
    return new Paragraph({
      children: name ? [new Bookmark({ id: name, children: runs })] : runs,
      alignment: ALIGN[textAlign],
      heading: node.type === 'heading' ? HEADINGS[node.attrs?.level] ?? HeadingLevel.HEADING_2
        : styleName === 'title' ? HeadingLevel.TITLE : undefined,
      style: styleName === 'subtitle' ? 'Subtitle' : undefined,
      border: BORDERS[border],
      spacing: Object.keys(space).length ? space : undefined,
      indent: left ? { left } : undefined,
      bidirectional: rightToLeft(node) || undefined,
      ...extra,
    });
  };

  /** A list. Only the first paragraph of an item carries the bullet or number. */
  const list = (node, ctx, level = 0, parentInstance = 0) => {
    const depth = Math.min(level, LIST_LEVELS.length - 1);
    const kind = node.type;
    const start = kind === 'orderedList' ? Math.max(1, Number(node.attrs?.start) || 1) : 1;
    let instance = parentInstance;
    if (kind === 'orderedList' && (!parentInstance || start > 1)) {
      lists += 1;
      instance = lists; // each list counts for itself
    }
    starts.add(start);
    const left = ctx.left + TWIPS_PER_INDENT * (depth + 1);
    return (node.content ?? []).flatMap((item) => (item.content ?? []).flatMap((child, index) => {
      if (['bulletList', 'orderedList', 'taskList'].includes(child.type)) {
        return list(child, ctx, level + 1, kind === 'orderedList' ? instance : 0);
      }
      if (index > 0 || !['paragraph', 'heading'].includes(child.type)) return blocks([child], { ...ctx, left });
      const hanging = { indent: { left, hanging: 360 } };
      if (kind === 'taskList') {
        const box = new TextRun({ text: item.attrs?.checked ? '☑ ' : '☐ ' });
        return [paragraph(child, ctx, { ...hanging, children: [box, ...runsOf(child, ctx)] })];
      }
      const numbering = kind === 'orderedList'
        ? { reference: `documend-numbers-${start}`, level: depth, instance }
        : { reference: 'documend-bullets', level: depth };
      return [paragraph(child, ctx, { ...hanging, numbering })];
    }));
  };

  const picture = (node, ctx) => {
    const [, type, data] = /^data:image\/(png|jpeg|gif);base64,(.+)$/.exec(node.attrs?.src ?? '') ?? [];
    if (!data) return [];
    const bytes = Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0));
    const own = pictureSize(bytes) ?? { width: 4, height: 3 };
    const width = Math.round(PAGE_WIDTH_PX * ((node.attrs.width || 100) / 100));
    const alt = node.attrs.alt || 'Picture';
    return [new Paragraph({
      alignment: AlignmentType.CENTER,
      indent: ctx.left ? { left: ctx.left } : undefined,
      children: [new ImageRun({
        type: type === 'jpeg' ? 'jpg' : type,
        data: bytes,
        transformation: { width, height: Math.max(1, Math.round((width * own.height) / own.width)) },
        altText: { name: alt, title: alt, description: alt },
      })],
    })];
  };

  const table = (node) => new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: (node.content ?? []).map((row) => new TableRow({
      tableHeader: (row.content ?? []).every((cell) => cell.type === 'tableHeader') || undefined, // repeats on every page
      children: (row.content ?? []).map((cell) => {
        const children = blocks(cell.content ?? [], { ...plain, bold: cell.type === 'tableHeader' });
        // Word refuses a cell that does not end with a paragraph.
        if (!(children.at(-1) instanceof Paragraph)) children.push(new Paragraph(''));
        return new TableCell({
          children,
          columnSpan: cell.attrs?.colspan > 1 ? cell.attrs.colspan : undefined,
          rowSpan: cell.attrs?.rowspan > 1 ? cell.attrs.rowspan : undefined,
          shading: cell.type === 'tableHeader' ? { type: ShadingType.CLEAR, color: 'auto', fill: 'E8F0E7' } : undefined,
        });
      }),
    })),
  });

  const blocks = (nodes, ctx = plain) => nodes.flatMap((node) => {
    switch (node.type) {
      case 'paragraph':
      case 'heading':
        return [paragraph(node, ctx)];
      case 'blockquote':
        return blocks(node.content ?? [], { ...ctx, left: ctx.left + TWIPS_PER_INDENT, italics: true });
      case 'bulletList':
      case 'orderedList':
      case 'taskList':
        return list(node, ctx);
      case 'horizontalRule':
        return [new Paragraph({ children: [new PageBreak()] })];
      case 'codeBlock': {
        const lines = (node.content ?? []).map((child) => child.text ?? '').join('').split('\n');
        return [new Paragraph({
          indent: ctx.left ? { left: ctx.left } : undefined,
          children: lines.map((text, index) => new TextRun({ text, font: 'Courier New', break: index ? 1 : undefined })),
        })];
      }
      case 'image':
        return picture(node, ctx);
      case 'table':
        return [table(node)];
      default:
        return node.content ? blocks(node.content, ctx) : [];
    }
  });

  const children = blocks(json?.content ?? []);
  const levels = (format, text, start) => LIST_LEVELS.map((level) => ({
    level,
    format,
    text: text(level),
    start,
    alignment: AlignmentType.START,
    style: { paragraph: { indent: { left: TWIPS_PER_INDENT * (level + 1), hanging: 360 } } },
  }));
  return new Document({
    creator: 'DocuMend',
    title: (title || 'Untitled document').trim(),
    styles: {
      paragraphStyles: [{
        id: 'Subtitle', name: 'Subtitle', basedOn: 'Normal', next: 'Normal', run: { size: 28, color: '6E7D74' },
      }],
    },
    numbering: {
      config: [
        { reference: 'documend-bullets', levels: levels(LevelFormat.BULLET, (level) => BULLETS[level % BULLETS.length]) },
        ...[...starts].map((start) => ({
          reference: `documend-numbers-${start}`,
          levels: levels(LevelFormat.DECIMAL, (level) => `%${level + 1}.`, start),
        })),
      ],
    },
    sections: [{ children: children.length ? children : [new Paragraph('')] }],
  });
}
