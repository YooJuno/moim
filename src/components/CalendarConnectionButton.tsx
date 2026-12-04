import { CalendarDays, Check, MessageCircle, RefreshCw } from 'lucide-react';
import { useId } from 'react';
import { useI18n } from '../lib/preferences';
import './calendar-connections.css';

export function CalendarConnectionButton({ provider, state, stateLabel, onClick }: {
  provider: 'google' | 'kakao';
  state?: 'connected' | 'changed';
  stateLabel?: string;
  onClick: () => void;
}) {
  const { t } = useI18n();
  const statusId = useId();
  const label = provider === 'google' ? 'Google 캘린더' : '카카오 캘린더';
  const status = state ? (stateLabel ?? t(state === 'connected' ? '연결됨' : '변경사항 있음')) : undefined;
  const Icon = provider === 'google' ? CalendarDays : MessageCircle;
  return <button type="button" className="calendar-connection-action" aria-label={t(label)}
    aria-describedby={status ? statusId : undefined} title={status ? `${t(label)} · ${status}` : t(label)} onClick={onClick}>
    <span className={`calendar-connection-provider ${provider}`} aria-hidden="true"><Icon size={15}/></span>
    <span className="calendar-connection-label">{provider === 'google' ? 'Google' : t('카카오')}</span>
    {status && <span id={statusId} className={`calendar-connection-state ${state}`}>
      {state === 'connected' ? <Check size={13} aria-hidden="true"/> : <RefreshCw size={13} aria-hidden="true"/>}
      <span className="sr-only">{status}</span>
    </span>}
  </button>;
}
