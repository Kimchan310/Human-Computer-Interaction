/** 실행 방법은 server/entry/README.md 참조. 모든 API는 가짜 응답이며 실제 네이버/LLM을 호출하지 않는다. */
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const base = process.env.ENTRY_TEST_URL || 'http://127.0.0.1:5188';
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  let checks = 0;
  try {
    async function setup(mode) {
      const context = await browser.newContext();
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      let entry = null, profiles = [], starts = 0, polls = 0, restoreFail = false;
      const user = { id: 1, blog_name: '테스트', blog_url: '', email: '', is_demo: false };
      await page.route('**/api/**', async route => {
        const path = new URL(route.request().url()).pathname;
        if (!path.startsWith('/api/')) return route.continue();
        let body = {}, status = 200;
        if (path === '/api/entry/start') {
          starts++;
          entry = { status: mode === 'guest' ? 'default' : mode === 'cached' ? 'ready' : 'building', source: mode === 'cached' ? 'personal' : null };
          body = { user, token: 'test-token', entry, profile: null };
        } else if (path === '/api/entry') {
          if (mode === 'invalid') entry = { status: 'invalid', message: '존재하지 않는 블로그 ID입니다. 블로그 ID를 확인한 후 다시 입력해 주세요.' };
          if (mode === 'insufficient') entry = { status: 'insufficient' };
          if (mode === 'network' && polls++ === 0) entry = { status: 'network_error', message: '네이버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.' };
          else if (mode === 'network') entry = { status: 'ready', source: 'personal' };
          body = { entry, profile: null };
        } else if (path === '/api/entry/retry') { entry = { status: 'building' }; body = { entry, profile: null }; }
        else if (path === '/api/entry/defaults') body = { profiles };
        else if (path === '/api/entry/default') { entry = { status: 'ready', source: 'default' }; body = { entry, profile: null }; }
        else if (path === '/api/me') {
          if (restoreFail) { status = 503; body = { detail: '연결 실패' }; }
          else body = { user, entry, profile: null };
        }
        else if (path === '/api/memos') body = { memos: [] };
        else if (path === '/api/sessions') body = { sessions: [] };
        await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      });
      await page.goto(base + '/login');
      await page.getByLabel('네이버 블로그 ID', { exact: true }).waitFor();
      return { page, context, errors, setProfiles: value => profiles = value, starts: () => starts,
        failRestore: value => restoreFail = value };
    }
    async function submit(page) {
      await page.getByLabel('네이버 블로그 ID', { exact: true }).fill('someone');
      await page.getByRole('button', { name: '내 문체로 시작하기' }).click();
    }
    let s = await setup('guest');
    assert.equal(await s.page.locator('input[type=password]').count(), 0);
    await s.page.getByRole('button', { name: 'ID 없이 진행하기', exact: true }).click();
    await s.page.getByRole('dialog').waitFor({ state: 'visible' });
    await s.page.getByRole('button', { name: '블로그 ID 입력하기', exact: true }).click();
    assert.equal(s.starts(), 0);
    await s.page.getByRole('button', { name: 'ID 없이 진행하기', exact: true }).click();
    await s.page.getByRole('button', { name: '그대로 진행하기', exact: true }).click();
    await s.page.getByText('아직 준비된 기본 문체 프로필이 없습니다.', { exact: false }).waitFor();
    assert.equal(await s.page.getByRole('button', { name: '선택 완료' }).isDisabled(), true);
    assert.equal(s.starts(), 1); checks++;
    s.setProfiles([{ id: 'fixture', name: '테스트용 카드', description: '실제 서비스 데이터가 아닌 테스트 fixture' }]);
    await s.page.reload(); // [목록 새로고침] 버튼은 뺐다: 화면에 다시 들어오면 목록을 새로 받는다
    await s.page.getByRole('button', { name: /테스트용 카드/ }).click();
    assert.equal(await s.page.getByRole('button', { name: /테스트용 카드/ }).getAttribute('aria-pressed'), 'true');
    await s.page.getByRole('button', { name: '선택 완료' }).click();
    await s.page.waitForURL(base + '/');
    assert.deepEqual(s.errors, []); checks++;
    s.failRestore(true);
    await s.page.reload();
    await s.page.getByRole('button', { name: '세션 다시 불러오기' }).waitFor();
    assert.ok(await s.page.evaluate(() => Object.values(sessionStorage).some(v => v.includes('test-token'))));
    s.failRestore(false);
    await s.page.getByRole('button', { name: '세션 다시 불러오기' }).click();
    await s.page.waitForURL(base + '/'); checks++;
    await s.context.close();
    for (const mode of ['invalid', 'insufficient', 'network', 'cached']) {
      s = await setup(mode); await submit(s.page);
      if (mode === 'invalid') {
        await s.page.getByText('존재하지 않는 블로그 ID입니다.', { exact: false }).waitFor();
        assert.equal(await s.page.getByText('원하는 기본 문체를 선택해 주세요', { exact: true }).count(), 0);
        await s.page.getByRole('button', { name: '블로그 ID 다시 입력하기' }).click();
        await s.page.getByLabel('네이버 블로그 ID', { exact: true }).waitFor();
      } else if (mode === 'insufficient') {
        await s.page.getByText('문체를 분석할 수 있는 블로그 글이 부족합니다.', { exact: false }).waitFor();
        await s.page.getByRole('button', { name: '선택 완료' }).waitFor();
        assert.equal(await s.page.getByRole('button', { name: '선택 완료' }).isDisabled(), true);
      } else {
        if (mode === 'network') {
          await s.page.getByRole('button', { name: '다시 시도', exact: true }).click();
        }
        await s.page.waitForURL(base + '/');
      }
      assert.deepEqual(s.errors, []); checks++;
      await s.context.close();
    }
    console.log('PASS: ' + checks + ' browser scenarios');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
