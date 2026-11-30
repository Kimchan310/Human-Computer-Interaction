import { describe, expect, it } from 'vitest';
import { blogIdFrom } from '../pages/auth/SignupPage';
import { articleHtml } from './copy';
import { savedAgo, shortDate } from './date';

describe('회원가입 블로그 주소', () => {
  it('전체 링크를 붙여 넣어도 아이디만 남긴다', () => {
    expect(blogIdFrom('https://blog.naver.com/matbo_lover')).toBe('matbo_lover');
    expect(blogIdFrom('m.blog.naver.com/abc-12/223456')).toBe('abc-12');
    expect(blogIdFrom(' my id ')).toBe('myid');
  });
});

describe('날짜', () => {
  const now = new Date(2026, 10, 30, 15, 0);
  it('저장 시각', () => {
    expect(savedAgo(new Date(2026, 10, 30, 14, 58).toISOString(), now)).toBe('2분 전 저장');
    expect(savedAgo(new Date(2026, 10, 29, 9, 0).toISOString(), now)).toBe('어제 저장');
    expect(savedAgo(new Date(2026, 10, 27, 9, 0).toISOString(), now)).toBe('3일 전 저장');
    expect(shortDate(new Date(2026, 10, 3).toISOString())).toBe('11.03');
  });
});

describe('네이버용 복사', () => {
  it('제목과 문단을 HTML로, 특수문자는 안전하게', () => {
    const html = articleHtml({
      title: '빵 <맛집>',
      title_locked: false,
      deleted_texts: [],
      blocks: [{ id: 'a', text: '첫 줄\n둘째 줄', locked: false }],
    });
    expect(html).toContain('<h2>빵 &lt;맛집&gt;</h2>');
    expect(html).toContain('첫 줄<br>둘째 줄');
  });
});
