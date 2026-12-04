import { useI18n } from "../lib/preferences";
import { useCallback, useEffect, useState } from 'react';
import { Link2 } from 'lucide-react';
import { useApp } from '../lib/store';
import { auth, db } from '../lib/firebase';
import { ensureMemberProfile } from '../lib/google-auth';
import { KakaoMark } from './KakaoMark';
import { getAccountProviders, setKakaoCalendarAutomatic, linkGoogleAccount, startSocialAuth, useAuthProviderConfig } from '../lib/social-auth';
import type { AccountProviders, SocialProvider } from '../lib/social-auth';
import { errorMessage } from '../lib/utils';
import { Badge, Button, useToast } from './ui';
import './social-auth.css';
export function AccountConnections() {
    const { t } = useI18n();
    const app = useApp();
    const toast = useToast();
    const config = useAuthProviderConfig();
    const [providers, setProviders] = useState<AccountProviders | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState<'google' | SocialProvider | 'calendar' | null>(null);
    const [revision, setRevision] = useState(0);
    const [google, setGoogle] = useState(() => !!auth?.currentUser?.providerData.some(provider => provider.providerId === 'google.com'));
    const refresh = useCallback(() => { setRevision(value => value + 1); }, []);
    useEffect(() => { setGoogle(!!auth?.currentUser?.providerData.some(provider => provider.providerId === 'google.com')); if (app.isDemo || !config.enabled || !auth?.currentUser || auth.currentUser.uid !== app.user?.id)
        return; let active = true; setLoading(true); setError(''); void getAccountProviders().then(result => { if (active)
        setProviders(result); }).catch(problem => { if (active) {
        setProviders(null);
        setError(errorMessage(problem));
    } }).finally(() => { if (active)
        setLoading(false); }); return () => { active = false; }; }, [app.isDemo, app.user?.id, config.enabled, revision]);
    const calendarAvailable = !app.isDemo && app.canParticipate && config.calendar.kakao && providers?.calendar.available === true;
    async function connect(provider: 'google' | SocialProvider) { if (busy || !app.user)
        return; setBusy(provider); try {
        if (provider === 'google') {
            await linkGoogleAccount(app.user.id);
            setGoogle(true);
            const actor = auth?.currentUser;
            if (!app.user.email && db && auth && actor?.uid === app.user.id) {
                await actor.getIdToken(true);
                await ensureMemberProfile(auth, db, actor);
            }
            toast('Google 계정을 연결했어요.');
            refresh();
        }
        else
            await startSocialAuth(provider, 'link', provider === 'kakao' && calendarAvailable ? {calendar:true,automatic:true} : {});
    }
    catch (problem) {
        toast(errorMessage(problem), 'error');
        setBusy(null);
    }
    finally {
        if (provider === 'google')
            setBusy(null);
    } }
    async function toggleCalendar(enabled:boolean) {
        if(busy || !providers)return;
        setBusy('calendar');
        try {
            if(enabled && !providers.calendar.kakao) {
                await startSocialAuth('kakao','link',{calendar:true,automatic:true});
                return;
            }
            await setKakaoCalendarAutomatic(enabled);
            toast(enabled ? '참여 일정이 자동으로 반영돼요.' : '캘린더 자동 반영을 껐어요.');
            refresh();
        } catch(problem) { toast(errorMessage(problem),'error'); }
        finally {setBusy(null);}
    }
    const googleEmail = auth?.currentUser?.providerData.find(provider => provider.providerId === 'google.com')?.email;
    return <div className="account-connections"><div className="account-connection"><span className="account-provider-icon google">G</span><div><strong>Google</strong>{googleEmail && <small>{googleEmail}</small>}</div>{app.isDemo ? <Badge tone="gray">{t("데모")}</Badge> : google ? <Badge tone="green">{t("연결됨")}</Badge> : <Button size="sm" variant="secondary" icon={Link2} loading={busy === 'google'} disabled={!!busy} onClick={() => void connect('google')}>{t("연결")}</Button>}</div>
    {!app.isDemo && config.enabled && (['kakao', 'naver'] as const).filter(provider => config.providers[provider]).map(provider => <div className="account-provider" key={provider}>
      <div className="account-connection"><span className={`account-provider-icon ${provider}`}>{provider === 'kakao' ? <KakaoMark /> : 'N'}</span><div><strong>{provider === 'kakao' ? t("카카오") : t("네이버")}</strong>{provider==='kakao' && calendarAvailable && <small>{t(providers?.kakao ? "로그인 · 캘린더" : "로그인 · 캘린더 자동 반영")}</small>}</div>{loading ? <Badge tone="gray">{t("확인 중")}</Badge> : providers?.[provider] ? <Badge tone="green">{t("연결됨")}</Badge> : error ? <Badge tone="gray">{t("확인 필요")}</Badge> : <Button size="sm" variant="secondary" icon={Link2} loading={busy === provider} disabled={!!busy || !providers} onClick={() => void connect(provider)}>{t("연결")}</Button>}</div>
      {provider==='kakao' && calendarAvailable && providers?.kakao && <label className="account-calendar-option"><span>{t("참여 일정 자동 반영")}</span><input type="checkbox" role="switch" checked={providers.calendar.kakao && providers.calendar.automatic===true} disabled={!!busy || loading} onChange={event=>void toggleCalendar(event.target.checked)}/></label>}
    </div>)}
    {!app.isDemo && config.enabled && <p className="account-connection-note">{t("기존 계정은 로그인 후 연결해 주세요.")}</p>}{error && <div className="account-connection-error"><p role="alert">{error}</p><Button variant="ghost" size="sm" onClick={refresh} disabled={loading}>{t("다시 확인")}</Button></div>}
  </div>;
}
