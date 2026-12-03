import { useEffect, useState } from 'react';
import { getFinalAnalysis, startFinalAnalysis } from '../api/sessions';
import type { BackendArticle } from '../api/types';
import { t } from '../i18n';

type Props = { id: string; article: BackendArticle };
export function FinalAnalysis({ id, article }: Props) {
  const [summary, setSummary] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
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
