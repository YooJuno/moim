import { useI18n } from "../lib/preferences";
import { lazy, Suspense, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BellRing, Check, ChevronRight, Clock3, ListChecks, Play, Plus, Share2, Square, Trash2, Trophy, Users, X } from 'lucide-react';
import { useApp } from '../lib/store';
import type { MoimEvent, MvpCandidateChange } from '../lib/types';
import { mvpRoster, mvpWindow } from '../lib/mvp';
import { mvpVotePath } from '../lib/share-target';
import { errorMessage, formatTime } from '../lib/utils';
import { Avatar, Badge, Button, Field, IconButton, Modal, useToast } from './ui';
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
    const { attending, candidates } = mvpRoster(app, event.id);
    const candidateIds = new Set(candidates.map(candidate => candidate.id));
    const votes = app.mvpVotes.filter(vote => vote.eventId === event.id && attending.has(vote.memberId) && candidateIds.has(vote.candidateId));
    const counts = new Map<string, number>();
    for (const vote of votes) counts.set(vote.candidateId, (counts.get(vote.candidateId) ?? 0) + 1);
    const own = votes.find(vote => vote.memberId === app.user?.id);
    const [selected, setSelected] = useState<string | null>(own?.candidateId ?? null), [busy, setBusy] = useState(false);
    const [sharing, setSharing] = useState(false);
    const [managing, setManaging] = useState(false);
    const [confirmClose, setConfirmClose] = useState(false);
    const [changing, setChanging] = useState(false);
    useEffect(() => setSelected(own?.candidateId ?? null), [own?.candidateId, event.id]);
    const top = Math.max(0, ...counts.values());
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
    const save = async () => { if (!selected || !candidateIds.has(selected))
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
            {app.isAdmin && !window.isClosed && <IconButton label={t('MVP 후보 관리')} icon={ListChecks} onClick={() => setManaging(true)}/>}
            {canStart && <Button size="sm" variant="secondary" icon={Play} loading={changing} disabled={!candidates.length} onClick={() => void changeVoting('start')}>{t('투표 시작')}</Button>}
        </div>
    </div>
    {scheduled ? (!onOpenDetails && <p className="mvp-status"><Clock3 size={14} aria-hidden="true"/>{t("투표 시작 \u00B7")} {formatTime(window.opens)}</p>) : <>
    <p className="mvp-status">{t("후보 {0}명 · 응답 {1}명", {"0":candidates.length,"1":votes.length})}</p>
    {candidates.length ? <div className="mvp-candidates">{candidates.map(member => { const count = counts.get(member.id) ?? 0; return <button type="button" key={member.id} className={`mvp-candidate ${selected === member.id ? 'is-selected' : ''}`} disabled={!window.isOpen || !eligible || busy} aria-pressed={selected === member.id} aria-label={t("{0} MVP 선택", { "0": member.name })} onClick={() => setSelected(member.id)}><Avatar member={member.member} name={member.name} size={34}/><strong>{member.name}</strong>{window.isClosed && top > 0 && count === top && <Trophy size={16} className="mvp-winner"/>}<span>{count}{t("표")}</span>{selected === member.id && <Check size={16}/>}</button>; })}</div> : <div className="mvp-empty"><Users size={20}/>{t("등록된 후보가 없어요.")}</div>}
    {window.isOpen && (eligible ? <div className="mvp-submit"><span>{formatTime(window.closes)} {t("마감")}</span><Button size="sm" icon={Check} disabled={!selected || !candidateIds.has(selected) || selected === own?.candidateId} loading={busy} onClick={() => void save()}>{own ? t("투표 변경") : t("투표하기")}</Button></div> : <p className="mvp-hint">{t("참석자로 등록한 멤버만 투표할 수 있어요.")}</p>)}
    {app.isAdmin && window.isOpen && <div className="mvp-admin-actions">
        <Button size="sm" variant="secondary" icon={Square} disabled={changing} onClick={() => setConfirmClose(true)}>{t('투표 종료')}</Button>
    </div>}
    </>}
    {managing && !window.isClosed && <MvpCandidateManager eventId={event.id} candidates={candidates} onClose={() => setManaging(false)}/>}
    {sharing && <Suspense fallback={null}><InviteShare event={event} mvp onClose={() => setSharing(false)}/></Suspense>}
    {confirmClose && <Modal title={t('MVP 투표를 종료할까요?')} onClose={() => setConfirmClose(false)} busy={changing} footer={
        <><Button variant="secondary" disabled={changing} onClick={() => setConfirmClose(false)}>{t('취소')}</Button>
        <Button variant="danger" icon={Square} loading={changing} onClick={() => void changeVoting('close')}>{t('투표 종료')}</Button></>
    }/>}
    </section>;
}
function MvpCandidateManager({ eventId, candidates, onClose }: {
    eventId: string;
    candidates: ReturnType<typeof mvpRoster>['candidates'];
    onClose: () => void;
}) {
    const { t } = useI18n();
    const app = useApp();
    const toast = useToast();
    const [memberId, setMemberId] = useState('');
    const [guestName, setGuestName] = useState('');
    const [removing, setRemoving] = useState<(typeof candidates)[number] | null>(null);
    const [busy, setBusy] = useState(false);
    const candidateIds = new Set(candidates.map(candidate => candidate.id));
    const available = app.members.filter(member => member.status === 'active' && !candidateIds.has(member.id));

    async function change(value: MvpCandidateChange) {
        setBusy(true);
        try {
            await app.changeMvpCandidate(eventId, value);
            if ('guestName' in value) setGuestName('');
            if ('memberId' in value && value.included) setMemberId('');
            setRemoving(null);
        } catch (error) {
            toast(t(errorMessage(error)), 'error');
        } finally {
            setBusy(false);
        }
    }

    return <Modal title={t('MVP 후보 관리')} onClose={onClose} busy={busy}>
        <form className="mvp-roster-form" onSubmit={event => {
            event.preventDefault();
            if (!busy && available.some(member => member.id === memberId)) void change({ memberId, included: true });
        }}>
            <Field label={t('모임 멤버')}>
                <select value={memberId} disabled={busy} onChange={event => setMemberId(event.target.value)}>
                    <option value="">{t('멤버 선택')}</option>
                    {available.map(member => <option key={member.id} value={member.id}>{member.name}</option>)}
                </select>
            </Field>
            <Button type="submit" size="sm" icon={Plus} iconOnly disabled={busy || !available.some(member => member.id === memberId)}>{t('멤버 후보 추가')}</Button>
        </form>
        <form className="mvp-roster-form" onSubmit={event => {
            event.preventDefault();
            if (!busy && guestName.trim()) void change({ guestName });
        }}>
            <Field label={t('게스트 이름')}>
                <input value={guestName} disabled={busy} maxLength={40} onChange={event => setGuestName(event.target.value)} />
            </Field>
            <Button type="submit" size="sm" icon={Plus} iconOnly disabled={busy || !guestName.trim()}>{t('게스트 후보 추가')}</Button>
        </form>
        {candidates.length > 0 && <ul className="mvp-roster-list" aria-label={t('MVP 후보 명단')}>
            {candidates.map(candidate => <li key={candidate.id}>
                <Avatar member={candidate.member} name={candidate.name} size={28}/>
                <span>{candidate.name}</span>
                <IconButton icon={Trash2} label={t('{0} 후보 삭제', { '0': candidate.name })} disabled={busy} onClick={() => setRemoving(candidate)}/>
            </li>)}
        </ul>}
        {removing && <Modal title={t('{0}님을 후보에서 뺄까요?', { '0': removing.name })} onClose={() => setRemoving(null)} busy={busy} footer={<>
            <Button variant="secondary" disabled={busy} onClick={() => setRemoving(null)}>{t('취소')}</Button>
            <Button variant="danger" icon={Trash2} loading={busy} onClick={() => void change(removing.member
                ? { memberId: removing.id, included: false }
                : { removeGuestId: removing.id })}>{t('삭제')}</Button>
        </>}><p>{t('이 후보에게 받은 표는 집계에서 제외돼요.')}</p></Modal>}
    </Modal>;
}

