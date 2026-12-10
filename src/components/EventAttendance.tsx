import { useEffect, useId, useState } from 'react';
import { ClipboardCheck, Save, Search } from 'lucide-react';
import type { AttendanceSession } from '../lib/attendance';
import { watchEventAttendance } from '../lib/attendance';
import { useI18n } from '../lib/preferences';
import { useApp } from '../lib/store';
import type { MoimEvent, Rsvp } from '../lib/types';
import { errorMessage } from '../lib/utils';
import { Avatar, Button, Modal, useToast } from './ui';
import { useDraftClose } from './useDraftClose';
import './attendance.css';

export function EventAttendance({ event, rsvps }: { event: MoimEvent; rsvps: Rsvp[] }) {
  const app = useApp();
  const { t } = useI18n();
  const [remote, setRemote] = useState<AttendanceSession | null>();
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<{ session: AttendanceSession | null } | null>(null);
  const current = app.isDemo ? app.attendance.find(item => item.entry.id === event.id) ?? null : remote;

  useEffect(() => {
    if (app.isDemo) return;
    return watchEventAttendance(event.id, setRemote, () => setFailed(true));
  }, [app.isDemo, event.id]);

  return <>
    <section className="event-attendance" aria-label={t('출석 기록')}>
      <div>
        <strong>{t('출석 기록')}</strong>
        <small>{failed ? t('출석 기록을 불러오지 못했어요.') : current === undefined ? t('불러오는 중')
          : current ? t('{0}명 출석', { '0': Object.keys(current.attendees).length }) : t('미확인')}</small>
      </div>
      {current !== undefined && !failed && <Button size="sm" variant="secondary" icon={ClipboardCheck} onClick={() => setEditing({ session: current })}>
        {t(current ? '출석 수정' : '출석 체크')}
      </Button>}
    </section>
    {editing && <AttendanceEditor event={event} rsvps={rsvps} session={editing.session} onClose={() => setEditing(null)}/>}
  </>;
}

function AttendanceEditor({ event, rsvps, session, onClose }: {
  event: MoimEvent;
  rsvps: Rsvp[];
  session: AttendanceSession | null;
  onClose: () => void;
}) {
  const app = useApp();
  const { t } = useI18n();
  const toast = useToast();
  const [selected, setSelected] = useState(() => new Set(Object.keys(session?.attendees ?? {})));
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const formId = useId();
  const planned = new Set(rsvps.filter(item => item.status === 'going').map(item => item.memberId));
  const active = new Map(app.members.filter(member => member.status === 'active' && !member.removedAt).map(member => [member.id, member]));
  const names = new Map(Object.entries(session?.attendees ?? {}));
  for (const member of active.values()) names.set(member.id, member.name);
  const term = search.trim().toLocaleLowerCase();
  const roster = [...names].filter(([, name]) => name.toLocaleLowerCase().includes(term))
    .sort(([a, first], [b, second]) => Number(planned.has(b)) - Number(planned.has(a)) || first.localeCompare(second, 'ko'));
  const initial = Object.keys(session?.attendees ?? {});
  const dirty = selected.size !== initial.length || initial.some(id => !selected.has(id));
  const draft = useDraftClose(dirty, saving, onClose);

  return <>
    <Modal title={t('출석 체크')} onClose={draft.close} busy={saving} footer={<>
      <span className="attendance-count" role="status">{t('{0}명 출석', { '0': selected.size })}</span>
      <Button form={formId} type="submit" iconOnly icon={Save} loading={saving} disabled={!!session && !dirty}>{t('저장')}</Button>
    </>}>
      <form id={formId} className="attendance-editor" onSubmit={async eventSubmit => {
        eventSubmit.preventDefault();
        if (saving || (session && !dirty)) return;
        setSaving(true);
        try {
          await app.saveAttendance(event.id, [...selected], session?.revision ?? 0);
          toast('출석을 저장했어요.');
          onClose();
        } catch (error) {
          toast(errorMessage(error), 'error');
        } finally {
          setSaving(false);
        }
      }}>
        <label className="attendance-search"><Search size={17} aria-hidden="true"/><input type="search" value={search}
          onChange={change => setSearch(change.target.value)} aria-label={t('멤버 이름 검색')} placeholder={t('이름으로 검색')}/></label>
        <div className="attendance-roster">
          {roster.map(([id, name]) => <label className="attendance-person" key={id}>
            <Avatar name={name} member={active.get(id)} size={32}/>
            <span>{name}</span>
            {planned.has(id) && <small>{t('참여 예정')}</small>}
            <input type="checkbox" aria-label={name} checked={selected.has(id)} disabled={saving} onChange={change => {
              const checked = change.target.checked;
              setSelected(current => {
                const next = new Set(current);
                if (checked) next.add(id); else next.delete(id);
                return next;
              });
            }}/>
          </label>)}
          {roster.length === 0 && <p className="muted">{t('검색 결과가 없어요')}</p>}
        </div>
      </form>
    </Modal>
    {draft.confirmation}
  </>;
}
