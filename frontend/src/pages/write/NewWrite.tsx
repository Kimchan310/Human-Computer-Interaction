/**
 * 새 글 만들기 (/write/new?start=free|memo|idle&memoId=<id>) → 백엔드에 세션을 만들고 /write/:id로 옮긴다.
 * 시작 방법은 브라우저에 저장해 두고, 대화창 첫 메시지를 1-1 / 1-2 / 1-3에 맞춰 보여 준다.
 * 메모로 시작해도 메모를 바로 보내지 않고 입력칸에 넣어 사용자가 덧붙여 보내게 한다 (DESIGN.md 5-4).
 * 홈 입력창에서 오면(state.first) 그 내용을 첫 답으로 바로 보낸다 (DESIGN.md 5-2).
 */
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { createSession } from '../../api/sessions';
import { useAuth } from '../../lib/auth';
import { saveStartMeta, type StartMode } from '../../lib/postMeta';
import styles from './Write.module.css';
import { t } from '../../i18n';

export function NewWrite() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const first = (useLocation().state as { first?: string } | null)?.first;
  const { user } = useAuth();
  const raw = params.get('start');
  const mode: StartMode = raw === 'memo' || raw === 'idle' ? raw : 'free';
  const memoId = params.get('memoId') ?? params.get('memo') ?? undefined; // 예전 주소(memo=)도 받는다
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const started = useRef(-1); // 개발 모드(StrictMode)에서 두 번 만들지 않게

  useEffect(() => {
    if (started.current === attempt) return;
    started.current = attempt;
    createSession(null)
      .then((r) => {
        saveStartMeta(String(user?.id ?? 'anon'), r.state.session_id, { mode, memoId, first });
        navigate(`/write/${r.state.session_id}`, { replace: true });
      })
      .catch((e) => setError(e instanceof Error ? e.message : t('잠깐 문제가 생겼어요.')));
  }, [attempt, navigate, mode, memoId, first, user]);

  return (
    <main className={styles.main}>
      <div className={styles.center}>
        {error ? (
          <>
            {error}
            <button
              type="button"
              className={styles.ghost}
              onClick={() => {
                setError(null);
                setAttempt(attempt + 1);
              }}
            >
              {t('다시 시도')}
            </button>
          </>
        ) : (
          <>
            <span className={styles.spinner} aria-hidden="true" />{t('새 글을 준비하는 중…')}
          </>
        )}
      </div>
    </main>
  );
}
