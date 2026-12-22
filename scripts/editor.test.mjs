/**
 * The editor's files and tools that work without a browser: Word, text and
 * Markdown, track changes and the scan for personal details.
 * Run with `npm run test:editor`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { Packer } from 'docx';
import JSZip from 'jszip';
import { Anchors, Jump, TableOfContents, hasContents, removeContents, updateContents } from '../src/editor/anchors.js';
import { buildDocx, halfPoints, hexOf } from '../src/editor/docxFile.js';
import { insertWords } from '../src/editor/insertWords.js';
import { markdownToHtml } from '../src/editor/markdown.js';
import { ParagraphFormat } from '../src/editor/paragraphFormat.js';
import { toPlainText } from '../src/editor/plainText.js';
import { findPersonalDetails } from '../src/editor/privacyScan.js';
import { Deletion, Insertion, TrackChanges, changesAtSelection, listChanges, settleChanges } from '../src/editor/trackChanges.js';
import { allowedPicture } from '../src/storage/html.js';

const text = (value, ...marks) => ({ type: 'text', text: value, marks: marks.map((mark) => (typeof mark === 'string' ? { type: mark } : mark)) });
const p = (content, attrs) => ({ type: 'paragraph', attrs, content: [].concat(content).map((part) => (typeof part === 'string' ? text(part) : part)) });
const item = (...content) => ({ type: 'listItem', content });
const doc = (...content) => ({ type: 'doc', content });

/* ---- Word ---- */

const xmlOf = async (json) => {
  const zip = await JSZip.loadAsync(await Packer.toBuffer(await buildDocx('Test', json)));
  return { body: await zip.file('word/document.xml').async('string'), zip };
};
/** The paragraph of the file that holds a word. */
const around = (xml, word) => xml.match(/<w:p>.*?<\/w:p>|<w:p .*?<\/w:p>/gs).find((part) => part.includes(`>${word}<`)) ?? '';

test('a Word file holds every piece of text, wherever it sits', async () => {
  const { body } = await xmlOf(doc(
    { type: 'blockquote', content: [p('Quoted'), { type: 'bulletList', content: [item(p('ListInQuote'))] }] },
    { type: 'orderedList', content: [item(p('First'), p('SecondPartOfFirst'), { type: 'bulletList', content: [item(p('Nested'))] })] },
    { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: true }, content: [p('Task'), { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [p('InTask')] }] }] }] }] },
    { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableHeader', content: [p('Head')] }, { type: 'tableCell', content: [{ type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [p('Inner')] }] }] }] }] }] },
    { type: 'codeBlock', content: [{ type: 'text', text: 'line1\nline2' }] },
  ));
  for (const word of ['Quoted', 'ListInQuote', 'First', 'SecondPartOfFirst', 'Nested', 'Task', 'InTask', 'Head', 'Inner', 'line1', 'line2']) {
    assert.ok(body.includes(`>${word}<`), word);
  }
  assert.match(around(body, 'First'), /<w:numPr>/);
  assert.doesNotMatch(around(body, 'SecondPartOfFirst'), /<w:numPr>/, 'one item has one number');
  assert.match(around(body, 'Head'), /<w:b\/>/);
});

test('an Urdu paragraph runs right to left in the Word file, an English one does not', async () => {
  const { body } = await xmlOf(doc(p('یہ اردو ہے'), p('English first یہ'), { type: 'heading', attrs: { level: 1 }, content: [text('عنوان')] }));
  assert.match(around(body, 'یہ اردو ہے'), /<w:bidi\/>/);
  assert.match(around(body, 'عنوان'), /<w:bidi\/>/);
  assert.doesNotMatch(around(body, 'English first یہ'), /<w:bidi/);
});

test('a Word file keeps size, colour, shading, indent, spacing, borders and styles', async () => {
  const { body } = await xmlOf(doc(
    p([text('Styled', { type: 'textStyle', attrs: { color: 'rgb(192, 0, 0)', fontSize: '18pt', fontFamily: '"Arial", sans-serif', backgroundColor: '#92d050' } })]),
    p('Moved', { indent: 2, lineHeight: '1.5', border: 'bottom', spacing: 'none' }),
    p('BigTitle', { styleName: 'title' }),
    { type: 'heading', attrs: { level: 1 }, content: [text('Head')] },
  ));
  const styled = around(body, 'Styled');
  assert.match(styled, /w:color w:val="C00000"/);
  assert.match(styled, /w:sz w:val="36"/);
  assert.match(styled, /w:ascii="Arial"/);
  assert.match(styled, /w:fill="92D050"/);
  const moved = around(body, 'Moved');
  assert.match(moved, /w:left="1440"/);
  assert.match(moved, /w:line="360"/);
  assert.match(moved, /w:after="0"/);
  assert.match(moved, /<w:pBdr><w:bottom/);
  assert.match(around(body, 'BigTitle'), /w:pStyle w:val="Title"/);
  assert.doesNotMatch(around(body, 'Head'), /<w:b w:val="false"/, 'the heading style decides');
  assert.equal(hexOf('#abc'), 'AABBCC');
  assert.equal(hexOf('url(x)'), undefined);
  assert.equal(halfPoints('16px'), 24);
});

