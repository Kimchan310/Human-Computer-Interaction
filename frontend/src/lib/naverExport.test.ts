import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildExport, buildArticleExport, copyBody, extensionMessage } from './naverExport';
import { photoBlob } from '../api/photos';
vi.mock('../api/photos', () => ({ photoBlob: vi.fn() }));
import manifest from '../../../extension/manifest.json';
const article = { title: '제목', title_locked: false, deleted_texts: [], blocks: [{ id: 'a', text: '첫 문단', locked: false }, { id: 'b', text: '다음 문단', locked: false }] };
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
describe('export', () => {
 it('includes authenticated photos between their article paragraphs', async () => {
  vi.mocked(photoBlob).mockResolvedValue(new Blob(['photo'], { type: 'image/png' }));
  vi.stubGlobal('FileReader', class {
    result = 'data:image/png;base64,cGhvdG8=';
    onload?: () => void;
    readAsDataURL() { this.onload?.(); }
  });
  const content = await buildArticleExport({ ...article, blocks: [article.blocks[0], { id: 'photo', kind: 'image', text: '', locked: false, image_ids: ['p1'] }, article.blocks[1]] });
  expect(content.blocks.map(block => block.type)).toEqual(['paragraph', 'image', 'paragraph']);
  expect(photoBlob).toHaveBeenCalledWith('p1', 'full');
  expect(content.blocks[1]).toMatchObject({ url: 'data:image/png;base64,cGhvdG8=' });
 });
 it('sends PING to the public-key-derived ID without user configuration', async () => {
  vi.stubEnv('VITE_NAVER_EXTENSION_ID', '');
  const der = Uint8Array.from(atob(manifest.key), c => c.charCodeAt(0));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', der));
  const id = [...Array.from(hash.slice(0, 16), b => b.toString(16).padStart(2, '0')).join('')]
    .map(c => String.fromCharCode(97 + parseInt(c, 16))).join('');
  const sendMessage = vi.fn((_id, _message, callback) => callback({ ok: true }));
  vi.stubGlobal('window', { chrome: { runtime: { sendMessage } } });
  await expect(extensionMessage({ type: 'PING' })).resolves.toEqual({ ok: true });
  expect(sendMessage).toHaveBeenCalledWith(id, { type: 'PING' }, expect.any(Function));
 });
 it('retains anchors and image order, separates title', () => {
  const p = buildExport(article, [{id:'1',url:'https://example.com/1.jpg',caption:'사진',after:'a'}]);
  expect(p.blocks.map(b=>b.type)).toEqual(['paragraph','image','paragraph']);
  expect(p.html).not.toContain('제목'); expect(p.title).toBe('제목');
 });
 it('rejects deleted anchor rather than dropping a photo', () => expect(()=>buildExport(article,[{id:'1',url:'https://example.com/a',caption:'',after:'deleted'}])).toThrow('ANCHOR'));
 it('copies HTML and plain text together', async () => {
  const write=vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator',{clipboard:{write}});
  vi.stubGlobal('ClipboardItem',class { constructor(public data: unknown) {} });
  expect(await copyBody(buildExport(article,[]))).toBe('html');
  const data=write.mock.calls[0][0][0].data;
  expect(await data['text/html'].text()).toContain('첫 문단');
  expect(await data['text/plain'].text()).not.toContain('제목');
 });
 it('reports plain fallback instead of claiming images copied', async () => {
  vi.stubGlobal('ClipboardItem',undefined);
  const writeText=vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator',{clipboard:{writeText}});
  expect(await copyBody(buildExport(article,[]))).toBe('plain');
 });
 it('reports missing extension', async () => {
  vi.stubEnv('VITE_NAVER_EXTENSION_ID','a'.repeat(32));
  vi.stubGlobal('window',{});
  await expect(extensionMessage({type:'PING'})).rejects.toThrow('UNAVAILABLE');
 });
});
