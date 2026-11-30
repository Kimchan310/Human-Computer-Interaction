/**
 * 네이버 블로그용으로 복사 (SPEC 5-6): 제목과 본문을 네이버 에디터에 붙여 넣을 수 있는 HTML로 클립보드에 넣는다.
 * 형광펜 같은 맛보 표시는 넣지 않는다. 사진 포함 복사는 나중에.
 */
import type { BackendArticle } from '../api/types';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function articleHtml(a: BackendArticle): string {
  const paras = a.blocks
    .filter((b) => b.text.trim())
    .map((b) => `<p style="text-align:center">${esc(b.text.trim()).replace(/\n/g, '<br>')}</p>`);
  return [`<h2>${esc(a.title)}</h2>`, ...paras].join('\n');
}

export function articleText(a: BackendArticle): string {
  return [a.title, ...a.blocks.map((b) => b.text.trim()).filter(Boolean)].join('\n\n');
}

export async function copyForNaver(a: BackendArticle): Promise<boolean> {
  try {
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([articleHtml(a)], { type: 'text/html' }),
          'text/plain': new Blob([articleText(a)], { type: 'text/plain' }),
        }),
      ]);
      return true;
    }
    await navigator.clipboard.writeText(articleText(a));
    return true;
  } catch {
    return false;
  }
}
