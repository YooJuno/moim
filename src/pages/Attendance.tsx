import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarDays, ChevronDown, ClipboardCheck, Search } from 'lucide-react';
import { EmptyState, PageHeader } from '../components/ui';
import type { AttendanceEntry, AttendanceSession } from '../lib/attendance';
import { watchAttendance, watchMemberAttendance } from '../lib/attendance';
import { useI18n } from '../lib/preferences';
import { useApp } from '../lib/store';
import '../components/attendance.css';

const newest = (first: AttendanceEntry, second: AttendanceEntry) =>
  second.date.localeCompare(first.date) || second.start.localeCompare(first.start);

export function Attendance() {
  const app = useApp();
  const { t, formatDate } = useI18n();
  const [all, setAll] = useState(false);
  const [search, setSearch] = useState('');
  const [sessions, setSessions] = useState<AttendanceSession[]>();
  const [own, setOwn] = useState<AttendanceEntry[]>();
  const [ownFailed, setOwnFailed] = useState(false);
  const [allFailed, setAllFailed] = useState(false);
  const userId = app.user?.id;
  const management = app.isAdmin && all;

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
  const term = search.trim().toLocaleLowerCase();
  const visible = records?.filter(item => !term || Object.values(item.attendees).some(name => name.toLocaleLowerCase().includes(term)))
    .sort((a, b) => newest(a.entry, b.entry));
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
        <button className={`tab ${!all ? 'active' : ''}`} aria-pressed={!all} onClick={() => setAll(false)}>{t('내 출석')}</button>
        <button className={`tab ${all ? 'active' : ''}`} aria-pressed={all} onClick={() => setAll(true)}>{t('전체 출석')}</button>
      </div>
      {management && <label className="attendance-search"><Search size={17} aria-hidden="true"/><input type="search" value={search}
        onChange={change => setSearch(change.target.value)} aria-label={t('멤버 이름 검색')} placeholder={t('이름으로 검색')}/></label>}
    </div>}
    <section className="card attendance-history" aria-label={t(management ? '전체 출석' : '내 출석')}>
      {(management ? allFailed : ownFailed) ? <p className="attendance-feedback" role="alert">{t('출석 기록을 불러오지 못했어요.')}</p>
        : (management ? visible : mine) === undefined ? <p className="attendance-feedback" role="status">{t('불러오는 중')}</p>
        : management ? visible!.length ? visible!.map(({ entry, attendees }) => <details className="attendance-history-item" key={entry.id}>
            <summary><CalendarDays size={19} aria-hidden="true"/>{entryLabel(entry)}
              <span>{t('{0}명 출석', { '0': Object.keys(attendees).length })}</span><ChevronDown size={17} aria-hidden="true"/></summary>
            <div className="attendance-history-detail">
              <ul>{Object.entries(attendees).sort(([, a], [, b]) => a.localeCompare(b, 'ko')).map(([id, name]) => <li key={id}>{name}</li>)}</ul>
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
