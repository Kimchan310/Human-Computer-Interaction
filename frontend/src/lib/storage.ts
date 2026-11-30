/** 브라우저 저장. 사생활 보호 모드 등에서 막혀도 화면이 깨지지 않게 모두 try/catch로 감싼다. */
const PREFIX = 'matbo:';

type Area = 'local' | 'session';

function area(kind: Area): Storage | null {
  try {
    return kind === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

export function readJSON<T>(key: string, fallback: T, kind: Area = 'local'): T {
  try {
    const raw = area(kind)?.getItem(PREFIX + key);
    return raw == null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

export function writeJSON(key: string, value: unknown, kind: Area = 'local'): void {
  try {
    if (value === undefined || value === null) area(kind)?.removeItem(PREFIX + key);
    else area(kind)?.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    /* 저장 못 해도 계속 동작 */
  }
}

export function removeKey(key: string, kind: Area = 'local'): void {
  try {
    area(kind)?.removeItem(PREFIX + key);
  } catch {
    /* 무시 */
  }
}
