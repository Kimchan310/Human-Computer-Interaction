/** 날짜 표시: "11.20", "어제 저장", "3일 전 저장" */
import { t } from '../i18n';

const DAY = 24 * 60 * 60 * 1000;

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

export function shortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getMonth() + 1}.${String(d.getDate()).padStart(2, '0')}`;
}

export function savedAgo(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const days = Math.round((startOfDay(now) - startOfDay(d)) / DAY);
  if (days <= 0) {
    const min = Math.floor((now.getTime() - d.getTime()) / 60000);
    if (min < 1) return t('방금 저장');
    if (min < 60) return t('{n}분 전 저장', { n: min });
    return t('{n}시간 전 저장', { n: Math.floor(min / 60) });
  }
  if (days === 1) return t('어제 저장');
  if (days < 7) return t('{n}일 전 저장', { n: days });
  return t('{date} 저장', { date: shortDate(iso) });
}
