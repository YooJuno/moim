import { useI18n } from "../lib/preferences";
import { lazy, Suspense, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BellRing, Check, ChevronRight, Clock3, Play, Share2, Square, Trophy, Users, X } from 'lucide-react';
import { useApp } from '../lib/store';
import type { MoimEvent } from '../lib/types';
import { mvpWindow } from '../lib/mvp';
import { mvpVotePath } from '../lib/share-target';
import { errorMessage, formatTime } from '../lib/utils';
import { Avatar, Badge, Button, IconButton, Modal, useToast } from './ui';
const InviteShare = lazy(() => import('./InviteShare').then(module => ({default:module.InviteShare})));
import './mvp.css';
function wasDismissed(key: string) { try {
    return Boolean(localStorage.getItem(key));
}
catch {
    return false;
} }
export function MvpVoting({ event, onOpenDetails }: {
    event: MoimEvent;
    onOpenDetails?: () => void;
}) {
    const { t } = useI18n();
    const app = useApp(), toast = useToast();
    const window = mvpWindow(event, app.now);
    const scheduled = !window.isOpen && !window.isClosed;
    const canStart = app.isAdmin && window.canStart;
    const attending = new Set(app.rsvps.filter(item => item.eventId === event.id && item.status === 'going').map(item => item.memberId));
    const candidates = app.members.filter(member => member.status === 'active' && attending.has(member.id));
    const votes = app.mvpVotes.filter(vote => vote.eventId === event.id && attending.has(vote.memberId) && candidates.some(member => member.id === vote.candidateId));
    const own = votes.find(vote => vote.memberId === app.user?.id);
    const [selected, setSelected] = useState<string | null>(own?.candidateId ?? null), [busy, setBusy] = useState(false);
    const [sharing, setSharing] = useState(false);
    const [confirmClose, setConfirmClose] = useState(false);
    const [changing, setChanging] = useState(false);
    useEffect(() => setSelected(own?.candidateId ?? null), [own?.candidateId, event.id]);
    const top = Math.max(0, ...candidates.map(member => votes.filter(vote => vote.candidateId === member.id).length));
    const eligible = app.canParticipate && !!app.user && attending.has(app.user.id);
    async function changeVoting(action: 'start' | 'close') {
        if (changing) return;
        setChanging(true);
        try {
            await app.setMvpVoting(event.id, action);
            setConfirmClose(false);
            toast(action === 'start' ? 'MVP 투표를 시작했어요.' : 'MVP 투표를 종료했어요.');
        } catch (error) {
            setConfirmClose(false);
            toast(errorMessage(error), 'error');
        } finally {
            setChanging(false);
        }
    }
    const save = async () => { if (!selected)
        return; setBusy(true); try {
        await app.saveMvpVote(event.id, selected);
        toast('MVP 투표를 저장했어요.');
    }
    catch (error) {
        toast(errorMessage(error), 'error');
    }
    finally {
        setBusy(false);
    } };
    if (scheduled && onOpenDetails && !canStart) return null;
    if (window.isClosed && onOpenDetails) {
        return <section className="mvp-section mvp-compact" aria-label={t("MVP 투표")}>
            <button type="button" className="mvp-results-link" onClick={onOpenDetails}>
                <Trophy size={18} aria-hidden="true"/>{t("MVP 투표")}<span>{t("결과 보기")}<ChevronRight size={16} aria-hidden="true"/></span>
            </button>
        </section>;
    }
    return <section className={`mvp-section${scheduled ? ' mvp-compact' : ''}`} aria-label={t("MVP 투표")}>
    <div className="section-head">
        <h3><Trophy size={18} aria-hidden="true"/>{t("MVP 투표")}</h3>
        <div className="mvp-actions">
            {(!scheduled || !onOpenDetails) && <Badge tone={window.isOpen ? 'blue' : 'gray'}>{window.isOpen ? t("투표 중") : window.isClosed ? t("마감") : t("예정")}</Badge>}
            {app.canParticipate && <IconButton label={t('MVP 투표 공유')} icon={Share2} onClick={() => setSharing(true)}/>}
            {canStart && <Button size="sm" variant="secondary" icon={Play} loading={changing} disabled={!candidates.length} onClick={() => void changeVoting('start')}>{t('투표 시작')}</Button>}
        </div>
    </div>
    {scheduled ? (!onOpenDetails && <p className="mvp-status"><Clock3 size={14} aria-hidden="true"/>{t("투표 시작 \u00B7")} {formatTime(window.opens)}</p>) : <>
    <p className="mvp-status">{t("참석자 {0}명 · 응답 {1}명", {"0":candidates.length,"1":votes.length})}</p>
    {candidates.length ? <div className="mvp-candidates">{candidates.map(member => { const count = votes.filter(vote => vote.candidateId === member.id).length; return <button type="button" key={member.id} className={`mvp-candidate ${selected === member.id ? 'is-selected' : ''}`} disabled={!window.isOpen || !eligible || busy} aria-pressed={selected === member.id} aria-label={t("{0} MVP 선택", { "0": member.name })} onClick={() => setSelected(member.id)}><Avatar member={member} size={34}/><strong>{member.name}</strong>{window.isClosed && top > 0 && count === top && <Trophy size={16} className="mvp-winner"/>}<span>{count}{t("표")}</span>{selected === member.id && <Check size={16}/>}</button>; })}</div> : <div className="mvp-empty"><Users size={20}/>{t("참석자가 없어요.")}</div>}
    {window.isOpen && (eligible ? <div className="mvp-submit"><span>{formatTime(window.closes)} {t("마감")}</span><Button size="sm" icon={Check} disabled={!selected || selected === own?.candidateId} loading={busy} onClick={() => void save()}>{own ? t("투표 변경") : t("투표하기")}</Button></div> : <p className="mvp-hint">{t("참석자로 등록한 멤버만 투표할 수 있어요.")}</p>)}
    {app.isAdmin && window.isOpen && <div className="mvp-admin-actions">
        <Button size="sm" variant="secondary" icon={Square} disabled={changing} onClick={() => setConfirmClose(true)}>{t('투표 종료')}</Button>
    </div>}
    </>}
    {sharing && <Suspense fallback={null}><InviteShare event={event} mvp onClose={() => setSharing(false)}/></Suspense>}
    {confirmClose && <Modal title={t('MVP 투표를 종료할까요?')} onClose={() => setConfirmClose(false)} busy={changing} footer={
        <><Button variant="secondary" disabled={changing} onClick={() => setConfirmClose(false)}>{t('취소')}</Button>
        <Button variant="danger" icon={Square} loading={changing} onClick={() => void changeVoting('close')}>{t('투표 종료')}</Button></>
    }/>}
    </section>;
}
export function MvpNotifications() {
    const { t } = useI18n();
    const app = useApp();
    const [dismissed, setDismissed] = useState<string[]>([]);
    const event = app.events.find(item => { if (!app.canParticipate || !app.user || !mvpWindow(item, app.now).isOpen)
        return false; const key = `moim-mvp-alert:${app.user.id}:${item.id}:${item.date}:${item.end}`; return !dismissed.includes(key) && !wasDismissed(key) && app.rsvps.some(r => r.eventId === item.id && r.memberId === app.user!.id && r.status === 'going') && !app.mvpVotes.some(v => v.eventId === item.id && v.memberId === app.user!.id); });
    if (!event)
        return null;
    const key = `moim-mvp-alert:${app.user!.id}:${event.id}:${event.date}:${event.end}`;
    const dismiss = () => { try {
        localStorage.setItem(key, 'dismissed');
    }
    catch { /* dismiss stays effective for this session */ } setDismissed(values => [...values, key]); };
    return <div className="mvp-alert" role="status"><span className="mvp-alert-icon"><BellRing size={21}/></span><div><strong>{t("MVP 투표 시작")}</strong><span>{event.title}</span></div><Link className="button button-primary button-sm" to={mvpVotePath(event.id)} onClick={dismiss}>{t("투표하기")}</Link><IconButton label={t("MVP 알림 닫기")} icon={X} onClick={dismiss}/></div>;
}
