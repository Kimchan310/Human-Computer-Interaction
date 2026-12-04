import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serializeContent, imageUrl } from '../shared/content.js';
test('ordered paragraphs, images and escaped captions; ignore supplied HTML', () => {
 const p = serializeContent({ title:'제목', html:'<script>alert(1)</script>', blocks:[{type:'paragraph',text:'<script>\n&'}, {type:'image',url:'https://example.com/a.jpg',caption:'" onerror="x'}, {type:'paragraph',text:'끝'}] });
 assert.ok(p.html.indexOf('&lt;script&gt;') < p.html.indexOf('<img'));
 assert.ok(p.html.indexOf('<img') < p.html.indexOf('끝'));
 assert.ok(p.html.includes('&quot; onerror=&quot;x')); assert.ok(!p.html.includes('<script>'));
 assert.ok(!p.html.includes('<h2>'));
 assert.ok(!p.html.includes('text-align:center'));
 assert.ok(p.html.includes('&lt;script&gt;<br>&amp;'));
});
test('reject non-public URLs and malformed payloads', () => {
 for (const u of ['blob:https://x/a','http://example.com/a','https://localhost/a','https://127.0.0.1/a','https://10.0.0.1/a','https://[::1]/a','https://a:b@example.com/a','javascript:alert(1)']) assert.throws(()=>imageUrl(u));
 assert.throws(()=>serializeContent({title:'a',blocks:[{type:'html',html:'x'}]}));
 assert.throws(()=>serializeContent({title:'a',blocks:[{type:'paragraph',text:'x'.repeat(100001)}]}));
});
test('different exports do not share state, image-free posts work', () => {
 const a=serializeContent({title:'첫 글',blocks:[{type:'paragraph',text:'본문 A'}]});
 const b=serializeContent({title:'두 글',blocks:[{type:'paragraph',text:'본문 B'}]});
 assert.equal(a.plainText,'본문 A'); assert.equal(b.plainText,'본문 B');
});

test('accept uploaded raster bytes but reject executable data URLs', () => {
 const url = 'data:image/png;base64,aGVsbG8=';
 const result = serializeContent({title:'사진',blocks:[{type:'image',url,caption:''}]});
 assert.equal(result.blocks[0].url, url);
 for (const url of ['data:image/svg+xml;base64,aGVsbG8=', 'data:text/html;base64,aGVsbG8=']) {
  assert.throws(() => serializeContent({title:'사진',blocks:[{type:'image',url,caption:''}]}));
 }
});
