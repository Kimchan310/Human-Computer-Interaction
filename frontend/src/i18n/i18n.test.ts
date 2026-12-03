/**
 * 화면에 보이는 한국어가 모두 en.ts에 있는지 검사한다.
 * 새 문구를 넣었는데 이 테스트가 실패하면: t('문구')로 감싸고 en.ts에 영어를 적는다.
 * 영어로 바꾸지 않는 문구(서버에 보내는 값, 브랜드명 등)는 아래 KO_ONLY에 넣는다.
 */
import { describe, expect, it } from 'vitest';
import { en } from './en';
import { setLang, t } from './index';

/** src 아래 모든 .ts/.tsx 원문 (i18n 폴더, 테스트, 기능 스위치 주석은 뺀다) */
const SOURCES = import.meta.glob<string>(['../**/*.{ts,tsx}', '!../i18n/**', '!../**/*.test.ts', '!../features.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
});
const KO = /[가-힣]/;
const LITERAL = /'((?:[^'\\\n]|\\.)*[가-힣](?:[^'\\\n]|\\.)*)'/g;

/** 번역하지 않는 한국어 */
const KO_ONLY = new Set([
  // 한국어 서수 (영어 화면에서는 숫자를 쓴다, lib/korean.ts)
  '첫째', '둘째', '셋째', '넷째', '다섯째', '여섯째', '일곱째', '여덟째', '아홉째', '열째',
  // 서버 문구를 알아보는 데만 쓰는 앞부분
  '지금까지', '질문은 여기까지예요', '좋아요, 조금 더 이야기해 볼게요', '글이 완성됐어요',
  // 개발자용 오류
  'useAuth는 AuthProvider 안에서만 쓸 수 있어요',
]);
/** 따옴표 밖 한국어가 있어도 되는 줄 (브랜드, 언어 이름, 정규식) */
const RAW_OK = [/>맛보</, />한국어</, /^\s*한국어$/, /MATBO 맛보/, /TITLE_REQUEST = /, /번째`/];

function codeLines([path, text]: [string, string]) {
  return text
    .split('\n')
    .map((line, i) => ({ where: `${path.replace('../', '')}:${i + 1}`, code: line.split(/\s\/\/\s/)[0] }))
    .filter(({ code }) => !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(code) && KO.test(code));
}

describe('영어 화면', () => {
  const lines = Object.entries(SOURCES).flatMap(codeLines);

  it('원문을 읽었다', () => expect(Object.keys(SOURCES).length).toBeGreaterThan(20));

  it('따옴표 안 한국어는 모두 영어 번역이 있다', () => {
    const missing = lines.filter(({ code }) => !RAW_OK.some((r) => r.test(code))).flatMap(({ where, code }) =>
      [...code.matchAll(LITERAL)].map((m) => m[1]).filter((k) => !(k in en) && !KO_ONLY.has(k)).map((k) => `${where}  ${k}`),
    );
    expect(missing).toEqual([]);
  });

  it('따옴표 밖에 남은 한국어가 없다 (t()로 감쌌다)', () => {
    const raw = lines.filter(({ code }) => KO.test(code.replace(LITERAL, '')) && !RAW_OK.some((r) => r.test(code))).map((l) => `${l.where}  ${l.code.trim()}`);
    expect(raw).toEqual([]);
  });

  it('번역에 들어갈 자리({n} 등)가 한국어와 같다', () => {
    const slots = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
    expect(Object.keys(en).filter((k) => slots(k) !== slots(en[k]))).toEqual([]);
  });

  it('t()가 언어에 따라 바꾸고 자리를 채운다', () => {
    setLang('en');
    expect(t('답을 {p} 문단에 반영했어요.', { p: '1, 3' })).toBe('Added your answer to paragraph 1, 3.');
    expect(t('사전에 없는 문구')).toBe('사전에 없는 문구');
    setLang('ko');
    expect(t('{n}분 전 저장', { n: 2 })).toBe('2분 전 저장');
  });
});
