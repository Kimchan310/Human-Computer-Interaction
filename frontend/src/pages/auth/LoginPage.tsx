/**
 * 로그인 (SPEC 3장). 모양은 DESIGN.md 6장: 사이드바 없이 가운데, 세이지 번짐 배경, 알약 입력칸.
 * 백엔드가 이메일로만 로그인해서 "아이디" 대신 "이메일"을 받는다.
 */
import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { Feature } from '../../components/Feature';
import { useAuth } from '../../lib/auth';
import { t, useLang } from '../../i18n';
import ui from '../../components/ui.module.css';
import styles from './Auth.module.css';

export function LangSwitch() {
  const [lang, setLang] = useLang();
  return (
    <div className={styles.lang}>
      <button type="button" className={lang === 'ko' ? styles.langOn : undefined} onClick={() => setLang('ko')}>
        한국어
      </button>
      <i>|</i>
      <button type="button" className={lang === 'en' ? styles.langOn : undefined} onClick={() => setLang('en')}>
        English
      </button>
    </div>
  );
}

export function LoginPage() {
  const { user, login, startGuest } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ email?: string; password?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to="/" replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const next = {
      email: email.trim() ? undefined : t('이메일을 입력해 주세요'),
      password: password ? undefined : t('비밀번호를 입력해 주세요'),
    };
    setErrors(next);
    if (next.email || next.password) return;
    setBusy(true);
    try {
      await login(email, password);
      navigate('/', { replace: true });
    } catch (err) {
      setErrors({ form: err instanceof Error ? err.message : t('로그인하지 못했어요.') });
      setBusy(false);
    }
  };

  const tryGuest = async () => {
    setBusy(true);
    setErrors({});
    try {
      await startGuest();
      navigate('/', { replace: true });
    } catch (err) {
      setErrors({ form: err instanceof Error ? err.message : t('잠깐 문제가 생겼어요. 다시 눌러 주세요.') });
      setBusy(false);
    }
  };

  return (
    <main className={styles.page}>
      <AuthBackdrop />
      <LangSwitch />
      <form className={styles.form} onSubmit={submit} noValidate>
        <p className={styles.logo}>blow</p>
        <p className={styles.sub}>{t('말하면 내 말투의 글이 되는 맛집 블로그 도우미')}</p>

        <label htmlFor="lid" className="sr-only">
          {t('이메일')}
        </label>
        <input
          id="lid"
          type="email"
          autoComplete="email"
          placeholder={t('이메일')}
          className={errors.email ? ui.fieldError : ui.field}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        {errors.email && <p className={styles.fieldError}>{errors.email}</p>}

        <label htmlFor="lpw" className="sr-only">
          {t('비밀번호')}
        </label>
        <input
          id="lpw"
          type="password"
          autoComplete="current-password"
          placeholder={t('비밀번호')}
          className={errors.password ? ui.fieldError : ui.field}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {errors.password && <p className={styles.fieldError}>{errors.password}</p>}

        <Feature name="login">
          <button type="submit" className={`${ui.btnDark} ${ui.btnBig} ${styles.wide}`} disabled={busy}>
            {t('로그인')}
          </button>
        </Feature>
        <Feature name="guestMode">
          <button type="button" className={`${ui.btnSoft} ${ui.btnBig} ${styles.wide}`} onClick={tryGuest} disabled={busy}>
            {busy ? t('준비하는 중…') : t('로그인 없이 체험하기')}
          </button>
        </Feature>
        {/* 게스트는 블로그가 없어 기본 말투로 쓴다 */}
        <p className={styles.note}>{t('체험은 기본 말투로 쓰고, 창을 닫으면 사라져요')}</p>
        {errors.form && <p className={styles.fieldError}>{errors.form}</p>}

        <p className={styles.switch}>
          {t('아직 계정이 없나요?')} <Link to="/signup">{t('회원가입')}</Link>
        </p>
      </form>
    </main>
  );
}

/** 홈 첫 화면과 같은 세이지 번짐 (움직이지 않음) */
export function AuthBackdrop() {
  return (
    <>
      <div aria-hidden="true" className={styles.blobA} />
      <div aria-hidden="true" className={styles.blobB} />
    </>
  );
}
