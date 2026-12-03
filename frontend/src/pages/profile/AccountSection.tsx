/**
 * 프로필 맨 아래 계정 설정 (구분선 아래 목록): 비밀번호 바꾸기, 탈퇴하기 (서버 API).
 * 게스트는 비밀번호가 없고 로그아웃하면 체험이 끝나서 이 박스를 보여 주지 않는다.
 */
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { changePassword, deleteAccount } from '../../api/auth';
import { useAuth } from '../../lib/auth';
import { t } from '../../i18n';
import ui from '../../components/ui.module.css';
import styles from './Profile.module.css';

export function AccountSection() {
  return (
    <section aria-label={t('계정')} className={styles.account}>
      <h2 className={styles.accountTitle}>{t('계정')}</h2>
      <PasswordRow />
      <DeleteRow />
    </section>
  );
}

function PasswordRow() {
  const [open, setOpen] = useState(false);
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  const close = () => {
    setOpen(false);
    setCur('');
    setNext('');
    setAgain('');
    setError(null);
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (next.length < 8) return setError(t('새 비밀번호는 8자 이상이어야 해요.'));
    if (next !== again) return setError(t('새 비밀번호가 서로 달라요.'));
    setBusy(true);
    setError(null);
    try {
      await changePassword(cur, next);
      close();
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('비밀번호를 바꾸지 못했어요.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.accountRow}>
      <div className={styles.accountHead}>
        <b>{t('비밀번호')}</b>
        {done && !open && <span className={styles.hint}>{t('비밀번호를 바꿨어요.')}</span>}
        {!open && (
          <button
            type="button"
            className={ui.btnSoft}
            onClick={() => {
              setDone(false);
              setOpen(true);
            }}
          >
            {t('비밀번호 바꾸기')}
          </button>
        )}
      </div>
      {open && (
        <form className={styles.accountForm} onSubmit={submit}>
          <input className={ui.field} type="password" autoComplete="current-password" placeholder={t('현재 비밀번호')} aria-label={t('현재 비밀번호')} value={cur} onChange={(e) => setCur(e.target.value)} autoFocus />
          <input className={ui.field} type="password" autoComplete="new-password" placeholder={t('새 비밀번호 (8자 이상)')} aria-label={t('새 비밀번호')} value={next} onChange={(e) => setNext(e.target.value)} />
          <input className={ui.field} type="password" autoComplete="new-password" placeholder={t('새 비밀번호 확인')} aria-label={t('새 비밀번호 확인')} value={again} onChange={(e) => setAgain(e.target.value)} />
          <p className={styles.hint}>{t('바꾸면 다른 기기에서는 다시 로그인해야 해요')}</p>
          {error && <p className={ui.error}>{error}</p>}
          <div className={styles.actions}>
            <button type="submit" className={ui.btnDark} disabled={busy || !cur || !next || !again}>
              {t('바꾸기')}
            </button>
            <button type="button" className={ui.btnSoft} onClick={close}>
              {t('취소')}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

function DeleteRow() {
  const { forget } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [pw, setPw] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const close = () => {
    setOpen(false);
    setPw('');
    setError(null);
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await deleteAccount(pw);
      forget();
      navigate('/login', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : t('탈퇴하지 못했어요.'));
      setBusy(false);
    }
  };

  return (
    <div className={styles.accountRow}>
      <div className={styles.accountHead}>
        <b>{t('탈퇴')}</b>
        {!open && (
          <button type="button" className={ui.btnDangerText} onClick={() => setOpen(true)}>
            {t('탈퇴하기')}
          </button>
        )}
      </div>
      {open && (
        <form className={styles.accountForm} onSubmit={submit}>
          <p className={styles.warn}>{t('쓴 글, 메모, 말투 분석이 모두 지워지고 되돌릴 수 없어요. 계속하려면 비밀번호를 입력해 주세요.')}</p>
          <input className={ui.field} type="password" autoComplete="current-password" placeholder={t('비밀번호')} aria-label={t('비밀번호')} value={pw} onChange={(e) => setPw(e.target.value)} autoFocus />
          {error && <p className={ui.error}>{error}</p>}
          <div className={styles.actions}>
            <button type="submit" className={ui.btnDanger} disabled={busy || !pw}>
              {t('모두 지우고 탈퇴하기')}
            </button>
            <button type="button" className={ui.btnSoft} onClick={close}>
              {t('취소')}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
