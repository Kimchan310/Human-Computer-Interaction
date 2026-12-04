// 기존 PoC의 activate → execCommand → ClipboardEvent 방식을 재사용합니다.
(async () => {
  if (window.__goodNaversExport) return;
  window.__goodNaversExport = true;
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const normalize = text => (text || '').replace(/[\s\u200b\ufeff]+/g, '');
  const editorText = element => {
    const copy = element.cloneNode(true);
    copy.querySelectorAll('.se-placeholder, .se-text-placeholder').forEach(el => {
      if (!el.isContentEditable) el.remove();
    });
    return normalize(copy.textContent);
  };
  const bodyParagraphs = () => Array.from(document.querySelectorAll('.se-main-container .se-text-paragraph, .se-content .se-text-paragraph')).filter(el => !el.closest('.se-documentTitle') && el.getClientRects().length);
  const waitFor = async (predicate, code = 'VERIFY') => {
    for (let n = 0; n < 60; n++) { if (predicate()) return; await sleep(1000); }
    throw new Error(code);
  };
  const editorRoot = () => document.querySelector('.se-main-container') || document.querySelector('.se-content');
  const images = () => Array.from(editorRoot()?.querySelectorAll('.se-image img, img.se-image-resource') ?? []);
  const paste = (doc, data) => {
    const View = doc.defaultView;
    (doc.activeElement || doc.body).dispatchEvent(new View.ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  };
  async function activate(element) {
    element.scrollIntoView({ block: 'center' });
    const target = element.querySelector('span:not(.se-placeholder):not(.se-text-placeholder)') || element;
    const rect = target.getBoundingClientRect();
    for (const type of ['mousedown', 'mouseup', 'click']) target.dispatchEvent(new MouseEvent(type, {
      bubbles: true, cancelable: true, view: window,
      clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2, button: 0,
    }));
    await sleep(1000);
    const active = document.activeElement;
    return active?.tagName === 'IFRAME' ? active.contentDocument : document;
  }
  let claim;
  try {
    for (let i = 0; i < 60; i++) {
      const title = document.querySelector('.se-documentTitle .se-text-paragraph');
      const body = bodyParagraphs()[0];
      if (!title || !body) { await sleep(1000); continue; }
      claim = await chrome.runtime.sendMessage({ type: 'CLAIM' });
      if (!claim?.ok) { await sleep(1000); continue; }
      // 자동 복원된 기존 초안에 내용을 덧붙이지 않습니다.
      if (editorText(title) || bodyParagraphs().some(el => editorText(el)) || document.querySelector('.se-component.se-image')) throw new Error('NONEMPTY');
      const { title: titleText, html, plainText, blocks } = claim.content;
      const titleDoc = await activate(title);
      if (!titleDoc) throw new Error('TITLE');
      if (titleText && !titleDoc.execCommand('insertText', false, titleText)) throw new Error('TITLE');
      await sleep(1000);
      const uploadedSources = [];
      if (blocks.some(block => block.type === 'image' && block.url.startsWith('data:'))) {
        // Lay out the complete document once. Each image gets a unique, removable anchor.
        // Never infer insertion position from the last visible paragraph or the old caret.
        const escape = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
        const markers = new Map(blocks.flatMap((block, index) => block.type === 'image' ? [[index, `〔사진 위치 ${claim.id}-${index}〕`]] : []));
        const bodyDoc = await activate(body);
        if (!bodyDoc) throw new Error('BODY');
        const data = new bodyDoc.defaultView.DataTransfer();
        data.setData('text/html', blocks.map((block, index) => `<p>${escape(block.type === 'paragraph' ? block.text : markers.get(index)).replace(/\r?\n/g, '<br>')}</p>`).join(''));
        data.setData('text/plain', blocks.map((block, index) => block.type === 'paragraph' ? block.text : markers.get(index)).join('\n\n'));
        paste(bodyDoc, data);
        await waitFor(() => blocks.every((block, index) => normalize(editorRoot()?.textContent).includes(normalize(block.type === 'paragraph' ? block.text : markers.get(index)))));

        for (const [index, marker] of markers) {
          const block = blocks[index];
          const target = bodyParagraphs().find(p => normalize(p.textContent) === normalize(marker));
          if (!target) throw new Error('IMAGE_POSITION');
          const doc = await activate(target);
          if (!doc) throw new Error('IMAGE_POSITION');
          // SmartEditor may move editing into an iframe. Select the exact marker there,
          // even when it is split across multiple text nodes. Do not select the whole body.
          const searchRoot = doc === document ? target : doc.body;
          const walker = doc.createTreeWalker(searchRoot, NodeFilter.SHOW_TEXT);
          const spans = [];
          let text = '', node;
          while ((node = walker.nextNode())) {
            spans.push({ node, start: text.length, end: text.length + node.textContent.length });
            text += node.textContent;
          }
          const offset = text.indexOf(marker);
          if (offset < 0 || text.indexOf(marker, offset + marker.length) >= 0) throw new Error('IMAGE_POSITION');
          const start = spans.find(span => span.end > offset);
          const end = spans.find(span => span.end >= offset + marker.length);
          if (!start || !end) throw new Error('IMAGE_POSITION');
          const range = doc.createRange();
          range.setStart(start.node, offset - start.start);
          range.setEnd(end.node, offset + marker.length - end.start);
          const selection = doc.getSelection();
          selection.removeAllRanges(); selection.addRange(range);
          if (!doc.execCommand('delete', false)) throw new Error('IMAGE_POSITION');
          await waitFor(() => !editorRoot()?.textContent.includes(marker), 'IMAGE_POSITION');
          // Capture the empty paragraph left by removing this marker, before toolbar focus changes.
          const beforeImages = images();
          const before = new Map();
          for (const img of beforeImages) { const src = img.currentSrc || img.src; before.set(src, (before.get(src) || 0) + 1); }
          if (block.url.startsWith('data:')) {
            const result = await chrome.runtime.sendMessage({ type: 'UPLOAD_IMAGE', id: claim.id, index });
            if (!result?.ok) throw new Error('IMAGE_UPLOAD');
          } else {
            const imageData = new doc.defaultView.DataTransfer();
            const img = doc.createElement('img'); img.src = block.url; img.alt = block.caption;
            imageData.setData('text/html', img.outerHTML);
            paste(doc, imageData);
          }
          await waitFor(() => images().length === beforeImages.length + 1 && images().every(img => img.complete && img.naturalWidth > 0), 'IMAGE_UPLOAD');
          const inserted = images().find(img => {
            const src = img.currentSrc || img.src, count = before.get(src) || 0;
            if (!count) return true;
            before.set(src, count - 1); return false;
          });
          if (!inserted) throw new Error('IMAGE_POSITION');
          uploadedSources.push(inserted.currentSrc || inserted.src);
          // Check this photo's position immediately, before another upload can move the caret.
          const remaining = [...markers].filter(([key]) => key > index);
          const nextMarker = remaining.length && bodyParagraphs().find(p => p.textContent.includes(remaining[0][1]));
          if (nextMarker && !(inserted.compareDocumentPosition(nextMarker) & Node.DOCUMENT_POSITION_FOLLOWING)) throw new Error('IMAGE_POSITION');
        }
        if ([...markers.values()].some(marker => editorRoot()?.textContent.includes(marker))) throw new Error('IMAGE_POSITION');
      } else {
        const bodyDoc = await activate(body);
        if (!bodyDoc) throw new Error('BODY');
        const data = new bodyDoc.defaultView.DataTransfer();
        data.setData('text/html', html);
        data.setData('text/plain', plainText);
        paste(bodyDoc, data);
      }
      // 이벤트 전송만으로 완료 처리하지 않고 편집기에서 텍스트·이미지 로딩을 확인합니다.
      for (let n = 0; n < 45; n++) {
        await sleep(1000);
        const root = document.querySelector('.se-main-container') || document.querySelector('.se-content');
        if (!root) continue;
        // DOM 순서에 이미지 표시를 끼워 넣어 문단과 사진의 교차 순서도 검사합니다.
        let sequence = '';
        const walk = node => {
          if (node.nodeType === Node.TEXT_NODE) { sequence += normalize(node.textContent); return; }
          if (node.nodeType !== Node.ELEMENT_NODE) return;
          if (node.matches('img') && node.closest('.se-image')) { sequence += '\u0000IMAGE\u0000'; return; }
          for (const child of node.childNodes) walk(child);
        };
        walk(root);
        let cursor = 0, textOK = true;
        for (const block of blocks) {
          const target = block.type === 'image' ? '\u0000IMAGE\u0000' : normalize(block.text);
          if (!target) continue;
          const index = sequence.indexOf(target, cursor);
          if (index < 0) { textOK = false; break; }
          cursor = index + target.length;
        }
        const expected = blocks.filter(b => b.type === 'image').length;
        const images = Array.from(root.querySelectorAll('.se-image img, img.se-image-resource'));
        if (normalize(title.textContent).includes(normalize(titleText)) && textOK &&
            images.length === expected && images.every((img, index) => img.complete && img.naturalWidth > 0 &&
              (!uploadedSources.length || (img.currentSrc || img.src) === uploadedSources[index]))) {
          await chrome.runtime.sendMessage({ type: 'RESULT', id: claim.id, ok: true }); return;
        }
      }
      throw new Error('VERIFY');
    }
  } catch (error) {
    console.warn('Good Navers export:', error.message);
    if (claim?.ok) await chrome.runtime.sendMessage({ type: 'RESULT', id: claim.id, ok: false, code: error.message }).catch(() => {});
  } finally {
    // 실패 후 같은 페이지에 자동 재입력하지 않습니다. 새 요청은 새 탭을 사용합니다.
  }
})();
