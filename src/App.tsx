import { AppErrorBoundary } from './components/AppErrorBoundary';
import { Notifications } from './components/Notifications';
import { useI18n } from "./lib/preferences";
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Link, NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { Vote, CalendarDays, Check, ClipboardCheck, ChevronRight, CircleHelp, House, LoaderCircle, LogOut, Menu, MapPin, UserRound, Settings as SettingsIcon, ShieldCheck, Users, Wallet, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useApp } from './lib/store';
import { LoginScreen } from './pages/Login';
import { BoardIcon } from './components/BoardIcon';
import { GuidedTour } from './components/GuidedTour';
import { ProfileMenu } from './components/ProfileMenu';
import { ContactEmailSetup } from './components/ContactEmailSetup';
import { RegistrationSetup } from './components/RegistrationSetup';
import { registrationComplete } from './lib/registration';
import { memberContactEmail } from './lib/member-email';
import { MvpNotifications } from './components/MvpVoting';
import { Avatar, Badge, Button, Field, IconButton, useToast } from './components/ui';
import { errorMessage } from './lib/utils';
import { isPollOpen } from './lib/poll-list';
import { boardSurveyId } from './lib/year-end-survey';
import { AppLoading, Brand, SiteFooter } from './components/SiteChrome';
const Home = lazy(() => import('./pages/Home').then(module => ({ default: module.Home })));
const Polls = lazy(() => import('./pages/Polls').then(module => ({ default: module.Polls })));
const Calendar = lazy(() => import('./pages/Calendar').then(module => ({ default: module.Calendar })));
const Board = lazy(() => import('./pages/Board').then(module => ({ default: module.Board })));
const YearEndSurvey = lazy(() => import('./pages/YearEndSurvey').then(module => ({ default: module.YearEndSurvey })));
const Places = lazy(() => import('./pages/Places').then(module => ({ default: module.Places })));
const Members = lazy(() => import('./pages/Members').then(module => ({ default: module.Members })));
const Profile = lazy(() => import('./pages/Profile').then(module => ({ default: module.Profile })));
const Settings = lazy(() => import('./pages/Settings').then(module => ({ default: module.Settings })));
const Attendance = lazy(() => import('./pages/Attendance').then(module => ({ default: module.Attendance })));
const Ledger = lazy(() => import('./pages/Ledger').then(module => ({ default: module.Ledger })));
const navItems: {
    to: string;
    label: string;
    icon: LucideIcon;
}[] = [{ to: '/', label: '모임 홈', icon: House }, { to: '/polls', label: '일정 투표', icon: Vote }, { to: '/calendar', label: '모임 캘린더', icon: CalendarDays }, { to: '/board', label: '게시판', icon: BoardIcon }, { to: '/members', label: '멤버', icon: Users }, { to: '/attendance', label: '출석부', icon: ClipboardCheck }, { to: '/places', label: '자주 가는 장소', icon: MapPin }, { to: '/ledger', label: '회계 장부', icon: Wallet }];
function RouteLoading() {
    const {t} = useI18n();
    return <div className="route-loading" role="status"><LoaderCircle size={24} className="spin" aria-hidden="true"/><span className="sr-only">{t('모임을 불러오는 중')}</span></div>;
}
export default function App() {
    const { t } = useI18n();
    const app = useApp();
    const location = useLocation();
    const surveyId = boardSurveyId(location.pathname, location.search);
    const [more, setMore] = useState(false);
    const userId = app.user?.id;
    const { pending, members } = useMemo(() => {
        let pending = 0, members = 0;
        for (const member of app.members) {
            if (member.status === 'active') members += 1;
            if (member.status === 'pending') pending += 1;
        }
        return { pending, members };
    }, [app.members]);
    const activePolls = useMemo(() => {
        const responded = new Set(app.votes.filter(vote => vote.memberId === userId).map(vote => vote.pollId));
        return app.polls.filter(poll => isPollOpen(poll, app.now) && !responded.has(poll.id)).length;
    }, [app.polls, app.votes, app.now, userId]);
    useEffect(() => { setMore(false); window.scrollTo(0, 0); }, [location.pathname]);
    if (app.loading) return <AppLoading/>;
    if (!app.user || app.user.status === 'rejected')
        return <AuthScreen />;
    const ownProfile = app.profiles.find(profile => profile.id === app.user?.id);
    if ((!ownProfile && app.user.status === 'pending') || (ownProfile && !registrationComplete(app.user.name, { ...ownProfile, birthday: ownProfile.birthday ?? app.user.birthday })))
        return <RegistrationSetup key={app.user.id}/>;
    if (!app.user.isRoster && !memberContactEmail(app.user)) return <ContactEmailSetup key={app.user.id}/>;
    const visibleNav = navItems.filter(item => item.to !== '/attendance' || app.canParticipate);
    const current = visibleNav.find(n => n.to === '/' ? location.pathname === '/' : location.pathname.startsWith(n.to));
    return <div className="app-shell"><GuidedTour /><a className="skip-link" href="#main-content">{t("본문으로 이동")}</a><aside className="sidebar"><Link to="/" aria-label={t("모임 홈")}><Brand /></Link><Link className="group-switch" data-tour="group" to={app.isAdmin ? "/settings" : "/"}><span className="group-symbol">{app.settings.photoURL ? <img src={app.settings.photoURL} alt={t("모임 사진")}/> : app.settings.name.charAt(0)}</span><div><strong>{app.settings.name}</strong><span>{members}{t("명")}</span></div>{app.isAdmin && <SettingsIcon size={15}/>}</Link><div className="nav-section-label">{t("우리 모임")}</div><nav className="desktop-nav">{visibleNav.map(({ to, label, icon: Icon }, i) => <NavLink key={to} to={to} end={to === '/'} data-tour={`nav-${to.slice(1) || 'home'}`} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''} ${i === 4 ? 'nav-link-divider' : ''}`}><Icon size={20}/><span>{t(label)}</span>{to === '/polls' && activePolls > 0 && <span className="nav-count">{activePolls}</span>}{to === '/members' && app.isAdmin && pending > 0 && <span className="pending-nav-dot"/>}</NavLink>)}</nav><div className="sidebar-bottom">{app.isDemo && <Link to={app.isAdmin ? "/settings" : "/profile"} className="demo-mode"><span /><div><strong>{t("데모 모드")}</strong><span>{t("브라우저에 저장")}</span></div></Link>}{app.isAdmin && <NavLink to="/settings" data-tour="settings" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}><SettingsIcon size={19}/><span>{t("모임 설정")}</span></NavLink>}<Link to="/profile" className="sidebar-profile"><Avatar member={app.user} size={36}/><div><strong>{app.user.name}</strong><span>{app.isAdmin ? t("관리자") : app.user.role === 'treasurer' ? t("회계 담당") : t("일반")}</span></div><ChevronRight size={17}/></Link></div></aside>
    <div className="main-shell"><header className="topbar"><div className="breadcrumb"><span>{app.settings.name}</span><ChevronRight size={14}/><strong>{(current?.label && t(current.label)) || (location.pathname === '/profile' ? t("내 정보") : t("모임 설정"))}</strong></div><Link to="/" className="mobile-brand"><Brand /></Link><div className="topbar-actions">{app.isDemo && <span className="top-demo-label">DEMO</span>}<Notifications /><ProfileMenu /></div></header>
    <main id="main-content">{app.user.status === 'pending' && app.settings.requireApproval !== false && <div className="pending-access" role="status"><Badge tone="orange">{t("승인 대기")}</Badge><span>{t("지금은 둘러보기만 가능해요. 글쓰기와 투표는 승인 후 사용할 수 있어요.")}</span><Link to="/profile">{t("내 정보")}</Link></div>}<MvpNotifications />{app.error && <div className="data-error" role="alert"><CircleHelp size={18}/>{t(app.error)}</div>}<AppErrorBoundary inline key={location.pathname}><Suspense fallback={<RouteLoading/>}>{app.routeDataReady ? <Routes><Route path="/" element={<Home />}/><Route path="/polls" element={<Polls />}/><Route path="/calendar" element={<Calendar />}/><Route path="/board" element={surveyId ? <YearEndSurvey key={surveyId} id={surveyId}/> : <Board />}/><Route path="/members" element={<Members />}/><Route path="/attendance" element={app.canParticipate ? <Attendance key={app.user.id}/> : <Navigate to="/" replace/>}/><Route path="/profile" element={<Profile />}/><Route path="/settings" element={app.isAdmin ? <Settings /> : <Navigate to="/" replace/>}/><Route path="/places" element={<Places />}/><Route path="/ledger" element={<Ledger />}/><Route path="*" element={<Navigate to="/" replace/>}/></Routes> : <RouteLoading/>}</Suspense></AppErrorBoundary></main><SiteFooter /></div>
    <nav className="mobile-nav" aria-label={t("주 탐색")}>{navItems.slice(0, 4).map(({ to, label, icon: Icon }) => <NavLink key={to} to={to} end={to === '/'} data-tour={`mobile-nav-${to.slice(1) || 'home'}`} className={({ isActive }) => isActive ? 'active' : ''}><Icon size={21}/><span>{label === "모임 캘린더" ? t("캘린더") : label === "일정 투표" ? t("투표") : label === "모임 홈" ? t("홈") : t(label)}</span></NavLink>)}<button data-tour="mobile-more" onClick={() => setMore(!more)} className={more || ['/members', '/attendance', '/places', '/ledger', '/settings', '/profile'].includes(location.pathname) ? 'active' : ''} aria-expanded={more} aria-label={t("더보기")}><Menu size={21}/><span>{t("더보기")}</span></button></nav>{more && <div className="mobile-more"><div className="section-head"><strong>{t("우리 모임")}</strong><IconButton label={t("메뉴 닫기")} icon={X} onClick={() => setMore(false)}/></div>{[...visibleNav.slice(4), { to: '/profile', label: t("내 정보"), icon: UserRound }, ...(app.isAdmin ? [{ to: '/settings', label: t("모임 설정"), icon: SettingsIcon }] : [])].map(({ to, label, icon: Icon }) => <Link to={to} key={to} onClick={() => setMore(false)}><Icon size={21}/>{t(label)}<ChevronRight size={17}/></Link>)}</div>}</div>;
}
function AuthScreen() {
    const { t } = useI18n();
    const app = useApp(), toast = useToast();
    const [busy, setBusy] = useState(false);
    const [loginError, setLoginError] = useState('');
    const [name, setName] = useState(app.user?.name || ''), [phone, setPhone] = useState(''), [area, setArea] = useState('');
    const pending = app.user?.status === 'pending';
    const ownProfile = app.profiles.find(profile => profile.id === app.user?.id);
    useEffect(() => { setName(app.user?.name || ''); }, [app.user?.id, app.user?.name]);
    useEffect(() => {
        if (ownProfile) {
            setPhone(ownProfile.phone);
            setArea(ownProfile.area);
        }
    }, [ownProfile?.id, ownProfile?.phone, ownProfile?.area]);
    const login = async (forceAccountPicker = false) => {
        if (busy) return;
        setLoginError('');
        setBusy(true);
        try {
            await app.login(forceAccountPicker);
        }
        catch (e) {
            setLoginError(errorMessage(e));
        }
        finally {
            setBusy(false);
        }
    };
    const save = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!app.user)
            return;
        setBusy(true);
        try {
            await app.saveProfile(app.user.id, { name, phone, area });
            toast('가입 정보를 저장했어요.');
        }
        catch (e) {
            toast(errorMessage(e), 'error');
        }
        finally {
            setBusy(false);
        }
    };
    if (!app.user)
        return <div className="login-auth-shell"><LoginScreen onLogin={() => void login()} onChangeAccount={() => void login(true)} loading={busy} isDemo={app.isDemo} error={loginError || app.error}/><SiteFooter /></div>;
    return <div className="auth-screen"><Link to="/"><Brand /></Link><div className="auth-card"><h1>{pending ? t("가입 승인 대기") : app.user ? t("가입 승인 거절") : t("로그인")}</h1>{app.user && <p>{pending ? t("가입 정보를 입력해 주세요.") : t("관리자에게 문의해 주세요.")}</p>}{!app.user ? <><Button className="google-button" variant="secondary" loading={busy} onClick={() => void login()}><svg width="19" height="19" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M21.6 12.2c0-.7-.1-1.4-.2-2.1H12v4h5.4a4.6 4.6 0 0 1-2 3v2.6h3.3c1.9-1.7 2.9-4.2 2.9-7.5Z"/><path fill="#34A853" d="M12 22c2.7 0 5-.9 6.7-2.4l-3.3-2.6c-.9.6-2 1-3.4 1-2.6 0-4.8-1.8-5.6-4.1H3v2.7A10.1 10.1 0 0 0 12 22Z"/><path fill="#FBBC05" d="M6.4 13.9a6 6 0 0 1 0-3.8V7.4H3a10 10 0 0 0 0 9.2l3.4-2.7Z"/><path fill="#EA4335" d="M12 6c1.5 0 2.8.5 3.8 1.5l2.9-2.8A9.6 9.6 0 0 0 12 2a10 10 0 0 0-9 5.4l3.4 2.7C7.2 7.8 9.4 6 12 6Z"/></svg>{app.isDemo ? t("데모 둘러보기") : t("Google로 시작하기")}</Button><div className="auth-note"><ShieldCheck size={15}/>{t("관리자 승인 후 이용 가능")}</div></> : <><Badge tone={pending ? 'orange' : 'red'}>{pending ? t("승인 대기") : t("승인 거절")}</Badge>{pending && <form className="stack auth-form" onSubmit={save}><Field label={t("이름")} required><input required value={name} onChange={e => setName(e.target.value)} maxLength={30}/></Field><Field label={t("전화번호")}><input type="tel" value={phone} onChange={e => setPhone(e.target.value)} maxLength={20} placeholder="010-0000-0000"/></Field><Field label={t("거주 지역")}><input value={area} onChange={e => setArea(e.target.value)} maxLength={50} placeholder={t("서울 중랑구")}/></Field><Button type="submit" icon={Check} loading={busy}>{t("가입 정보 저장")}</Button></form>}<Button variant="ghost" icon={LogOut} onClick={() => void app.logout()}>{t("로그아웃")}</Button></>}{app.error && <p className="auth-error" role="alert">{t(app.error)}</p>}</div><SiteFooter /></div>;
}
