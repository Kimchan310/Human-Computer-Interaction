// 기존 PoC의 activate → execCommand → ClipboardEvent 방식을 재사용합니다.
(async () => {
  if (window.__goodNaversExport) return;
  window.__goodNaversExport = true;
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const normalize = text => (text || '').replace(/\s+/g, '');
  async function activate(element) {
    const target = element.querySelector('span') || element;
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
      const body = Array.from(document.querySelectorAll('.se-text-paragraph')).find(el => !el.closest('.se-documentTitle'));
      if (!title || !body) { await sleep(1000); continue; }
      claim = await chrome.runtime.sendMessage({ type: 'CLAIM' });
      if (!claim?.ok) return;
      // 자동 복원된 기존 초안에 내용을 덧붙이지 않습니다.
      if (normalize(title.textContent) || normalize(body.textContent) || document.querySelector('.se-component.se-image')) throw new Error('NONEMPTY');
      const { title: titleText, html, plainText, blocks } = claim.content;
      const titleDoc = await activate(title);
      if (!titleDoc) throw new Error('TITLE');
      if (titleText) titleDoc.execCommand('insertText', false, titleText);
      await sleep(1000);
      const bodyDoc = await activate(body);
      if (!bodyDoc) throw new Error('BODY');
      const data = new DataTransfer();
      data.setData('text/html', html);
      data.setData('text/plain', plainText);
      (bodyDoc.activeElement || bodyDoc.body).dispatchEvent(new ClipboardEvent('paste', {
        clipboardData: data, bubbles: true, cancelable: true,
      }));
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
            images.length === expected && images.every(img => img.complete && img.naturalWidth > 0)) {
          await chrome.runtime.sendMessage({ type: 'RESULT', id: claim.id, ok: true }); return;
        }
      }
      throw new Error('VERIFY');
    }
  } catch {
    if (claim?.ok) await chrome.runtime.sendMessage({ type: 'RESULT', id: claim.id, ok: false }).catch(() => {});
  } finally {
    // 실패 후 같은 페이지에 자동 재입력하지 않습니다. 새 요청은 새 탭을 사용합니다.
  }
})();
