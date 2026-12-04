import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const script = await readFile(new URL('../content.js', import.meta.url), 'utf8');
async function runEditor(existingText) {
  const messages = [];
  const paragraph = {
    textContent: existingText || '제목',
    cloneNode() {
      const clone = { textContent: this.textContent };
      clone.querySelectorAll = () => existingText ? [] : [{ remove() { clone.textContent = ''; } }];
      return clone;
    },
    closest: () => null,
    getClientRects: () => [1],
    scrollIntoView() {},
    querySelector: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 20 }),
    dispatchEvent() {},
  };
  const document = {
    querySelector: selector => selector.includes('se-documentTitle') ? paragraph : null,
    querySelectorAll: () => [paragraph],
    // Stop at title insertion so this test cannot mistake mocked DOM for successful editing.
    execCommand: () => false,
  };
  await runInNewContext(script, {
    window: {}, document, console: { warn() {} }, MouseEvent: class {},
    setTimeout: callback => callback(),
    chrome: { runtime: { async sendMessage(message) {
      messages.push(message);
      return message.type === 'CLAIM' ? { ok: true, id: 'test', content: { title: '새 글', blocks: [] } } : { ok: true };
    } } },
  });
  return messages.at(-1);
}
test('placeholder text does not block an empty editor', async () => {
  assert.equal((await runEditor('')).code, 'TITLE');
});
test('existing draft text still prevents insertion', async () => {
  assert.equal((await runEditor('기존 글')).code, 'NONEMPTY');
});

async function runMixedExport({ failImage = false, wrongPosition = false, blocks } = {}) {
  const messages = [], nodes = [];
  let active, selectedRange;
  const paragraph = text => ({
    nodeType: 1, textContent: text, isContentEditable: true,
    get childNodes() { return [{ nodeType: 3, textContent: this.textContent }]; },
    matches: () => false, closest: () => null, getClientRects: () => [1],
    cloneNode() { return { textContent: this.textContent, querySelectorAll: () => [] }; },
    scrollIntoView() {}, querySelector: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 20 }),
    dispatchEvent() { active = this; },
  });
  const title = paragraph(''); nodes.push(paragraph(''));
  const root = {
    nodeType: 1, matches: () => false, childNodes: nodes,
    get textContent() { return nodes.map(node => node.textContent).join(''); },
    querySelectorAll: () => nodes.filter(node => node.image),
  };
  class Transfer {
    values = {};
    setData(type, value) { this.values[type] = value; }
  }
  const document = {
    defaultView: { DataTransfer: Transfer, ClipboardEvent: class { constructor(type, options) { this.type = type; Object.assign(this, options); } } },
    get activeElement() { return { dispatchEvent(event) {
      const html = event.clipboardData.values['text/html'];
      const contents = [...html.matchAll(/<p>([\s\S]*?)<\/p>/g)].map(match => match[1].replace(/<br>/g, '\n').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
      nodes.splice(0, nodes.length, ...contents.map(paragraph));
    } }; },
    querySelector: selector => selector.includes('se-documentTitle') ? title : selector.includes('se-main-container') ? root : null,
    querySelectorAll: () => nodes.filter(node => !node.image),
    // Split the marker across nodes like an editor with styled spans.
    createTreeWalker(target) {
      const middle = Math.floor(target.textContent.length / 2);
      const spans = [{ textContent: target.textContent.slice(0, middle), owner: target }, { textContent: target.textContent.slice(middle), owner: target }];
      return { nextNode: () => spans.shift() };
    },
    createRange: () => ({ setStart(node) { this.owner = node.owner; }, setEnd() {} }),
    getSelection: () => ({ removeAllRanges() {}, addRange(range) { selectedRange = range; } }),
    execCommand(command, _ui, value) {
      if (command === 'delete') { selectedRange.owner.textContent = ''; active = selectedRange.owner; }
      else active.textContent += value;
      return true;
    },
  };
  blocks ??= [
    { type: 'paragraph', text: '첫 문단\n줄바꿈' }, { type: 'image', url: 'data:image/png;base64,YQ==', caption: '' },
    { type: 'paragraph', text: '중간 문단' }, { type: 'image', url: 'data:image/png;base64,Yg==', caption: '' },
    { type: 'paragraph', text: '마지막 문단' },
  ];
  await runInNewContext(script, {
    window: {}, document, console: { warn() {} }, MouseEvent: class {}, NodeFilter: { SHOW_TEXT: 4 },
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1, DOCUMENT_POSITION_FOLLOWING: 4 },
    setTimeout: callback => callback(),
    chrome: { runtime: { async sendMessage(message) {
      messages.push(message);
      if (message.type === 'CLAIM') return { ok: true, id: 'mixed', content: { title: '제목', blocks } };
      if (message.type === 'UPLOAD_IMAGE') {
        if (failImage) return { ok: false, code: 'IMAGE_UPLOAD' };
        const image = {
          image: true, nodeType: 1, textContent: '', complete: true, naturalWidth: 100, src: `photo-${message.index}`,
          matches: selector => selector === 'img', closest: () => true,
          compareDocumentPosition: node => nodes.indexOf(node) > nodes.indexOf(image) ? 4 : 0,
        };
        nodes.splice(wrongPosition ? nodes.length : nodes.indexOf(active), 0, image);
        // Deliberately leave an unrelated empty paragraph at the end: last-paragraph insertion is wrong.
        nodes.push(paragraph(''));
      }
      return { ok: true };
    } } },
  });
  return { messages, nodes };
}
test('anchors retain paragraphs, line breaks and image locations despite trailing empty paragraphs', async () => {
  const { messages, nodes } = await runMixedExport();
  assert.deepEqual(nodes.filter(node => node.image || node.textContent).map(node => node.image ? node.src : node.textContent), ['첫 문단\n줄바꿈', 'photo-1', '중간 문단', 'photo-3', '마지막 문단']);
  assert.equal(messages.at(-1).ok, true);
});
test('image failure leaves the complete original text in place and reports failure', async () => {
  const { messages, nodes } = await runMixedExport({ failImage: true });
  assert.match(nodes.map(node => node.textContent).join(''), /첫 문단[\s\S]*중간 문단[\s\S]*마지막 문단/);
  assert.equal(messages.at(-1).ok, false);
  assert.equal(messages.at(-1).code, 'IMAGE_UPLOAD');
});
test('rejects a photo uploaded at the end instead of its anchor', async () => {
  const { messages } = await runMixedExport({ wrongPosition: true });
  assert.equal(messages.at(-1).ok, false);
  assert.equal(messages.at(-1).code, 'IMAGE_POSITION');
});
test('handles leading, consecutive and trailing photos with repeated paragraphs', async () => {
  const image = { type: 'image', url: 'data:image/png;base64,YQ==', caption: '' };
  const blocks = [image, image, { type: 'paragraph', text: '같은 문단' }, image, { type: 'paragraph', text: '같은 문단' }, image];
  const { messages, nodes } = await runMixedExport({ blocks });
  assert.deepEqual(nodes.filter(node => node.image || node.textContent).map(node => node.image ? node.src : node.textContent), ['photo-0', 'photo-1', '같은 문단', 'photo-3', '같은 문단', 'photo-5']);
  assert.equal(messages.at(-1).ok, true);
});
