export const WRITE_URL = 'https://blog.naver.com/GoBlogWrite.naver';
export function imageUrl(value) {
  const u = new URL(value);
  const host = u.hostname.replace(/\.$/, '');
  if (u.protocol !== 'https:' || u.username || u.password || !host.includes('.') ||
      /(^|\.)(localhost|local|localdomain|lan|internal|test|invalid)$/.test(host) ||
      /^[\d.]+$/.test(host) || u.hostname.includes(':')) throw new Error('IMAGE_URL');
  return u.href;
}
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
export function serializeContent(input) {
  if (!input || typeof input.title !== 'string' || input.title.length > 500 || !Array.isArray(input.blocks) || input.blocks.length > 500) throw new Error('CONTENT');
  const blocks = input.blocks.map(b => {
    if (b?.type === 'paragraph' && typeof b.text === 'string' && b.text.length <= 100000) return { type: 'paragraph', text: b.text };
    if (b?.type === 'image' && typeof b.url === 'string' && typeof b.caption === 'string' && b.caption.length <= 2000) return { type: 'image', url: imageUrl(b.url), caption: b.caption };
    throw new Error('CONTENT');
  });
  if (blocks.filter(b => b.type === 'image').length > 100) throw new Error('CONTENT');
  const html = blocks.map(b => b.type === 'paragraph' ? `<p style="text-align:center">${esc(b.text).replace(/\r?\n/g, '<br>')}</p>` : `<p style="text-align:center"><img src="${esc(b.url)}" alt="${esc(b.caption)}"></p>${b.caption ? `<p style="text-align:center">${esc(b.caption)}</p>` : ''}`).join('\n');
  if (html.length > 1000000) throw new Error('CONTENT');
  return { title: input.title, blocks, html, plainText: blocks.map(b => b.type === 'paragraph' ? b.text : `[${b.caption || '사진'}] ${b.url}`).join('\n\n') };
}