export function MvpNotifications() {
    const { t } = useI18n();
    const app = useApp();
    const [dismissed, setDismissed] = useState<string[]>([]);
    const event = app.events.find(item => {
        if (!app.canParticipate || !app.user || !mvpWindow(item, app.now).isOpen) return false;
        const key = `moim-mvp-alert:${app.user.id}:${item.id}:${item.date}:${item.end}`;
        if (dismissed.includes(key) || wasDismissed(key)) return false;
        const { attending, candidates } = mvpRoster(app, item.id);
        const vote = app.mvpVotes.find(value => value.eventId === item.id && value.memberId === app.user!.id);
        return attending.has(app.user.id) && !candidates.some(candidate => candidate.id === vote?.candidateId);
    });
    if (!event)
        return null;
    const key = `moim-mvp-alert:${app.user!.id}:${event.id}:${event.date}:${event.end}`;
    const dismiss = () => { try {
        localStorage.setItem(key, 'dismissed');
    }
    catch { /* dismiss stays effective for this session */ } setDismissed(values => [...values, key]); };
    return <div className="mvp-alert" role="status"><span className="mvp-alert-icon"><BellRing size={21}/></span><div><strong>{t("MVP 투표 시작")}</strong><span>{event.title}</span></div><Link className="button button-primary button-sm" to={mvpVotePath(event.id)} onClick={dismiss}>{t("투표하기")}</Link><IconButton label={t("MVP 알림 닫기")} icon={X} onClick={dismiss}/></div>;
}
