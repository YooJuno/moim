import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CalendarDays, ChevronDown, ClipboardCheck, Search } from 'lucide-react';
import { EmptyState, PageHeader } from '../components/ui';
import type { AttendanceEntry, AttendanceEvidence, AttendanceSession } from '../lib/attendance';
import { attendanceEvidenceLabel, buildAttendanceDrafts, watchAttendance, watchMemberAttendance } from '../lib/attendance';
import { useI18n } from '../lib/preferences';
import { useApp } from '../lib/store';
import '../components/attendance.css';

interface Participant {
  id: string;
  name: string;
  evidence?: AttendanceEvidence;
}

interface HistoryDate {
  entry: AttendanceEntry;
  people: Participant[];
  confirmed: boolean;
}

const newest = (first: AttendanceEntry, second: AttendanceEntry) =>
  second.date.localeCompare(first.date) || second.start.localeCompare(first.start);

export function Attendance() {
  const app = useApp();
  const { t, formatDate } = useI18n();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const [sessions, setSessions] = useState<AttendanceSession[]>();
  const [own, setOwn] = useState<AttendanceEntry[]>();
  const [ownFailed, setOwnFailed] = useState(false);
  const [allFailed, setAllFailed] = useState(false);
  const userId = app.user?.id;
  const management = app.isAdmin && params.get('view') === 'all';

  useEffect(() => {
    if (app.isDemo || !userId) return;
    return watchMemberAttendance(userId, records => { setOwn(records); setOwnFailed(false); }, () => setOwnFailed(true));
  }, [app.isDemo, userId]);

  useEffect(() => {
    if (app.isDemo || !management) return;
    return watchAttendance(records => { setSessions(records); setAllFailed(false); }, () => setAllFailed(true));
  }, [app.isDemo, management]);

  const records = app.isDemo ? app.attendance : sessions;
  const mine = (app.isDemo ? app.attendance.filter(item => userId && Object.hasOwn(item.attendees, userId)).map(item => item.entry) : own)
    ?.slice().sort(newest);
  const history = useMemo(() => {
    if (!management || !records) return;
    const dates: HistoryDate[] = records.map(({ entry, attendees }) => ({
      entry, confirmed: true, people: Object.entries(attendees).map(([id, name]) => ({ id, name })),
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
      dates.push({ entry, people, confirmed: false });
    }
    return dates.sort((a, b) => newest(a.entry, b.entry));
  }, [management, records, app.events, app.members, app.mvpVotes, app.rsvps, app.now]);
  const term = search.trim().toLocaleLowerCase();
  const visible = history?.filter(item => !term || item.people.some(person => person.name.toLocaleLowerCase().includes(term)));

  function entryLabel(entry: AttendanceEntry) {
    return <div className="attendance-entry-label"><strong>{entry.title}</strong>
      <span>{formatDate(entry.date, { year: 'numeric', month: 'short', day: 'numeric', weekday: 'short' })} · {entry.start}–{entry.end}</span></div>;
  }
  const calendarLink = (entry: AttendanceEntry) => `/calendar?event=${encodeURIComponent(entry.id)}`;
  const currentEvent = (entry: AttendanceEntry) => app.events.some(event => event.id === entry.id);

  return <div className="page attendance-page">
    <PageHeader title={t('출석부')}/>
    {app.isAdmin && <div className="attendance-toolbar">
      <div className="tabs" aria-label={t('출석부')}>
        <button className={`tab ${!management ? 'active' : ''}`} aria-pressed={!management} onClick={() => setParams({})}>{t('내 출석')}</button>
        <button className={`tab ${management ? 'active' : ''}`} aria-pressed={management} onClick={() => setParams({ view: 'all' })}>{t('전체 출석')}</button>
      </div>
      {management && <label className="attendance-search"><Search size={17} aria-hidden="true"/><input type="search" value={search}
        onChange={change => setSearch(change.target.value)} aria-label={t('멤버 이름 검색')} placeholder={t('이름으로 검색')}/></label>}
    </div>}
    <section className="card attendance-history" aria-label={t(management ? '전체 출석' : '내 출석')}>
      {(management ? allFailed : ownFailed) ? <p className="attendance-feedback" role="alert">{t('출석 기록을 불러오지 못했어요.')}</p>
        : (management ? visible : mine) === undefined ? <p className="attendance-feedback" role="status">{t('불러오는 중')}</p>
        : management ? visible!.length ? visible!.map(({ entry, people, confirmed }) => <details className="attendance-history-item" key={entry.id}>
            <summary><CalendarDays size={19} aria-hidden="true"/>{entryLabel(entry)}
              <span className={confirmed ? undefined : 'attendance-review'}>{confirmed ? t('{0}명 출석', { '0': people.length })
                : people.length ? t('확인 필요 · {0}명', { '0': people.length }) : t('확인 필요')}</span>
              <ChevronDown size={17} aria-hidden="true"/></summary>
            <div className="attendance-history-detail">
              {people.length > 0 && <ul>{people.slice().sort((a, b) => a.name.localeCompare(b.name, 'ko')).map(({ id, name, evidence }) =>
                <li key={id}>{name}{evidence && <small>{t(attendanceEvidenceLabel[evidence])}</small>}</li>)}</ul>}
              {currentEvent(entry) && <Link to={calendarLink(entry)}>{t('일정 확인')}</Link>}
            </div>
          </details>) : <EmptyState icon={ClipboardCheck} title={t(term ? '검색 결과가 없어요' : '확인된 출석 기록이 없어요.')}/>
        : mine!.length ? mine!.map(entry => <div className="attendance-history-row" key={entry.id}>
          <CalendarDays size={19} aria-hidden="true"/>{entryLabel(entry)}
          {currentEvent(entry) && <Link to={calendarLink(entry)} aria-label={`${entry.title} ${t('일정 확인')}`}>{t('일정 확인')}</Link>}
        </div>) : <EmptyState icon={ClipboardCheck} title={t('확인된 출석 기록이 없어요.')}/>}
    </section>
  </div>;
}
