import { ALLOWED_ORIGINS } from './config.js';
import { serializeContent, WRITE_URL } from './shared/content.js';
import { uploadEditorImage } from './upload.js';
const PREFIX = 'export:';
const TTL = 10 * 60 * 1000;
const terminal = new Set(['done', 'failed']);
let serial = Promise.resolve();
const locked = fn => { const task = serial.then(fn); serial = task.catch(() => {}); return task; };
const get = async id => (await chrome.storage.session.get(PREFIX + id))[PREFIX + id];
const put = job => chrome.storage.session.set({ [PREFIX + job.id]: job });
async function finish(job, status, code) {
  await put({ ...job, content: undefined, status, code });
}
chrome.runtime.onMessageExternal.addListener((msg, sender, reply) => {
  locked(async () => {
    const origin = new URL(sender.url).origin;
    if (!ALLOWED_ORIGINS.includes(origin) || sender.frameId > 0) throw new Error('ORIGIN');
    if (msg?.type === 'PING') return { ok: true, version: 1 };
    if (!/^[a-zA-Z0-9-]{16,80}$/.test(msg?.id || '')) throw new Error('REQUEST');
    if (msg.type === 'STATUS') {
      const job = await get(msg.id);
      if (!job || job.owner !== sender.tab?.id || job.origin !== origin) throw new Error('NOT_FOUND');
      return { ok: true, status: job.status, code: job.code };
    }
    if (msg.type !== 'EXPORT' || !sender.tab?.id) throw new Error('REQUEST');
    const existing = await get(msg.id);
    if (existing) {
      if (existing.owner !== sender.tab.id || existing.origin !== origin) throw new Error('REQUEST');
      return { ok: true, status: existing.status };
    }
    const all = Object.values(await chrome.storage.session.get(null)).filter(j => j?.id && !terminal.has(j.status));
    if (all.filter(j => j.owner === sender.tab.id).length >= 1 || all.length >= 5) throw new Error('BUSY');
    const validated = serializeContent(msg.content);
    // Store each image once; HTML/plain-text representations duplicate large base64 data.
    const content = { title: validated.title, blocks: validated.blocks };
    const storedBytes = JSON.stringify(await chrome.storage.session.get(null)).length;
    if (storedBytes + JSON.stringify(content).length > 8500000) throw new Error('CONTENT_SIZE');
    const job = { id: msg.id, owner: sender.tab.id, origin, content, status: 'opening', created: Date.now() };
    await put(job);
    await chrome.alarms.create('expire:' + job.id, { when: job.created + TTL });
    try {
      const tab = await chrome.tabs.create({ url: WRITE_URL });
      await put({ ...job, tabId: tab.id, status: 'waiting' });
      if (tab.status === 'complete') await processTab(tab.id, tab.url);
    } catch { await finish(job, 'failed', 'OPEN_FAILED'); }
    return { ok: true, status: 'waiting' };
  }).then(reply, e => reply({ ok: false, code: e.message || 'FAILED' }));
  return true;
});
async function processTab(tabId, url = '') {
  const jobs = Object.values(await chrome.storage.session.get(null));
  const job = jobs.find(j => j?.tabId === tabId && !terminal.has(j.status));
  if (!job || job.status === 'inserting') return;
  // 추가 로그인은 사용자가 직접 처리합니다. 쿠키나 자격 증명은 읽지 않습니다.
  if (!url.startsWith('https://blog.naver.com/')) {
    await put({ ...job, status: 'login_required' }); return;
  }
  try {
    // executeScript 완료를 기다리며 메시지 잠금을 잡으면 CLAIM 요청과 교착됩니다.
    chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['content.js'] })
      .catch(() => locked(async () => { const latest = await get(job.id); if (latest && !terminal.has(latest.status)) await finish(latest, 'failed', 'EDITOR_ACCESS'); }));
  } catch { await finish(job, 'failed', 'EDITOR_ACCESS'); }
}
chrome.tabs.onUpdated.addListener((id, info, tab) => {
  if (info.status === 'complete') locked(() => processTab(id, tab.url)).catch(() => {});
});
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  locked(async () => {
    if (!sender.url?.startsWith('https://blog.naver.com/')) return { ok: false };
    const jobs = Object.values(await chrome.storage.session.get(null));
    const job = jobs.find(j => j?.tabId === sender.tab?.id && !terminal.has(j.status));
    if (!job) return { ok: false };
    if (msg.type === 'CLAIM' && ['waiting', 'login_required'].includes(job.status)) {
      await put({ ...job, status: 'inserting', frameId: sender.frameId });
      return { ok: true, id: job.id, content: serializeContent(job.content) };
    }
    if (msg.type === 'UPLOAD_IMAGE' && job.id === msg.id && job.status === 'inserting' && job.frameId === sender.frameId) {
      const block = Number.isInteger(msg.index) && job.content.blocks[msg.index];
      if (!block || block.type !== 'image' || !block.url.startsWith('data:')) return { ok: false, code: 'IMAGE_UPLOAD' };
      if ((job.submittedImages ?? []).includes(msg.index)) return { ok: false, code: 'IMAGE_DUPLICATE' };
      await put({ ...job, submittedImages: [...(job.submittedImages ?? []), msg.index] });
      try {
        const results = await chrome.scripting.executeScript({
          target: { tabId: job.tabId, frameIds: [job.frameId] }, world: 'MAIN',
          func: uploadEditorImage,
          args: [block.url, `photo-${msg.index}.${block.url.startsWith('data:image/png;') ? 'png' : block.url.startsWith('data:image/webp;') ? 'webp' : 'jpg'}`],
        });
        return results[0]?.result ?? { ok: false, code: 'IMAGE_UPLOAD' };
      } catch { return { ok: false, code: 'IMAGE_UPLOAD' }; }
    }
    if (msg.type === 'RESULT' && job.id === msg.id && job.status === 'inserting' && job.frameId === sender.frameId) {
      const code = ['NONEMPTY', 'TITLE', 'BODY', 'VERIFY', 'IMAGE_LOAD', 'IMAGE_UPLOAD', 'IMAGE_POSITION'].includes(msg.code) ? msg.code : 'INSERT_CHECK';
      await finish(job, msg.ok ? 'done' : 'failed', msg.ok ? undefined : code);
      return { ok: true };
    }
    return { ok: false };
  }).then(reply, () => reply({ ok: false }));
  return true;
});
chrome.tabs.onRemoved.addListener(id => locked(async () => {
  for (const job of Object.values(await chrome.storage.session.get(null))) {
    if (job?.tabId === id && !terminal.has(job.status)) await finish(job, 'failed', 'TAB_CLOSED');
  }
}).catch(() => {}));
chrome.alarms.onAlarm.addListener(alarm => locked(async () => {
  if (alarm.name.startsWith('expire:')) {
    const id = alarm.name.slice(7), job = await get(id);
    if (job && !terminal.has(job.status)) await finish(job, 'failed', 'TIMEOUT');
    await chrome.alarms.create('remove:' + id, { when: Date.now() + TTL });
  } else if (alarm.name.startsWith('remove:')) await chrome.storage.session.remove(PREFIX + alarm.name.slice(7));
}).catch(() => {}));
