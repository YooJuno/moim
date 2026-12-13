import { useState } from 'react';
import type { FormEvent } from 'react';
import { LogOut, Mail, Save } from 'lucide-react';
import { useApp } from '../lib/store';
import { useI18n } from '../lib/preferences';
import { errorMessage } from '../lib/utils';
import { Button, Field, useToast } from './ui';
import './registration.css';

export function ContactEmailSetup() {
  const app = useApp();
  const { t } = useI18n();
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await app.saveContactEmail(email);
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      setBusy(false);
    }
  }

  return <main className="auth-screen registration-screen"><div className="auth-card">
    <Mail size={26} aria-hidden="true"/><h1>{t('이메일 등록')}</h1>
    <form className="stack auth-form" onSubmit={save}>
      <Field label={t('이메일')} required hint={t('일정 초대를 받을 주소를 입력해 주세요.')}>
        <input type="email" autoComplete="email" maxLength={320} required value={email}
          onChange={event => setEmail(event.target.value)} disabled={busy}/>
      </Field>
      <Button type="submit" icon={Save} loading={busy}>{t('저장하고 계속')}</Button>
    </form>
    <Button variant="ghost" icon={LogOut} disabled={busy} onClick={() => void app.logout().catch(error => toast(errorMessage(error), 'error'))}>{t('로그아웃')}</Button>
  </div></main>;
}
