/**
 * images.js — pictures in the document.
 *
 * A picture is stored inside the document itself, as a data: address, so it is
 * encrypted, synced, shared and exported like the text around it and works
 * offline. Photos are large, so a picture is made smaller before it goes in.
 * A picture that is only an address on the web is never loaded: fetching it
 * would tell that server who is reading, and when.
 */
import { Node, mergeAttributes } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';

export const PICTURE_ACCEPT = 'image/png,image/jpeg,image/gif,image/webp';
export const PICTURE_WIDTHS = [25, 50, 75, 100]; // percent of the page
const SAFE_SOURCE = /^data:image\/(png|jpeg|gif);base64,[A-Za-z0-9+/]+={0,2}$/;
const LONGEST_SIDES = [1400, 1000, 700]; // px, tried in this order until the file is small enough
const ENOUGH = 450 * 1024;
const MAX_FILE = 25 * 1024 * 1024;

const asBlob = (canvas, type, quality) => new Promise((resolve) => { canvas.toBlob(resolve, type, quality); });

const asDataUrl = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

function draw(bitmap, longest) {
  const scale = Math.min(1, longest / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  context.fillStyle = '#ffffff'; // JPEG has no see-through parts; they would turn black
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** A picture file as a data: address that is small enough to keep in a document. */
export async function readPicture(file) {
  if (!PICTURE_ACCEPT.split(',').includes(file.type)) {
    throw new Error('That picture type can’t be used. Choose a .png, .jpg, .gif or .webp file.');
  }
  if (file.size > MAX_FILE) throw new Error('That picture is over the 25 MB limit.');
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('That picture could not be read. The file may be damaged.');
  }
  let best = null;
  for (const longest of LONGEST_SIDES) {
    const canvas = draw(bitmap, longest);
    // Charts and screenshots are sharper, and often smaller, as PNG. Photos are far smaller as JPEG.
    const files = [await asBlob(canvas, 'image/jpeg', 0.84)];
    if (file.type !== 'image/jpeg') files.push(await asBlob(canvas, 'image/png'));
    const [photo, drawing] = files;
    best = drawing && drawing.size < Math.max(ENOUGH / 3, photo.size * 1.4) ? drawing : photo;
    if (best.size <= ENOUGH) break;
  }
  bitmap.close();
  return asDataUrl(best);
}

export const Picture = Node.create({
  name: 'image',
  group: 'block',
  atom: true,
  draggable: true,

  addOptions() {
    return { onProblem: null };
  },

  addAttributes() {
    return {
      src: { default: null },
      alt: { default: '' },
      width: {
        default: 100,
        parseHTML: (element) => Math.min(100, Math.max(5, Number(element.getAttribute('data-width')) || 100)),
        renderHTML: ({ width }) => ({ 'data-width': width, style: `width: ${width}%` }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'img', getAttrs: (element) => (SAFE_SOURCE.test(element.getAttribute('src') ?? '') ? null : false) }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['img', mergeAttributes(HTMLAttributes)];
  },

  addProseMirrorPlugins() {
    const { editor, options } = this;
    /** Puts the files in one after the other, at `at` or after the cursor. */
    const add = async (files, at) => {
      for (const file of files) {
        try {
          insertPicture(editor, { src: await readPicture(file), alt: '' }, at);
        } catch (error) {
          options.onProblem?.(error.message);
        }
      }
    };
    const picturesIn = (data) => [...(data?.files ?? [])].filter((file) => file.type.startsWith('image/'));
    return [new Plugin({
      props: {
        handlePaste(view, event) {
          const files = picturesIn(event.clipboardData);
          // Word and web pages send text as well; then the text is what was meant.
          if (!files.length || event.clipboardData.types.includes('text/html') || !view.editable) return false;
          add(files);
          return true;
        },
        handleDrop(view, event, _slice, moved) {
          const files = picturesIn(event.dataTransfer);
          if (moved || !files.length || !view.editable) return false;
          event.preventDefault();
          add(files, view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos);
          return true;
        },
      },
    })];
  },
});

/** Puts a picture after the paragraph the cursor (or `at`) is in. Selected text stays. */
export function insertPicture(editor, { src, alt }, at = editor.state.selection.to) {
  if (editor.isDestroyed || !SAFE_SOURCE.test(src)) return false;
  return insertAfterBlock(editor, { type: 'image', attrs: { src, alt } }, at);
}

/**
 * Inserts blocks after the paragraph a position is in, so neither the text
 * around it nor what is selected is cut in two or replaced.
 */
export function insertAfterBlock(editor, content, at = editor.state.selection.to) {
  const $at = editor.state.doc.resolve(Math.min(at, editor.state.doc.content.size));
  let depth = $at.depth;
  while (depth > 0 && !$at.node(depth).isTextblock) depth -= 1;
  const block = depth ? $at.node(depth) : null;
  // An empty paragraph is where the writer wants it: it makes room.
  const place = !block ? $at.pos
    : block.type.name === 'paragraph' && !block.content.size && $at.node(depth - 1).childCount > 0
      ? { from: $at.before(depth), to: $at.after(depth) }
      : $at.after(depth);
  return editor.chain().focus().insertContentAt(place, content).run();
}
