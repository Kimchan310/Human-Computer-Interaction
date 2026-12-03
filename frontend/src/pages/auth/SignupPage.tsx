export function blogIdFrom(value: string): string {
  const v = value.trim();
  const m = v.match(/blog\.naver\.com\/([A-Za-z0-9_-]+)/);
  return (m ? m[1] : v.replace(/^@/, '')).replace(/[^A-Za-z0-9_-]/g, '');
}

export { EntryPage as SignupPage } from '../../features/entry/EntryPage';
