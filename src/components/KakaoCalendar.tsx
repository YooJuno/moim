import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CalendarPlus, RefreshCw } from 'lucide-react';
import { useI18n } from '../lib/preferences';
import { useApp } from '../lib/store';
import type { MoimEvent } from '../lib/types';
import {
    addToKakaoCalendar, getAccountProviders, getKakaoCalendarEventStatus, setKakaoCalendarAutomatic,
    startSocialAuth, useAuthProviderConfig,
} from '../lib/social-auth';
import type { AccountProviders, KakaoCalendarState } from '../lib/social-auth';
import { errorMessage, formatDate } from '../lib/utils';
import { Button, Modal, useToast } from './ui';
import { CalendarConnectionButton } from './CalendarConnectionButton';

const statusLabels: Record<KakaoCalendarState, string> = {
    not_attending: '참여 예정으로 응답하면 톡캘린더에 추가할 수 있어요.',
    not_added: '아직 내 톡캘린더에 반영되지 않았어요.',
    pending: '톡캘린더에 반영 중이에요. 잠시 후 다시 확인해 주세요.',
    synced: '내 톡캘린더에 반영됨',
    changed: '최근 일정 변경이 아직 반영되지 않았어요.',
    reconnect: '카카오 계정을 다시 연결해 주세요.',
    invalid_time: '톡캘린더는 시작·종료 시간이 5분 단위인 일정만 추가할 수 있어요.',
    failed: '톡캘린더에 반영하지 못했어요. 다시 반영을 시도해 주세요.',
    attention: '이전 요청의 반영 여부를 확인할 수 없어요. 톡캘린더에서 일정을 확인해 주세요.',
};

export function KakaoCalendarButton({ event }: { event: MoimEvent }) {
    const app = useApp();
    const { t } = useI18n();
    const config = useAuthProviderConfig();
    const [open, setOpen] = useState(false);
    const [params, setParams] = useSearchParams();
    const [access, setAccess] = useState<{ uid: string; calendar: AccountProviders['calendar'] } | null>(null);
    const [eventStatus, setEventStatus] = useState<KakaoCalendarState | null>(null);
    const [problem, setProblem] = useState('');
    const [revision, setRevision] = useState(0);
    const userId = app.user?.id;
    const attending = app.rsvps.some(rsvp => rsvp.eventId === event.id && rsvp.memberId === userId && rsvp.status === 'going');

    useEffect(() => {
        if (app.isDemo || !userId || !app.canParticipate || !config.enabled || !config.calendar.kakao) return;
        const controller = new AbortController();
        setEventStatus(null);
        setProblem('');
        void (async () => {
            try {
                const result = await getAccountProviders(controller.signal);
                if (controller.signal.aborted) return;
                setAccess({ uid: userId, calendar: result.calendar });
                if (!result.calendar.kakao || result.calendar.available === false || !attending) return;
                const status = await getKakaoCalendarEventStatus(event.id, controller.signal);
                if (!controller.signal.aborted) setEventStatus(status);
            } catch (error) {
                if (!controller.signal.aborted) setProblem(errorMessage(error));
            }
        })();
        return () => controller.abort();
    }, [app.isDemo, userId, app.canParticipate, config.enabled, config.calendar.kakao, attending,
        event.id, event.title, event.description, event.date, event.start, event.end, event.location, revision]);
    const available = !app.isDemo && app.canParticipate && config.enabled && config.calendar.kakao
        && access?.uid === userId && access?.calendar.available !== false && !!access;
    useEffect(() => {
        if (!available || params.get('event') !== event.id || params.get('kakao') !== '1') return;
        setOpen(true);
        const next = new URLSearchParams(params);
        next.delete('kakao');
        setParams(next, { replace: true });
    }, [available, params, event.id, setParams]);
    if (!available || !access) return null;

    const state = attending ? eventStatus : 'not_attending';
    const checkNeeded = state && ['changed', 'reconnect', 'failed', 'attention', 'invalid_time'].includes(state);
    const label = state === 'synced' ? '반영됨' : state === 'pending' ? '반영 중' : checkNeeded ? '확인 필요' : undefined;
    return <>
      <CalendarConnectionButton provider="kakao" state={state === 'synced' ? 'connected' : label ? 'changed' : undefined}
        stateLabel={label ? t(label) : undefined} onClick={() => { setOpen(true); setRevision(value => value + 1); }}/>
      {open && <KakaoCalendarDialog event={event} account={access.calendar} state={state} problem={problem}
        onClose={() => setOpen(false)} onRefresh={() => setRevision(value => value + 1)}
        onSaved={() => { setEventStatus('synced'); setProblem(''); }}/>}
    </>;
}

