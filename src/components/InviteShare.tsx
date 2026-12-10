import { useI18n } from "../lib/preferences";
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { CalendarDays, Check, ClipboardList, Clock3, Copy, Link2, MapPin, MessageCircle, Share2, Trophy, UsersRound, X } from 'lucide-react';
import { useApp } from '../lib/store';
import type { MoimEvent, Poll } from '../lib/types';
import { errorMessage, formatDate } from '../lib/utils';
import { kakaoShareConfigured, prepareKakaoShare, shareWithKakao } from '../lib/kakao-share';
import { Button, Modal, useToast } from './ui';
import './invite-share.css';
import { isNativeApp, shareOrigin } from '../native/platform';
import { mvpVotePath } from '../lib/share-target';
import { boardSurveyPath } from '../lib/year-end-survey';
const ShareQr = lazy(() => import('./ShareQr').then(module => ({default:module.ShareQr})));
type InviteShareProps = {onClose: () => void} & (
    {event: MoimEvent; mvp?: boolean; poll?: never; survey?: never} |
    {poll: Poll; event?: never; mvp?: never; survey?: never} |
    {survey: { id: string; title: string }; event?: never; poll?: never; mvp?: never} |
    {event?: never; poll?: never; mvp?: never; survey?: never}
);
export function InviteShare({ event, poll, mvp, survey, onClose }: InviteShareProps) {
    const { t } = useI18n();
    const { settings } = useApp();
    const toast = useToast();
    const [copied, setCopied] = useState(false);
    const [busy, setBusy] = useState<'native' | 'kakao' | null>(null);
    const [kakaoReady, setKakaoReady] = useState(false);
    const [kakaoFailed, setKakaoFailed] = useState(false);
    const input = useRef<HTMLInputElement>(null);
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const url = new URL(survey ? boardSurveyPath(survey.id) : poll ? `/polls?poll=${encodeURIComponent(poll.id)}` : event ? (mvp ? mvpVotePath(event.id) : `/calendar?event=${encodeURIComponent(event.id)}`) : '/', shareOrigin()).href;
    const surveyTitle = survey?.title;
    const title = mvp ? `${event?.title} · ${t('MVP 투표')}` : `${settings.name}${surveyTitle || poll || event ? ` · ${surveyTitle ?? poll?.title ?? event?.title}` : ''}`;
    const dates = poll ? [...new Set(poll.slots.map(slot => slot.date))].sort() : [];
    const dateRange = dates.length ? `${formatDate(dates[0])}${dates.length > 1 ? `–${formatDate(dates.at(-1)!)}` : ''}` : '';
    const text = survey || mvp ? '' : poll ? [t('가능한 시간을 선택해 주세요.'), dateRange].filter(Boolean).join('\n') : event ? `${formatDate(event.date)} ${event.start}–${event.end}${event.location ? `\n${event.location}` : ''}` : '모임 초대';
    useEffect(() => {
        let alive = true;
        if (kakaoShareConfigured)
            void prepareKakaoShare().then(() => { if (alive)
                setKakaoReady(true); }).catch(() => { if (alive)
                setKakaoFailed(true); });
        return () => { alive = false; if (timer.current)
            clearTimeout(timer.current); };
    }, []);
    const copy = async () => {
        let success = false;
        try {
            if(isNativeApp){const {Clipboard}=await import('@capacitor/clipboard');await Clipboard.write({string:url});success=true;}
            else if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(url);
                success = true;
            }
        }
        catch { /* Try selection-based copy when clipboard permissions are unavailable. */ }
        if (!success) {
            const previous = document.activeElement as HTMLElement | null;
            const textarea = document.createElement('textarea');
            textarea.value = url;
            textarea.setAttribute('readonly', '');
            textarea.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
            document.body.appendChild(textarea);
            textarea.select();
            try {
                success = document.execCommand('copy');
            }
            catch {
                success = false;
            }
            textarea.remove();
            previous?.focus();
        }
        if (!success) {
            input.current?.select();
            toast('링크를 선택했어요. 직접 복사해 주세요.', 'error');
            return;
        }
        setCopied(true);
        toast('링크를 복사했어요.');
        if (timer.current)
            clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(false), 2500);
    };
    const nativeShare = async () => {
        if (busy)
            return;
        const data = { title, text, url };
        if(isNativeApp){setBusy('native');try{const {Share}=await import('@capacitor/share');await Share.share(data);}catch(error){if(!(error instanceof Error)||!/(cancel|dismiss)/i.test(error.message))toast(errorMessage(error),'error');}finally{setBusy(null);}return;}
        if (!navigator.share || (navigator.canShare && !navigator.canShare(data))) {
            await copy();
            return;
        }
        setBusy('native');
        try {
            await navigator.share(data);
        }
        catch (error) {
            if (!(error instanceof Error && error.name === 'AbortError'))
                await copy();
        }
        finally {
            setBusy(null);
        }
    };
    const kakaoShare = async () => {
        if (busy || !kakaoShareConfigured || !kakaoReady)
            return;
        setBusy('kakao');
        try {
            await shareWithKakao({ title, text, url, event: !!event, poll: !!poll || !!mvp || !!survey });
        }
        catch (error) {
            toast(errorMessage(error), 'error');
        }
        finally {
            setBusy(null);
        }
    };
    return <Modal title={survey ? t("설문 공유") : mvp ? t("MVP 투표 공유") : poll ? t("투표 공유") : event ? t("일정 공유") : t("모임 초대")} onClose={onClose} footer={<Button icon={X} iconOnly variant="secondary" onClick={onClose}>{t("닫기")}</Button>}>
    <div className="invite-summary"><div className="invite-symbol">{survey ? <ClipboardList size={25}/> : mvp ? <Trophy size={25}/> : event || poll ? <CalendarDays size={25}/> : <UsersRound size={25}/>}</div><div><span>{event || poll || survey ? settings.name : t("우리 모임")}</span><strong>{surveyTitle ?? poll?.title ?? event?.title ?? settings.name}</strong>{poll && <><p><CalendarDays size={13}/>{dateRange}</p></>}{event && !mvp && <><p><Clock3 size={13}/>{formatDate(event.date)} · {event.start}–{event.end}</p>{event.location && <p><MapPin size={13}/>{event.location}</p>}</>}</div></div>
    <Suspense fallback={<div className="invite-qr invite-qr-loading" aria-hidden="true"/>}><ShareQr url={url} title={title}/></Suspense>
    <div className="invite-url"><Link2 size={17}/><input ref={input} aria-label={t("공유 링크")} value={url} readOnly onFocus={e => e.currentTarget.select()}/></div>
    <div className="invite-actions"><Button variant="secondary" icon={copied ? Check : Copy} onClick={() => void copy()} disabled={busy !== null}>{copied ? t("복사됨") : t("링크 복사")}</Button><Button icon={Share2} loading={busy === 'native'} disabled={busy === 'kakao'} onClick={() => void nativeShare()}>{t("공유하기")}</Button></div>
    {kakaoShareConfigured && <Button className="invite-kakao" variant="secondary" icon={MessageCircle} loading={!kakaoReady && !kakaoFailed || busy === 'kakao'} disabled={!kakaoReady || busy === 'native'} onClick={() => void kakaoShare()}>{t("카카오톡 공유")}</Button>}
    {kakaoFailed && <p className="invite-share-error">{t("카카오톡 공유를 불러오지 못했어요. 링크를 복사해 주세요.")}</p>}
  </Modal>;
}
