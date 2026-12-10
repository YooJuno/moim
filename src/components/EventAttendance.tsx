import { useEffect, useId, useState } from 'react';
import { ClipboardCheck, Save, Search } from 'lucide-react';
import type { AttendanceSession } from '../lib/attendance';
import { attendanceEvidenceLabel, buildAttendanceDrafts, watchEventAttendance } from '../lib/attendance';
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
  const evidence = buildAttendanceDrafts([event], rsvps, app.mvpVotes, app.now).get(event.id)?.evidence;
  const active = new Map(app.members.filter(member => member.status === 'active' && !member.removedAt).map(member => [member.id, member]));
  const initial = session ? Object.keys(session.attendees) : [...(evidence?.keys() ?? [])].filter(id => active.has(id));
  const [overrides, setOverrides] = useState<Map<string, boolean>>(() => new Map());
  const selected = new Set(initial);
  for (const [id, checked] of overrides) {
    if (checked) selected.add(id); else selected.delete(id);
  }
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const formId = useId();
  const priority = (id: string) => evidence?.get(id) === 'mvp' ? 2 : evidence?.has(id) ? 1 : 0;
  const names = new Map(Object.entries(session?.attendees ?? {}));
  for (const member of active.values()) names.set(member.id, member.name);
  const term = search.trim().toLocaleLowerCase();
  const roster = [...names].filter(([, name]) => name.toLocaleLowerCase().includes(term))
    .sort(([a, first], [b, second]) => priority(b) - priority(a) || first.localeCompare(second, 'ko'));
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
        {!session && initial.length > 0 && <p className="attendance-draft-hint">{t('실제로 온 멤버를 확인하고 저장해 주세요.')}</p>}
        <label className="attendance-search"><Search size={17} aria-hidden="true"/><input type="search" value={search}
          onChange={change => setSearch(change.target.value)} aria-label={t('멤버 이름 검색')} placeholder={t('이름으로 검색')}/></label>
        <div className="attendance-roster">
          {roster.map(([id, name]) => {
            const source = evidence?.get(id);
            return <label className="attendance-person" key={id}>
              <Avatar name={name} member={active.get(id)} size={32}/>
              <span>{name}</span>
              {source && <small>{t(attendanceEvidenceLabel[source])}</small>}
              <input type="checkbox" aria-label={name} checked={selected.has(id)} disabled={saving} onChange={change => {
                const checked = change.target.checked;
                setOverrides(current => new Map(current).set(id, checked));
              }}/>
            </label>;
          })}
          {roster.length === 0 && <p className="muted">{t('검색 결과가 없어요')}</p>}
        </div>
      </form>
    </Modal>
    {draft.confirmation}
  </>;
}