test('two numbered lists each start again, and a list can start at another number', async () => {
  const ordered = (word, start) => ({ type: 'orderedList', attrs: { start }, content: [item(p(word))] });
  const { body, zip } = await xmlOf(doc(ordered('A', 1), p('between'), ordered('B', 1), ordered('C', 4)));
  const ids = ['A', 'B', 'C'].map((word) => /w:numId w:val="(\d+)"/.exec(around(body, word))[1]);
  assert.equal(new Set(ids).size, 3);
  assert.match(await zip.file('word/numbering.xml').async('string'), /<w:start w:val="4"\/>/);
});

test('pictures, jumps and tracked changes go into the Word file', async () => {
  const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const change = { by: 'Sana', at: Date.UTC(2026, 0, 2) };
  const { body, zip } = await xmlOf(doc(
    { type: 'image', attrs: { src: `data:image/png;base64,${pixel}`, alt: 'A dot', width: 50 } },
    p('Target', { anchor: 'abc-1' }),
    p([text('See', { type: 'jump', attrs: { to: 'abc-1' } }), text('New', { type: 'insertion', attrs: change }), text('Old', { type: 'deletion', attrs: change })]),
  ));
  assert.ok(Object.keys(zip.files).some((name) => name.startsWith('word/media/')));
  assert.match(body, /descr="A dot"/);
  assert.match(body, /w:bookmarkStart[^>]*w:name="dm_abc_1"/);
  assert.match(body, /<w:hyperlink[^>]*w:anchor="dm_abc_1"/);
  assert.match(body, /<w:ins [^>]*w:author="Sana"/);
  assert.match(body, /<w:del [^>]*>.*<w:delText[^>]*>Old</s);
});

/* ---- Plain text ---- */

test('plain text writes out bullets, numbers, ticks and table columns', () => {
  assert.equal(toPlainText(doc(
    { type: 'heading', attrs: { level: 1 }, content: [text('Title')] },
    { type: 'orderedList', attrs: { start: 3 }, content: [item(p('three'), { type: 'bulletList', content: [item(p('inner'))] }), item(p('four'))] },
    { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: true }, content: [p('done')] }, { type: 'taskItem', content: [p('open')] }] },
    { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [p('a')] }, { type: 'tableCell', content: [p('b')] }] }] },
    { type: 'blockquote', content: [p('said')] },
    p([text('kept '), text('gone', { type: 'deletion' }), text('new', { type: 'insertion' })]),
  )), 'Title\n\n3. three\n   - inner\n4. four\n\n[x] done\n[ ] open\n\na\tb\n\n> said\n\nkept new');
});

/* ---- Markdown ---- */

test('Markdown becomes real headings, lists, tables and formatting', () => {
  const html = markdownToHtml('# One\n\nSome **bold** and *it* `a*b*` [site](https://x.test/a_b_c).\nsame line\n\n- a\n  - b\n- c\n\n3. x\n4. y\n\n- [x] done\n- [ ] open\n\n| h | k |\n|---|---|\n| 1 | 2 |\n\n> q\n\n---\n\n```js\nlet a = "<b>";\n```\n\nUnder\n=====\n');
  for (const part of [
    '<h1>One</h1>',
    '<p>Some <strong>bold</strong> and <em>it</em> <code>a*b*</code> <a href="https://x.test/a_b_c">site</a>. same line</p>',
    '<ul><li><p>a</p><ul><li><p>b</p></li></ul></li><li><p>c</p></li></ul>',
    '<ol start="3"><li><p>x</p></li><li><p>y</p></li></ol>',
    '<li data-type="taskItem" data-checked="true"><p>done</p></li><li data-type="taskItem" data-checked="false"><p>open</p></li>',
    '<tr><th><p>h</p></th><th><p>k</p></th></tr><tr><td><p>1</p></td><td><p>2</p></td></tr>',
    '<blockquote><p>q</p></blockquote><hr>',
    '<pre><code class="language-js">let a = &quot;&lt;b&gt;&quot;;</code></pre>',
    '<h1>Under</h1>',
  ]) assert.ok(html.includes(part), `${part}\n in ${html}`);
});

