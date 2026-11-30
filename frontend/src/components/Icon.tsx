import type { ReactElement } from 'react';

/** SPEC 1장: 아이콘은 카메라, 설정 톱니, 닫기, 화살표, 펼침 꺾쇠만 (시안에 있는 자물쇠, 멈춤/재생, 사람 포함). 경로는 시안 SVG 그대로. */
type Name = 'camera' | 'close' | 'arrow' | 'chevron' | 'lock' | 'pause' | 'play' | 'person' | 'logo';

const PATHS: Record<Name, ReactElement> = {
  camera: (
    <>
      <rect x="3" y="6" width="18" height="14" rx="3" />
      <circle cx="12" cy="13" r="3.5" />
      <path d="M8.5 6l1.5-2.5h4L15.5 6" />
    </>
  ),
  close: <path d="M6 6l12 12M18 6L6 18" />,
  arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
  chevron: <path d="M6 9l6 6 6-6" />,
  lock: (
    <>
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </>
  ),
  pause: (
    <>
      <rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none" />
      <rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" stroke="none" />
    </>
  ),
  play: <path d="M7 5l12 7-12 7z" fill="currentColor" stroke="none" />,
  person: (
    <>
      <circle cx="12" cy="8.5" r="3.8" />
      <path d="M4.5 20c1.2-3.6 4.1-5.5 7.5-5.5s6.3 1.9 7.5 5.5" />
    </>
  ),
  logo: (
    <>
      <path d="M4.2 12h15.6a7.8 7.8 0 0 1-15.6 0z" />
      <path d="M9 7.8c0-1.2 1.2-1.2 1.2-2.4M12.6 7.8c0-1.2 1.2-1.2 1.2-2.4" />
      <path d="M8.4 19.8h7.2" />
    </>
  ),
};

type Props = { name: Name; size?: number; strokeWidth?: number; className?: string };

export function Icon({ name, size = 18, strokeWidth = 2, className }: Props) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {PATHS[name]}
    </svg>
  );
}
