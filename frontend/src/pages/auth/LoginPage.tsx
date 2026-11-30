/** 로그인 (SPEC 3장, 시안 login.html). 백엔드가 이메일로만 로그인해서 "아이디" 대신 "이메일"을 받는다. */
import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { Feature } from '../../components/Feature';
import { useAuth } from '../../lib/auth';
import { t, useLang } from '../../i18n';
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
      <LangSwitch />
      <p className={styles.brand}>MATBO 맛보</p>
      <h1 className={styles.hero}>
        {t('맛있는 기억,')}
        <br />
        {t('말하면 내 글이 되니까.')}
      </h1>
      <p className={styles.heroSub}>
        {t('맛과 분위기부터 그날의 기억까지,')}
        <br />
        {t('맛보가 질문하고 내 말투로 블로그에 담아드려요.')}
      </p>

      {/* 장식용 대화 예시 (눌러도 아무 일 없음, SPEC 3장) */}
      <div aria-hidden="true" className={styles.bubbles}>
        <div className={styles.bubbleBot}>
          <b>{t('맛보')}</b>
          <span>{t('오늘 먹은 음식 중 뭐가 가장 기억에 남아요?')}</span>
        </div>
        <div className={styles.bubbleMe}>
          <b>{t('나')}</b>
          <span>{t('바삭한 돈카츠랑 조용한 분위기가 좋았어.')}</span>
        </div>
      </div>

      <form className={styles.card} onSubmit={submit} noValidate>
        <h2 className={styles.cardTitle}>{t('로그인')}</h2>

        <label htmlFor="lid" className={styles.label}>
          {t('이메일')}
        </label>
        <input
          id="lid"
          type="email"
          autoComplete="email"
          placeholder={t('이메일을 입력해 주세요')}
          className={errors.email ? styles.inputError : styles.input}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        {errors.email && <p className={styles.fieldError}>{errors.email}</p>}

        <label htmlFor="lpw" className={styles.labelGap}>
          {t('비밀번호')}
        </label>
        <input
          id="lpw"
          type="password"
          autoComplete="current-password"
          placeholder={t('비밀번호를 입력해 주세요')}
          className={errors.password ? styles.inputError : styles.input}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {errors.password && <p className={styles.fieldError}>{errors.password}</p>}

        <Feature name="login">
          <button type="submit" className={styles.primary} style={{ width: '100%' }} disabled={busy}>
            {t('로그인')}
          </button>
        </Feature>

        <p className={styles.switch}>
          {t('아직 계정이 없나요?')} <Link to="/signup">{t('회원가입')}</Link>
        </p>

        <div className={styles.or}>
          <span />
          {t('또는')}
          <span />
        </div>

        <Feature name="guestMode">
          <button type="button" className={styles.guest} onClick={tryGuest} disabled={busy}>
            {busy ? t('준비하는 중…') : t('로그인 없이 체험하기')}
          </button>
        </Feature>
        {/* 게스트는 블로그가 없어 기본 말투로 쓴다 (시안의 "예시 푸드 블로거의 말투" 대신) */}
        <p className={styles.guestNote}>{t('가입 없이 기본 말투로 바로 써 볼 수 있어요. 창을 닫으면 사라지는 일회용 계정이에요.')}</p>
        {errors.form && <p className={styles.formError}>{errors.form}</p>}
      </form>
    </main>
  );
}
