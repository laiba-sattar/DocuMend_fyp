/**
 * markdown.js — a Markdown file as editor HTML.
 *
 * Covers what people write in notes and reports: headings, bold, italic,
 * strikethrough, code, links, nested lists, checklists, quotes, tables and
 * rules. Anything else stays as the text it is, so nothing is lost. HTML inside
 * the file is shown as text, never used as HTML. Pictures become their
 * description: the file only holds an address, and fetching it would tell that
 * server who is reading.
 */
const escapeHtml = (text) => text
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

const HEADING = /^ {0,3}(#{1,6})(?:\s+(.*?))?(?:\s+#+)?\s*$/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([\w+-]*)[^`]*$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const TASK = /^\[([ xX])\]\s+(.*)$/;
const QUOTE = /^ {0,3}>\s?/;
const TABLE_LINE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

/** Bold, italic, code and links inside one line. */
function inline(text) {
  const kept = []; // finished pieces, so later rules cannot change what is inside them
  const keep = (html) => `\u0000${kept.push(html) - 1}\u0000`;
  const html = escapeHtml(text.replaceAll('\u0000', ''))
    .replace(/\\([\\`*_{}[\]()#+\-.!|~>])/g, (_, letter) => keep(letter))
    .replace(/(`+)(.+?)\1(?!`)/g, (_, ticks, code) => keep(`<code>${code.trim()}</code>`))
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_, alt) => (alt ? `[Picture: ${alt}]` : '[Picture]'))
    .replace(/\[([^\]]+)\]\(\s*(?:&lt;)?([^\s)]+?)(?:&gt;)?(?:\s+&quot;[^)]*&quot;)?\s*\)/g, (whole, label, url) => (
      /^(https?:|mailto:)/i.test(url) ? `${keep(`<a href="${url}">`)}${label}${keep('</a>')}` : whole))
    .replace(/&lt;(https?:[^\s&]+)&gt;/g, (_, url) => keep(`<a href="${url}">${url}</a>`))
    .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, '<strong>$1</strong>')
    .replace(/(?<!\w)__(?=\S)(.+?)(?<=\S)__(?!\w)/g, '<strong>$1</strong>')
    .replace(/\*(?=\S)(.+?)(?<=\S)\*/g, '<em>$1</em>')
    .replace(/(?<!\w)_(?=\S)(.+?)(?<=\S)_(?!\w)/g, '<em>$1</em>')
    .replace(/~~(?=\S)(.+?)(?<=\S)~~/g, '<s>$1</s>');
  // eslint-disable-next-line no-control-regex
  return html.replace(/\u0000(\d+)\u0000/g, (_, index) => kept[index]);
}

/** Two spaces or a backslash at the end of a line break it; otherwise the text runs on. */
const paragraph = (lines) => `<p>${lines
  .map((line, index) => inline(line.trim().replace(/\\$/, ''))
    + (index === lines.length - 1 ? '' : / {2,}$|\\$/.test(line) ? '<br>' : ' '))
  .join('')}</p>`;

const cells = (line) => line.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map((cell) => cell.trim());

function table(lines) {
  const head = cells(lines[0]);
  const row = (values, tag) => `<tr>${head.map((_, index) => `<${tag}><p>${inline(values[index] ?? '')}</p></${tag}>`).join('')}</tr>`;
  return `<table><tbody>${row(head, 'th')}${lines.slice(2).map((line) => row(cells(line), 'td')).join('')}</tbody></table>`;
}

const widthOf = (space) => space.replace(/\t/g, '    ').length;

/** The list that starts at `from`, with the lists inside it. Returns its HTML and the line after it. */
function list(lines, from) {
  const [, space, marker] = ITEM.exec(lines[from]);
  const base = widthOf(space);
  const ordered = /\d/.test(marker);
  const items = [];
  let at = from;
  while (at < lines.length) {
    const found = ITEM.exec(lines[at]);
    if (!found || widthOf(found[1]) !== base || /\d/.test(found[2]) !== ordered) break;
    const own = [found[3]];
    at += 1;
    // Everything further in belongs to this item, and so do empty lines between such lines.
    while (at < lines.length) {
      const empty = !lines[at].trim();
      const next = empty ? lines[at + 1] : lines[at];
      if (!next?.trim() || widthOf(/^\s*/.exec(next)[0]) <= base) {
        if (empty || ITEM.test(lines[at]) || startsBlock(lines, at)) break;
      }
      own.push(lines[at].replace(new RegExp(`^\\s{0,${base + marker.length + 1}}`), ''));
      at += 1;
    }
    items.push(own);
    if (!lines[at]?.trim() && ITEM.test(lines[at + 1] ?? '') && widthOf(ITEM.exec(lines[at + 1])[1]) === base) at += 1;
  }
  const tasks = !ordered && items.every((own) => TASK.test(own[0]));
  const body = items.map((own) => {
    if (!tasks) return `<li>${blocks(own) || '<p></p>'}</li>`;
    const [, tick, text] = TASK.exec(own[0]);
    return `<li data-type="taskItem" data-checked="${tick !== ' '}">${blocks([text, ...own.slice(1)])}</li>`;
  }).join('');
  if (tasks) return { html: `<ul data-type="taskList">${body}</ul>`, next: at };
  const start = ordered ? parseInt(marker, 10) : 1;
  return { html: ordered ? `<ol${start > 1 ? ` start="${start}"` : ''}>${body}</ol>` : `<ul>${body}</ul>`, next: at };
}

function startsBlock(lines, at) {
  const line = lines[at];
  return HEADING.test(line) || RULE.test(line) || FENCE.test(line) || QUOTE.test(line)
    || (line.includes('|') && TABLE_LINE.test(lines[at + 1] ?? '') && lines[at + 1].includes('-'));
}

function blocks(lines) {
  const out = [];
  let at = 0;
  while (at < lines.length) {
    const line = lines[at];
    if (!line.trim()) { at += 1; continue; }

    const fence = FENCE.exec(line);
    if (fence) {
      const code = [];
      at += 1;
      while (at < lines.length && !lines[at].trim().startsWith(fence[1])) { code.push(lines[at]); at += 1; }
      at += 1;
      out.push(`<pre><code${fence[2] ? ` class="language-${fence[2]}"` : ''}>${escapeHtml(code.join('\n'))}</code></pre>`);
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      const level = Math.min(3, heading[1].length); // the editor has three levels
      out.push(`<h${level}>${inline(heading[2] ?? '')}</h${level}>`);
      at += 1;
      continue;
    }
    if (RULE.test(line)) { out.push('<hr>'); at += 1; continue; }
    if (QUOTE.test(line)) {
      const quoted = [];
      while (at < lines.length && QUOTE.test(lines[at])) { quoted.push(lines[at].replace(QUOTE, '')); at += 1; }
      out.push(`<blockquote>${blocks(quoted) || '<p></p>'}</blockquote>`);
      continue;
    }
    if (startsBlock(lines, at)) { // only a table is left
      const rows = [];
      while (at < lines.length && lines[at].trim() && lines[at].includes('|')) { rows.push(lines[at]); at += 1; }
      out.push(table(rows));
      continue;
    }
    if (ITEM.test(line)) {
      const { html, next } = list(lines, at);
      out.push(html);
      at = next;
      continue;
    }
    const text = [];
    while (at < lines.length && lines[at].trim() && !startsBlock(lines, at) && !(text.length && ITEM.test(lines[at]))) {
      // "Title" with === or --- under it is a heading too.
      const under = /^ {0,3}(=+|-+)\s*$/.exec(lines[at + 1] ?? '');
      if (!text.length && under && !ITEM.test(lines[at])) {
        const level = under[1][0] === '=' ? 1 : 2;
        out.push(`<h${level}>${inline(lines[at].trim())}</h${level}>`);
        at += 2;
        break;
      }
      text.push(lines[at]);
      at += 1;
    }
    if (text.length) out.push(paragraph(text));
  }
  return out.join('');
}

export function markdownToHtml(source) {
  const text = source.replace(/^\uFEFF/, '').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, ''); // the settings some tools put on top
  return blocks(text.split(/\r?\n/));
}
