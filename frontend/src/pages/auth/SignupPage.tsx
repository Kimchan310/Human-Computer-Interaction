/** 회원가입 (SPEC 3장, 시안 signup.html). 가입하면 서버가 블로그 공개 글로 말투 분석을 시작한다. */
import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { Feature } from '../../components/Feature';
import { useAuth } from '../../lib/auth';
import { LangSwitch } from './LoginPage';
import styles from './Auth.module.css';
import { t } from '../../i18n';

/** 전체 링크를 붙여 넣어도 아이디만 남긴다 */
export function blogIdFrom(value: string): string {
  const v = value.trim();
  const m = v.match(/blog\.naver\.com\/([A-Za-z0-9_-]+)/);
  return (m ? m[1] : v.replace(/^@/, '')).replace(/[^A-Za-z0-9_-]/g, '');
}

export function SignupPage() {
  const { user, signup } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [blog, setBlog] = useState('');
  const [agree, setAgree] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to="/" replace />;

  const mismatch = pw2.length > 0 && pw !== pw2;
  const shortPw = pw.length > 0 && pw.length < 8;
  const ready = agree && email.trim() && pw.length >= 8 && pw === pw2 && blog;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      await signup(email, pw, blog);
      navigate('/', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : t('가입하지 못했어요.'));
      setBusy(false);
    }
  };

  return (
    <main className={styles.page} style={{ padding: '14px 18px 40px' }}>
      <LangSwitch />
      <Link to="/login" className={styles.brandLink}>
        MATBO 맛보
      </Link>
      <div className={styles.signupWrap}>
        <div className={styles.signupCard}>
          <h1 className={styles.signupTitle}>{t('회원가입')}</h1>
          <form className={styles.form} onSubmit={submit} noValidate>
            <div className={styles.field}>
              <label htmlFor="su-id">{t('이메일')}</label>
              <input id="su-id" type="email" autoComplete="username" placeholder={t('이메일')} className={styles.input} value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div className={styles.field}>
              <label htmlFor="su-pw">{t('비밀번호')}</label>
              <input id="su-pw" type="password" autoComplete="new-password" placeholder={t('8자 이상')} className={shortPw ? styles.inputError : styles.input} value={pw} onChange={(e) => setPw(e.target.value)} />
              {shortPw && <p className={styles.fieldError}>{t('8자 이상 입력해 주세요')}</p>}
            </div>
            <div className={styles.field}>
              <label htmlFor="su-pw2">{t('비밀번호 확인')}</label>
              <input id="su-pw2" type="password" autoComplete="new-password" placeholder={t('한 번 더')} className={mismatch ? styles.inputError : styles.input} value={pw2} onChange={(e) => setPw2(e.target.value)} />
              {mismatch && <p className={styles.fieldError}>{t('비밀번호가 달라요')}</p>}
            </div>
            <div className={styles.field}>
              <label htmlFor="su-blog">{t('네이버 블로그 ID')}</label>
              <div className={styles.blog}>
                <span>blog.naver.com/</span>
                <input id="su-blog" type="text" placeholder={t('아이디')} value={blog} onChange={(e) => setBlog(blogIdFrom(e.target.value))} />
              </div>
            </div>
            <label className={styles.agree}>
              <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
              {t('공개 글을 말투 분석에 활용 (필수)')}
            </label>
            <Feature name="login">
              <button type="submit" className={styles.signupBtn} style={{ width: '100%' }} disabled={!ready || busy}>
                {busy ? t('가입하는 중…') : t('가입하기')}
              </button>
            </Feature>
            {error && <p className={styles.formError}>{error}</p>}
          </form>
          <p className={styles.switchSmall}>
            {t('이미 계정이 있나요?')} <Link to="/login">{t('로그인')}</Link>
          </p>
        </div>
      </div>
    </main>
  );
}
