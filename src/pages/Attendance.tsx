import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CalendarDays, ChevronDown, ClipboardCheck, Pencil, Search } from 'lucide-react';
import { AttendanceEditor } from '../components/EventAttendance';
import { Button, PageHeader } from '../components/ui';
import type { AttendanceEntry, AttendanceEvidence, AttendanceSession } from '../lib/attendance';
import { attendanceEvidenceLabel, buildAttendanceDrafts, watchAttendance, watchMemberAttendance } from '../lib/attendance';
import { useI18n } from '../lib/preferences';
import { useApp } from '../lib/store';
import type { MoimEvent } from '../lib/types';
import '../components/attendance.css';

interface HistoryDate {
  entry: AttendanceEntry;
  people: { id: string; name: string; evidence?: AttendanceEvidence }[];
  session: AttendanceSession | null;
}

const newest = (first: AttendanceEntry, second: AttendanceEntry) =>
  second.date.localeCompare(first.date) || second.start.localeCompare(first.start);
const calendarLink = (entry: AttendanceEntry) => `/calendar?event=${encodeURIComponent(entry.id)}`;

function EntryLabel({ entry }: { entry: AttendanceEntry }) {
  const { formatDate } = useI18n();
  return <div className="attendance-entry-label"><strong>{entry.title}</strong>
    <span>{formatDate(entry.date, { year: 'numeric', month: 'short', day: 'numeric', weekday: 'short' })} · {entry.start}–{entry.end}</span>
  </div>;
}

