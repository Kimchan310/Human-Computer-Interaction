// Self-contained: Chrome executes this function in the claimed editor frame's MAIN world.
export async function uploadEditorImage(dataUrl, filename) {
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const candidates = () => Array.from(document.querySelectorAll('input[type="file"]'))
    .filter(input => !input.disabled && /image|\.jpe?g|\.png|\.webp/i.test(input.accept));
  const before = new Set(candidates());
  let selected;
  const originalClick = HTMLInputElement.prototype.click;
  // Capture the input chosen by the editor without opening an OS file chooser.
  const intercept = function (...args) {
    if (this.type === 'file') { selected = this; return; }
    return originalClick.apply(this, args);
  };
  const capture = event => {
    if (event.target instanceof HTMLInputElement && event.target.type === 'file') {
      selected = event.target;
      event.preventDefault();
    }
  };
  try {
    const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
    if (!match) return { ok: false, code: 'IMAGE_UPLOAD' };
    const bytes = Uint8Array.from(atob(match[2]), char => char.charCodeAt(0));
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], filename, { type: match[1] }));
    HTMLInputElement.prototype.click = intercept;
    document.addEventListener('click', capture, true);
    const toolbar = document.querySelector('button.se-image-toolbar-button, button[data-name="image"]');
    if (toolbar && !toolbar.disabled) toolbar.click();
    for (let n = 0; n < 40 && !selected; n++) {
      const inputs = candidates();
      selected = inputs.find(input => !before.has(input));
      // Only use an existing input when unambiguous; never select an attachment/video input.
      if (!selected && inputs.length === 1) selected = inputs[0];
      if (!selected) await sleep(200);
    }
    if (!selected || selected.disabled) return { ok: false, code: 'IMAGE_UPLOAD' };
    selected.value = '';
    selected.files = transfer.files;
    selected.dispatchEvent(new Event('change', { bubbles: true }));
    // This only acknowledges submission. The content script verifies real uploaded images.
    return { ok: true };
  } catch {
    return { ok: false, code: 'IMAGE_UPLOAD' };
  } finally {
    if (HTMLInputElement.prototype.click === intercept) HTMLInputElement.prototype.click = originalClick;
    document.removeEventListener('click', capture, true);
  }
}
