/**
 * 기능 스위치로 감싸는 공통 부품 (DESIGN.md 4-5). 화면마다 따로 만들지 않는다.
 * 켜져 있으면 그대로 보여 주고, 꺼져 있으면 흐리게 두고 클릭·키보드를 막은 뒤 "준비 중이에요"를 띄운다.
 */
import type { ReactNode } from 'react';
import { isOn, type FeatureName } from '../features';
import styles from './Feature.module.css';
import { t } from '../i18n';

type Props = { name: FeatureName; children: ReactNode; className?: string };
type BlockProps = { name: FeatureName; children?: ReactNode; className?: string };

export function Feature({ name, children, className }: Props) {
  if (isOn(name)) return <>{children}</>;
  return (
    <span className={`${styles.off} ${className ?? ''}`} aria-disabled="true">
      <span inert className={styles.inner}>
        {children}
      </span>
      <span role="tooltip" className={styles.tip}>
        {t('준비 중이에요')}
      </span>
    </span>
  );
}

/** 화면의 큰 영역이 꺼졌을 때: 흐린 박스와 "준비 중이에요" 한 줄 */
export function FeatureBlock({ name, children, className }: BlockProps) {
  if (isOn(name)) return <>{children}</>;
  return (
    <div className={`${styles.block} ${className ?? ''}`} aria-disabled="true">
      {t('준비 중이에요')}
    </div>
  );
}