export function Attendance() {
  const app = useApp();
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [sessions, setSessions] = useState<AttendanceSession[]>();
  const [own, setOwn] = useState<AttendanceEntry[]>();
  const [ownFailed, setOwnFailed] = useState(false);
  const [allFailed, setAllFailed] = useState(false);
  const [editing, setEditing] = useState<{ event: MoimEvent; session: AttendanceSession | null } | null>(null);
  const userId = app.user?.id;
  const management = app.isAdmin && params.get('view') !== 'mine';

  useEffect(() => {
    if (app.isDemo || !userId || management) return;
    return watchMemberAttendance(userId, records => { setOwn(records); setOwnFailed(false); }, () => setOwnFailed(true));
  }, [app.isDemo, userId, management]);

  useEffect(() => {
    if (app.isDemo || !management) return;
    return watchAttendance(records => { setSessions(records); setAllFailed(false); }, () => setAllFailed(true));
  }, [app.isDemo, management]);

  const records = app.isDemo ? app.attendance : sessions;
  const events = useMemo(() => new Map(app.events.map(event => [event.id, event])), [app.events]);
  const mine = (app.isDemo ? app.attendance.filter(item => userId && Object.hasOwn(item.attendees, userId)).map(item => item.entry) : own)
    ?.slice().sort(newest);
  const history = useMemo(() => {
    if (!management || !records) return;
    const dates: HistoryDate[] = records.map(session => ({
      entry: session.entry, session, people: Object.entries(session.attendees).map(([id, name]) => ({ id, name })),
    }));
    const confirmed = new Set(records.map(record => record.entry.id));
    const available = new Map(app.members.filter(member => member.status === 'active' && !member.removedAt)
      .map(member => [member.id, member.name]));
    const drafts = buildAttendanceDrafts(app.events, app.rsvps, app.mvpVotes, app.now);
    for (const { entry, evidence } of drafts.values()) {
      if (confirmed.has(entry.id)) continue;
      const people = [...evidence].flatMap(([id, source]) => {
        const name = available.get(id);
        return name ? [{ id, name, evidence: source }] : [];
      });
      dates.push({ entry, people, session: null });
    }
    return dates.sort((a, b) => newest(a.entry, b.entry));
  }, [management, records, app.events, app.members, app.mvpVotes, app.rsvps, app.now]);
  const term = search.trim().toLocaleLowerCase();
  const matches = (text: string) => text.toLocaleLowerCase().includes(term);
  const visible = history?.filter(item => !term || matches(item.entry.title) || item.people.some(person => matches(person.name)));
  const groups = [
    { title: t('확인 필요'), rows: visible?.filter(item => !item.session) },
    { title: t('출석 기록'), rows: visible?.filter(item => item.session) },
  ];
  const failed = management ? allFailed : ownFailed;
  const ready = (management ? visible : mine) !== undefined;

  function historyItem({ entry, people, session }: HistoryDate) {
    const event = events.get(entry.id);
    const names = people.filter(person => !term || matches(entry.title) || matches(person.name))
      .sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    return <div className="attendance-record" key={entry.id}>
      <details className="attendance-history-item" open={term ? true : undefined}>
        <summary>
          <EntryLabel entry={entry}/>
          <span className={session ? undefined : 'attendance-review'}>
            {session ? t('{0}명 출석', { '0': people.length }) : t('후보 {0}명', { '0': people.length })}
          </span>
          <ChevronDown size={16} aria-hidden="true"/>
        </summary>
        <div className="attendance-history-detail">
          {names.length > 0 && <ul>{names.map(({ id, name, evidence }) =>
            <li key={id}>{name}{evidence && <small>{t(attendanceEvidenceLabel[evidence])}</small>}</li>)}</ul>}
          {event && <Link to={calendarLink(entry)}>{t('일정 확인')}</Link>}
        </div>
      </details>
      {event && <Button className="attendance-record-action" size="sm" variant={session ? 'secondary' : 'primary'}
        icon={session ? Pencil : ClipboardCheck} iconOnly onClick={() => setEditing({ event, session })}>
        {t(session ? '출석 수정' : '출석 체크')}
      </Button>}
    </div>;
  }

  return <div className="page attendance-page">
    <PageHeader title={t('출석부')}/>
    {app.isAdmin && <div className="attendance-toolbar">
      <div className="tabs" role="group" aria-label={t('출석부')}>
        <button type="button" className={`tab ${management ? 'active' : ''}`} aria-pressed={management} onClick={() => setParams({})}>{t('전체 출석')}</button>
        <button type="button" className={`tab ${!management ? 'active' : ''}`} aria-pressed={!management} onClick={() => setParams({ view: 'mine' })}>{t('내 출석')}</button>
      </div>
      {management && <label className="attendance-search"><Search size={17} aria-hidden="true"/><input type="search" value={search}
        onChange={change => setSearch(change.target.value)} aria-label={t('이름이나 일정 검색')} placeholder={t('이름이나 일정 검색')}/></label>}
    </div>}
    <section className="attendance-history" aria-label={t(management ? '전체 출석' : '내 출석')}>
      {failed ? <p className="card attendance-feedback" role="alert">{t('출석 기록을 불러오지 못했어요.')}</p>
        : !ready ? <p className="card attendance-feedback" role="status">{t('불러오는 중')}</p>
        : management ? visible?.length ? groups.map(({ title, rows }) => rows?.length ? <div className="attendance-history-group" key={title}>
            <h2>{title}</h2><div className="card attendance-list">{rows.map(historyItem)}</div>
          </div> : null) : <p className="card attendance-feedback">{t(term ? '검색 결과가 없어요' : '확인된 출석 기록이 없어요.')}</p>
        : mine?.length ? <div className="card attendance-list">{mine.map(entry => <div className="attendance-history-row" key={entry.id}>
          <CalendarDays size={19} aria-hidden="true"/><EntryLabel entry={entry}/>
          {events.has(entry.id) && <Link to={calendarLink(entry)} aria-label={`${entry.title} ${t('일정 확인')}`}>{t('일정 확인')}</Link>}
        </div>)}</div> : <p className="card attendance-feedback">{t('확인된 출석 기록이 없어요.')}</p>}
    </section>
    {management && editing && <AttendanceEditor event={editing.event} session={editing.session} onClose={() => setEditing(null)}/>}
  </div>;
}
