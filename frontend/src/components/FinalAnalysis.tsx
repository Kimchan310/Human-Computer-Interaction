import { useEffect, useState } from 'react';
import { getFinalAnalysis, startFinalAnalysis } from '../api/sessions';
import type { BackendArticle } from '../api/types';
import { t } from '../i18n';

/** onSettled: 분석이 끝나면(성공이든 실패든) 한 번 알린다. 완성 화면이 그때까지 "마무리하는 중" 패널을 띄운다. */
type Props = { id: string; article: BackendArticle; onSettled?: () => void };
export function FinalAnalysis({ id, article, onSettled }: Props) {
  const [summary, setSummary] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!loading) onSettled?.();
  }, [loading, onSettled]);
  const revision = JSON.stringify([article.title, article.blocks.map(b => b.text)]);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    setSummary(null); setLoading(true);
    const apply = (result: { status: string; summary: string | null }) => {
      if (!alive) return;
      if (result.status === 'ready' && result.summary) {
        setSummary(result.summary); setLoading(false);
      } else if (result.status === 'running' && attempts++ < 150) {
        timer = setTimeout(() => { void poll(); }, 1000);
      } else {
        setLoading(false);
      }
    };
    const poll = async () => {
      try { apply(await getFinalAnalysis(id)); }
      catch { if (alive) setLoading(false); }
    };
    void startFinalAnalysis(id).then(apply).catch(() => { if (alive) setLoading(false); });
    return () => { alive = false; clearTimeout(timer); };
  }, [id, revision]);
  return <p role="status" aria-live="polite">
    {loading ? t('완성된 글의 특성을 살펴보고 있어요…') : summary ?? t('글은 저장됐어요. 현재 분석 결과를 표시할 수 없어요.')}
  </p>;
}
