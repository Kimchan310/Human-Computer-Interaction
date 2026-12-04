import { isImageBlock, type BackendArticle } from '../api/types';
import { photoBlob } from '../api/photos';
import { serializeContent, imageUrl, type ExportBlock, type ExportContent } from '../../../extension/shared/content.js';
export { WRITE_URL, imageUrl } from '../../../extension/shared/content.js';
export type PhotoPlacement = { id: string; url: string; caption: string; after: string };
export function buildExport(article: BackendArticle, photos: PhotoPlacement[]): ExportContent {
  if (photos.some(p => p.after && !article.blocks.some(b => b.id === p.after))) throw new Error('ANCHOR');
  const blocks: ExportBlock[] = [];
  const append = (after: string) => photos.filter(p => p.after === after).forEach(p => blocks.push({ type: 'image', url: imageUrl(p.url), caption: p.caption }));
  append('');
  for (const block of article.blocks) {
    if (block.text.trim()) blocks.push({ type: 'paragraph', text: block.text });
    append(block.id);
  }
  return serializeContent({ title: article.title, blocks });
}
/** Keep uploaded photos in article order; private API URLs cannot be used by Naver. */
export async function buildArticleExport(article: BackendArticle): Promise<ExportContent> {
  const blocks: ExportBlock[] = [];
  let encodedSize = 0;
  for (const block of article.blocks) {
    if (!isImageBlock(block)) {
      if (block.text.trim()) blocks.push({ type: 'paragraph', text: block.text });
      continue;
    }
    for (const id of block.image_ids ?? []) {
      const blob = await photoBlob(id, 'full');
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(blob.type)) throw new Error('IMAGE_TYPE');
      encodedSize += Math.ceil(blob.size / 3) * 4;
      if (encodedSize > 6000000) throw new Error('CONTENT_SIZE');
      const url = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('IMAGE_LOAD'));
        reader.readAsDataURL(blob);
      });
      blocks.push({ type: 'image', url, caption: '' });
    }
  }
  return serializeContent({ title: article.title, blocks });
}
export async function checkImages(content: ExportContent): Promise<void> {
  const urls = [...new Set(content.blocks.filter(b => b.type === 'image').map(b => b.url))];
  for (let offset = 0; offset < urls.length; offset += 4) await Promise.all(urls.slice(offset, offset + 4).map(url => new Promise<void>((resolve, reject) => {
    const img = new Image(); img.referrerPolicy = 'no-referrer';
    const timer = setTimeout(() => finish(false), 10000);
    const finish = (ok: boolean) => { clearTimeout(timer); img.onload = img.onerror = null; img.src = ''; ok ? resolve() : reject(new Error('IMAGE_LOAD')); };
    img.onload = () => finish(img.naturalWidth > 0); img.onerror = () => finish(false); img.src = url;
  })));
}
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* Manual selection is also available. */ }
  const area = document.createElement('textarea'); area.value = text;
  area.style.position = 'fixed'; area.style.opacity = '0'; document.body.append(area); area.select();
  try { return document.execCommand('copy'); } catch { return false; } finally { area.remove(); }
}
export async function copyBody(content: ExportContent): Promise<'html' | 'plain' | 'failed'> {
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([new ClipboardItem({
        'text/html': new Blob([content.html], { type: 'text/html' }),
        'text/plain': new Blob([content.plainText], { type: 'text/plain' }),
      })]); return 'html';
    } catch { /* Fall back to plain text. */ }
  }
  return await copyText(content.plainText) ? 'plain' : 'failed';
}
type Reply = { ok: boolean; status?: string; code?: string };
type Runtime = { sendMessage: (id: string, message: unknown, callback: (result?: Reply) => void) => void; lastError?: { message?: string } };
export function extensionMessage(message: unknown): Promise<Reply> {
  const id = import.meta.env.VITE_NAVER_EXTENSION_ID?.trim() || 'plphedodefbgnpdlmddoaldkihbpmpen';
  const runtime = (window as Window & { chrome?: { runtime?: Runtime } }).chrome?.runtime;
  if (!id || !/^[a-p]{32}$/.test(id)) return Promise.reject(new Error('CONFIG'));
  if (!runtime?.sendMessage) return Promise.reject(new Error('UNAVAILABLE'));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('NO_RESPONSE')), 12000);
    try {
      runtime.sendMessage(id, message, result => {
        clearTimeout(timer);
        if (runtime.lastError) { reject(new Error('UNAVAILABLE')); return; }
        result?.ok ? resolve(result) : reject(new Error(result?.code || 'FAILED'));
      });
    } catch { clearTimeout(timer); reject(new Error('UNAVAILABLE')); }
  });
}
