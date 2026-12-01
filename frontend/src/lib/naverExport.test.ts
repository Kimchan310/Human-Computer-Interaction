import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildExport, copyBody, extensionMessage } from './naverExport';
const article = { title: '제목', title_locked: false, deleted_texts: [], blocks: [{ id: 'a', text: '첫 문단', locked: false }, { id: 'b', text: '다음 문단', locked: false }] };
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
describe('export', () => {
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
