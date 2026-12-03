/**
 * 하루 LLM 호출 수 제한 (DESIGN.md 7-3). 브라우저마다 센다.
 * 마음먹으면 우회할 수 있는 약한 제한이다. 실제 제한은 백엔드에서 해야 한다 (BACKEND_TODO.md).
 */
import { readJSON, writeJSON } from './storage';
import { t } from '../i18n';
import { isOn } from '../features';

export const DAILY_LIMIT = 50;

export class UsageLimitError extends Error {
  constructor() {
    super(t('오늘은 여기까지 쓸 수 있어요. 내일 다시 이어서 써 주세요.'));
    this.name = 'UsageLimitError';
  }
}

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

type Count = { day: string; n: number };

export function consumeCall(): void {
  if (!isOn('dailyLimit')) return;
  const c = readJSON<Count>('usage', { day: today(), n: 0 });
  const current = c.day === today() ? c : { day: today(), n: 0 };
  if (current.n >= DAILY_LIMIT) throw new UsageLimitError();
  writeJSON('usage', { day: current.day, n: current.n + 1 });
}
