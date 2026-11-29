import { LoaderCircle } from 'lucide-react';
import { useI18n } from '../lib/preferences';
import { isNativeApp } from '../native/platform';
import { NativeLicenseLink } from '../native/LicenseLink';
import { DonateButton } from './DonateButton';

export function SiteFooter() { const { t } = useI18n(); return <footer className="site-footer"><span>© 2026 Yoo Junho. All rights reserved.</span>{isNativeApp ? <NativeLicenseLink/> : <a href="/third-party-licenses.txt" target="_blank" rel="noopener noreferrer">{t("오픈소스 고지")}</a>}<DonateButton /></footer>; }
export function Brand() { return <span className="brand"><span className="brand-mark"><i /><i /><i /><i /></span><span>moim<span className="brand-period">.</span></span></span>; }
export function AppLoading() {
    const { t } = useI18n();
    return <div className="app-loading"><Brand /><LoaderCircle className="spin" size={27}/><p>{t("모임을 불러오는 중")}</p></div>;
}
