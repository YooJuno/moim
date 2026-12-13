import { useI18n } from '../lib/preferences';
import type { BasketballPosition } from '../lib/types';
import { Field } from './ui';

const labels: Record<BasketballPosition, string> = {
  PG: '포인트 가드', SG: '슈팅 가드', SF: '스몰 포워드', PF: '파워 포워드', C: '센터',
};

export function BasketballPositionField({ value, onChange }: {
  value: BasketballPosition | '';
  onChange: (value: BasketballPosition | '') => void;
}) {
  const { t } = useI18n();
  return <Field label={t('농구 포지션')}>
    <select value={value} onChange={event => onChange(event.target.value as BasketballPosition | '')}>
      <option value="">{t('선택 안 함')}</option>
      {Object.entries(labels).map(([code, label]) => <option key={code} value={code}>{code} · {t(label)}</option>)}
    </select>
  </Field>;
}