function KakaoCalendarDialog({ event, account, state, problem, onClose, onRefresh, onSaved }: {
    event: MoimEvent;
    account: AccountProviders['calendar'];
    state: KakaoCalendarState | null;
    problem: string;
    onClose: () => void;
    onRefresh: () => void;
    onSaved: () => void;
}) {
    const { t } = useI18n();
    const toast = useToast();
    const [busy, setBusy] = useState<'manual' | 'automatic' | null>(null);
    const [error, setError] = useState('');
    const reconnect = state === 'reconnect' || !account.kakao;
    const statusOnly = state === 'pending' || state === 'attention';
    async function linkOrToggle() {
        if (busy) return;
        setBusy('automatic');
        setError('');
        try {
            if (reconnect) {
                await startSocialAuth('kakao', 'link', { calendar: true, automatic: true, eventId: event.id });
                return;
            }
            await setKakaoCalendarAutomatic(!account.automatic, event.id);
            toast(account.automatic ? '캘린더 자동 반영을 껐어요.' : '톡캘린더 자동 반영을 켰어요.');
            onRefresh();
        } catch (reason) {
            setError(errorMessage(reason));
        } finally {
            setBusy(null);
        }
    }
    async function add() {
        if (busy) return;
        setBusy('manual');
        setError('');
        try {
            await addToKakaoCalendar(event.id);
            onSaved();
            toast('내 톡캘린더에 반영했어요.');
        } catch (reason) {
            setError(errorMessage(reason));
            onRefresh();
        } finally {
            setBusy(null);
        }
    }
    return <Modal title={t('카카오 캘린더 연결')} busy={busy !== null} onClose={onClose} footer={<>
      {reconnect ? <Button icon={CalendarPlus} loading={busy === 'automatic'} onClick={() => void linkOrToggle()}>{t(state === 'reconnect' ? '다시 연결' : '자동 반영 연결')}</Button>
        : statusOnly ? <Button icon={RefreshCw} onClick={onRefresh}>{t('다시 확인')}</Button>
        : <Button icon={CalendarPlus} disabled={(state === null && !problem) || state === 'invalid_time' || state === 'not_attending' || busy !== null} loading={busy === 'manual'} onClick={() => void add()}>
            {t(!state || state === 'not_added' ? '내 톡캘린더에 추가' : '톡캘린더 확인·다시 반영')}
          </Button>}
    </>}>
      <div className="stack">
        <div><strong>{event.title}</strong><p>{formatDate(event.date)} · {event.start}–{event.end}</p></div>
        {state ? <p role="status" className={state === 'synced' ? 'text-success' : 'muted'}>{t(statusLabels[state])}</p>
          : account.kakao && !problem ? <p role="status" className="muted">{t('반영 상태 확인 중')}</p> : null}
        {account.kakao && !reconnect && <div className="row"><span className="muted">{t(account.automatic ? '자동 반영 연결됨' : '자동 반영 꺼짐')}</span>
          <Button variant="secondary" size="sm" disabled={busy !== null} onClick={() => void linkOrToggle()}>{t(account.automatic ? '자동 반영 끄기' : '자동 반영 켜기')}</Button>
        </div>}
        {!account.kakao && <p className="muted">{t('카카오 계정을 연결하면 참석 일정이 내 톡캘린더에 반영돼요.')}</p>}
        {(error || problem) && <p className="auth-error" role="alert">{error || problem}</p>}
      </div>
    </Modal>;
}