test('Markdown cannot bring in HTML, scripts or pictures from the web, and leaves odd text alone', () => {
  const html = markdownToHtml('<img src=x onerror=alert(1)> [a](javascript:alert(1)) ![me](https://x.test/p.png) snake_case_name 2 * 3 * 4');
  assert.doesNotMatch(html, /<img|href/);
  assert.match(html, /\[Picture: me\]/);
  assert.match(html, /snake_case_name 2 \* 3 \* 4/);
  for (const odd of ['- ', '#', '|', '```', '>', '-\n-', '1.\n\n\n2.', '  - a\n- b', '* * *\n* a', '\u0000 5 \u0000']) assert.equal(typeof markdownToHtml(odd), 'string');
});

/* ---- Track changes ---- */

const schema = getSchema([StarterKit, Insertion, Deletion]);
function tracked(content) {
  const storage = { on: true, by: 'Sana' };
  const [plugin] = TrackChanges.config.addProseMirrorPlugins.call({ storage });
  const editor = {
    schema, storage,
    state: EditorState.create({ schema, doc: schema.nodeFromJSON(doc(...content)), plugins: [plugin] }),
    view: { dispatch(tr) { editor.state = editor.state.apply(tr); } },
    run(build) { editor.view.dispatch(build(editor.state.tr)); return editor; },
    cursor(from, to = from) { return editor.run((tr) => tr.setSelection(TextSelection.create(tr.doc, from, to))); },
    read() {
      const out = [];
      editor.state.doc.forEach((block) => {
        let line = '';
        block.descendants((node) => {
          if (!node.isText) return;
          const kind = node.marks.find((mark) => ['insertion', 'deletion'].includes(mark.type.name))?.type.name;
          line += kind === 'insertion' ? `+${node.text}+` : kind === 'deletion' ? `-${node.text}-` : node.text;
        });
        out.push(line);
      });
      return out.join('|');
    },
  };
  return editor;
}

test('typing and deleting are marked, and taking back your own words removes them', () => {
  const editor = tracked([p('hello world')]);
  editor.cursor(7).run((tr) => tr.insertText('big '));
  assert.equal(editor.read(), 'hello +big +world');
  editor.run((tr) => tr.delete(10, 11)); // part of what was just typed
  assert.equal(editor.read(), 'hello +big+world');
  editor.cursor(1, 6).run((tr) => tr.insertText('bye'));
  assert.equal(editor.read(), '-hello-+bye+ +big+world');
});

test('Backspace keeps moving left, and Delete keeps moving right', () => {
  const back = tracked([p('abc')]).cursor(4);
  for (let i = 0; i < 2; i += 1) back.run((tr) => tr.delete(tr.selection.head - 1, tr.selection.head));
  assert.equal(back.read(), 'a-bc-');
  assert.equal(back.state.selection.head, 2);
  const forward = tracked([p('abc')]).cursor(1);
  for (let i = 0; i < 2; i += 1) forward.run((tr) => tr.delete(tr.selection.head, tr.selection.head + 1));
  assert.equal(forward.read(), '-ab-c');
});

test('a deletion across paragraphs keeps both, until it is accepted or rejected', () => {
  const make = () => tracked([p('one two'), p('middle'), p('three four')]).cursor(5, 23).run((tr) => tr.deleteSelection());
  assert.equal(make().read(), 'one -two-|-middle-|-three- four');
  const accept = make();
  assert.equal(settleChanges(accept, true), 3);
  assert.equal(accept.read(), 'one | four');
  const reject = make();
  settleChanges(reject, false);
  assert.equal(reject.read(), 'one two|middle|three four');
});

test('accept and reject all, or only the change at the cursor', () => {
  const make = () => tracked([p('hello world')]).cursor(7).run((tr) => tr.insertText('big ')).run((tr) => tr.delete(1, 6));
  assert.equal(make().read(), '-hello- +big +world');
  const yes = make(); settleChanges(yes, true); assert.equal(yes.read(), ' big world');
  const no = make(); settleChanges(no, false); assert.equal(no.read(), 'hello world');
  const one = make().cursor(9);
  settleChanges(one, true, changesAtSelection(one.state));
  assert.equal(one.read(), '-hello- big world');
  assert.equal(listChanges(one.state.doc)[0].by, 'Sana');
});

test('nothing is marked while it is off, and text in a code block changes as usual', () => {
  const off = tracked([p('abc')]); off.storage.on = false;
  assert.equal(off.run((tr) => tr.delete(1, 2).insertText('x', 1)).read(), 'xbc');
  const code = tracked([{ type: 'codeBlock', content: [{ type: 'text', text: 'abc' }] }]);
  assert.equal(code.run((tr) => tr.delete(1, 2)).read(), 'bc');
});

/* ---- Personal details and pictures ---- */

/* ---- Contents and words put into a sentence ---- */

