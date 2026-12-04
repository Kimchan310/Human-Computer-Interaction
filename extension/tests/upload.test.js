import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { uploadEditorImage } from '../upload.js';

test('submits bytes through the editor-selected file input, restores click handler', async () => {
  const events = [];
  class Input {
    type = 'file'; accept = 'image/*'; disabled = false;
    click() { throw new Error('OS chooser must not open'); }
    dispatchEvent(event) { events.push(event.type); }
  }
  const original = Input.prototype.click;
  const input = new Input(), unrelated = new Input();
  class Transfer {
    files = [];
    items = { add: file => this.files.push(file) };
  }
  let listenerCount = 0;
  const result = await runInNewContext(`(${uploadEditorImage.toString()})('data:image/png;base64,cGhvdG8=', 'photo.png')`, {
    HTMLInputElement: Input, DataTransfer: Transfer, atob, Uint8Array,
    File: class { constructor(parts, name, options) { this.parts = parts; this.name = name; this.type = options.type; } },
    Event: class { constructor(type) { this.type = type; } },
    document: {
      querySelectorAll: () => [unrelated, input],
      querySelector: () => ({ click: () => input.click() }),
      addEventListener: () => listenerCount++, removeEventListener: () => listenerCount--,
    },
    setTimeout: fn => fn(),
  });
  assert.equal(result.ok, true);
  assert.equal(input.files[0].name, 'photo.png');
  assert.equal(new TextDecoder().decode(input.files[0].parts[0]), 'photo');
  assert.equal(unrelated.files, undefined);
  assert.deepEqual(events, ['change']);
  assert.equal(Input.prototype.click, original);
  assert.equal(listenerCount, 0);
});
