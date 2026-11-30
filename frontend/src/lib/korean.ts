import { getLang } from '../i18n';
const ORDINALS = ['첫째', '둘째', '셋째', '넷째', '다섯째', '여섯째', '일곱째', '여덟째', '아홉째', '열째'];

/** 0 → "첫째", 2 → "셋째", 10 → "11번째". 영어 화면에서는 "1", "3" (문장은 "paragraph {p}") */
export function ordinal(index: number): string {
  if (getLang() === 'en') return String(index + 1);
  return ORDINALS[index] ?? `${index + 1}번째`;
}

/** [0, 2] → "첫째·셋째" */
export function ordinals(indexes: number[]): string {
  return [...indexes].sort((a, b) => a - b).map(ordinal).join(getLang() === 'en' ? ', ' : '·');
}
