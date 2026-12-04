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
  let stage = 'editor';
  const trace = (name, details = {}) => { stage = name; console.info?.('[Good Navers]', name, details); };
  const after = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  const emptyAfter = anchor => bodyParagraphs().find(p => !editorText(p) && (!anchor || after(anchor, p)));
  const imageComponent = img => img.closest('.se-component') || img;
  async function nextParagraph(anchor) {
    let target = emptyAfter(anchor);
    if (target) return target;
    // Ask the editor to create a paragraph after the selected component; never edit display DOM.
    const doc = await activate(anchor);
    if (!doc) throw new Error('NEXT_PARAGRAPH');
    for (const key of ['ArrowDown', 'Enter']) {
      if ((target = emptyAfter(anchor))) return target;
      const el = doc.activeElement || doc.body;
      for (const type of ['keydown', 'keyup']) el.dispatchEvent(new doc.defaultView.KeyboardEvent(type, {key, code: key, bubbles: true, cancelable: true}));
      await sleep(500);
    }
    await waitFor(() => !!(target = emptyAfter(anchor)), 'NEXT_PARAGRAPH');
    return target;
  }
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
        const escape = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
        let anchor = null;
        let index = 0;
        while (index < blocks.length) {
          const imageAfterText = blocks[index].type === 'image' && anchor?.matches('.se-text-paragraph');
          const target = imageAfterText ? anchor : anchor ? await nextParagraph(anchor) : bodyParagraphs()[0];
          if (!target || (!imageAfterText && editorText(target))) throw new Error('NEXT_PARAGRAPH');
          const doc = imageAfterText ? (document.activeElement?.tagName === 'IFRAME' ? document.activeElement.contentDocument : document) : await activate(target);
          if (!doc) throw new Error('BODY');
          if (blocks[index].type === 'paragraph') {
            const start = index;
            while (index < blocks.length && blocks[index].type === 'paragraph') index++;
            const group = blocks.slice(start, index);
            trace('paragraph-paste', { start, end: index });
            const data = new doc.defaultView.DataTransfer();
            data.setData('text/html', group.map(b => `<p>${escape(b.text).replace(/\r?\n/g, '<br>')}</p>`).join(''));
            data.setData('text/plain', group.map(b => b.text).join('\n\n'));
            paste(doc, data);
            let last;
            await waitFor(() => {
              const ps = bodyParagraphs().filter(p => !anchor || after(anchor, p));
              let cursor = 0;
              for (const block of group) {
                const text = normalize(block.text);
                if (!text) continue;
                let combined = '';
                while (cursor < ps.length && combined.length < text.length) {
                  last = ps[cursor++]; combined += editorText(last);
                }
                if (combined !== text) return false;
              }
              return !!last;
            }, 'BODY');
            anchor = last;
          } else {
            const block = blocks[index];
            trace('image-upload', { index });
            const before = images();
            if (block.url.startsWith('data:')) {
              const result = await chrome.runtime.sendMessage({ type: 'UPLOAD_IMAGE', id: claim.id, index });
              if (!result?.ok) throw new Error('IMAGE_UPLOAD');
            } else {
              const data = new doc.defaultView.DataTransfer();
              const img = doc.createElement('img'); img.src = block.url; img.alt = block.caption;
              data.setData('text/html', img.outerHTML); paste(doc, data);
            }
            await waitFor(() => images().length === before.length + 1 && images().every(img => img.complete && img.naturalWidth > 0), 'IMAGE_UPLOAD');
            const inserted = images()[before.length];
            if (!inserted || (anchor && !after(anchor, inserted))) throw new Error('IMAGE_POSITION');
            uploadedSources.push(inserted.currentSrc || inserted.src);
            anchor = imageComponent(inserted);
            index++;
          }
        }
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
    console.warn('Good Navers export:', error.message, { stage });
    if (claim?.ok) await chrome.runtime.sendMessage({ type: 'RESULT', id: claim.id, ok: false, code: error.message }).catch(() => {});
  } finally {
    // 실패 후 같은 페이지에 자동 재입력하지 않습니다. 새 요청은 새 탭을 사용합니다.
  }
})();