function page(...content) {
  const pageSchema = getSchema([StarterKit, ParagraphFormat, Anchors, Jump, TableOfContents]);
  const editor = {
    schema: pageSchema,
    state: EditorState.create({ schema: pageSchema, doc: pageSchema.nodeFromJSON(doc(...content)) }),
    view: { dispatch(tr) { editor.state = editor.state.apply(tr); } },
    lines: () => editor.state.doc.content.content.map((node) => node.textBetween(0, node.content.size, '/')),
    chain() {
      const steps = { focus: () => steps, run: () => true, insertContentAt(at, parts) { editor.view.dispatch(editor.state.tr.insert(at, parts.map((part) => pageSchema.nodeFromJSON(part)))); return steps; } };
      return steps;
    },
  };
  return editor;
}
const heading = (level, value, anchor) => ({ type: 'heading', attrs: { level, anchor }, content: [text(value)] });

test('the list of contents is written, brought up to date with its cross-references, and removed', () => {
  const editor = page(heading(1, 'Method', 'aaaa1111'), p(['See ', text('Old name', { type: 'jump', attrs: { to: 'aaaa1111' } }), '.']), heading(2, 'Samples', 'aaaa1111'));
  assert.deepEqual(updateContents(editor, { insert: false }), { headings: 2, added: false });
  assert.deepEqual(editor.lines(), ['Method', 'See Method.', 'Samples'], 'the reference is corrected, no list is added');
  assert.deepEqual(updateContents(editor), { headings: 2, added: true });
  assert.ok(hasContents(editor.state.doc));
  assert.deepEqual(editor.lines(), ['Contents/Method/Samples', 'Method', 'See Method.', 'Samples']);
  const anchors = [];
  editor.state.doc.descendants((node) => { if (node.type.name === 'heading') anchors.push(node.attrs.anchor); });
  assert.equal(anchors[0], 'aaaa1111');
  assert.notEqual(anchors[1], 'aaaa1111', 'a copied heading gets a place of its own');
  assert.deepEqual(updateContents(editor), { headings: 2, added: false }, 'a second time only refreshes');
  assert.equal(editor.lines().length, 4);
  removeContents(editor);
  assert.deepEqual(editor.lines(), ['Method', 'See Method.', 'Samples']);
});

test('a reference to a bookmarked heading may use either name, until both have changed', () => {
  const jump = (value) => text(value, { type: 'jump', attrs: { to: 'aaaa1111' } });
  const place = { type: 'heading', attrs: { level: 1, anchor: 'aaaa1111', bookmark: 'M1' }, content: [text('Method')] };
  const editor = page(place, p([jump('Method'), ' ']), p([jump('M1'), ' ']), p([jump('Old'), ' ']));
  updateContents(editor, { insert: false });
  assert.deepEqual(editor.lines(), ['Method', 'Method ', 'M1 ', 'Method ']);
});

test('words put into a sentence get the spaces they need, and no more', () => {
  const after = (before, at) => { const editor = page(p(before)); insertWords(editor, at, '[1]'); return editor.lines()[0]; };
  assert.equal(after('clearly.', 8), 'clearly [1].');
  assert.equal(after('clearly so', 9), 'clearly [1] so');
  assert.equal(after('two words', 4), 'two [1] words');
  assert.equal(after('Start', 1), '[1] Start');
  assert.equal(after('(see )', 6), '(see [1])');
  assert.equal(after('()', 2), '([1])');
});

test('the privacy scan finds details with a known shape and leaves ordinary numbers alone', () => {
  const found = (value) => findPersonalDetails(value).map(({ label, text: what }) => `${label}: ${what}`);
  assert.deepEqual(found('Write to sana.k@uni.edu.pk or 0300-1234567, CNIC 35202-1234567-1.'), [
    'Email address: sana.k@uni.edu.pk', 'Phone number: 0300-1234567', 'ID card number (CNIC): 35202-1234567-1',
  ]);
  assert.deepEqual(found('Card 4111 1111 1111 1111, IBAN GB82 WEST 1234 5698 7654 32, +92 300 1234567'), [
    'Payment card number: 4111 1111 1111 1111', 'Bank account (IBAN): GB82 WEST 1234 5698 7654 32', 'Phone number: +92 300 1234567',
  ]);
  assert.deepEqual(found('In 2019-2020 we asked 1200 people, pp. 101-120, doi:10.1000/182.0300123456, ISBN 978-3-16-148410-0, 3.1415926535897932.'), []);
});

test('only a picture that is inside the document is allowed', () => {
  assert.ok(allowedPicture('data:image/png;base64,iVBORw0KGgo='));
  for (const src of ['https://x.test/a.png', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:text/html;base64,PHA+', 'data:image/png;base64,a" onerror="x', '', null]) {
    assert.ok(!allowedPicture(src), String(src));
  }
});
