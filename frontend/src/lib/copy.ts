/**
 * 네이버 블로그용으로 복사 (DESIGN.md 5-6): 제목과 본문을 네이버 에디터에 붙여 넣을 수 있는 HTML로 클립보드에 넣는다.
 * 형광펜 같은 Bloex 표시는 넣지 않는다. 사진 포함 복사는 나중에.
 */
import type { BackendArticle } from '../api/types';
import { buildExport } from './naverExport';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function articleHtml(a: BackendArticle): string {
  return `<h2>${esc(a.title)}</h2>\n${buildExport(a, []).html}`;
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
