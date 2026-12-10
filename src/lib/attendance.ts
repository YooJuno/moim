import { collection, doc, onSnapshot } from 'firebase/firestore';
import { db } from './firebase';
import { runAppTransaction } from './transaction';
import type { Member, MoimEvent, MvpVote, Rsvp } from './types';

export type AttendanceEntry = Pick<MoimEvent, 'id' | 'title' | 'date' | 'start' | 'end'>;
export interface AttendanceSession {
  entry: AttendanceEntry;
  attendees: Record<string, string>;
  revision: number;
}

export type AttendanceEvidence = 'rsvp' | 'mvp';
export interface AttendanceDraft {
  entry: AttendanceEntry;
  evidence: Map<string, AttendanceEvidence>;
}

export const attendanceEvidenceLabel: Record<AttendanceEvidence, string> = {
  rsvp: '참여 예정',
  mvp: 'MVP 투표 참여',
};

const sessionCollection = 'attendanceSessions';
const memberCollection = 'memberAttendance';

function database() {
  if (!db) throw new Error('출석부에 연결할 수 없어요.');
  return db;
}

export function hasAttendanceEnded(event: MoimEvent, now = Date.now()) {
  return Date.parse(`${event.date}T${event.end}:00+09:00`) <= now;
}

function entryFromEvent({ id, title, date, start, end }: MoimEvent): AttendanceEntry {
  return { id, title, date, start, end };
}

export function buildAttendanceDrafts(
  events: MoimEvent[], rsvps: Rsvp[], votes: MvpVote[], now: number,
): Map<string, AttendanceDraft> {
  const drafts = new Map<string, AttendanceDraft>();
  for (const event of events) {
    if (hasAttendanceEnded(event, now)) drafts.set(event.id, { entry: entryFromEvent(event), evidence: new Map() });
  }
  for (const rsvp of rsvps) {
    if (rsvp.status === 'going') drafts.get(rsvp.eventId)?.evidence.set(rsvp.memberId, 'rsvp');
  }
  for (const vote of votes) {
    drafts.get(vote.eventId)?.evidence.set(vote.memberId, 'mvp');
  }
  return drafts;
}

export function makeAttendanceSession(
  event: MoimEvent, previous: AttendanceSession | null, selected: string[],
  members: Member[], expectedRevision: number,
): AttendanceSession {
  if (!hasAttendanceEnded(event)) throw new Error('일정이 끝난 뒤 출석을 체크할 수 있어요.');
  if ((previous?.revision ?? 0) !== expectedRevision) throw new Error('다른 관리자가 출석을 수정했어요. 창을 다시 열어 주세요.');
  const ids = [...new Set(selected)];
  if (ids.length > 200) throw new Error('한 일정에는 최대 200명까지 기록할 수 있어요.');
  const activeNames = new Map(members.filter(member => member.status === 'active' && !member.removedAt)
    .map(member => [member.id, member.name]));
  const attendees = Object.fromEntries(ids.map(id => {
    const name = activeNames.get(id) ?? previous?.attendees[id];
    if (!name) throw new Error('참석 멤버 목록을 다시 확인해 주세요.');
    return [id, name];
  }));
  return { entry: entryFromEvent(event), attendees, revision: expectedRevision + 1 };
}

export function watchEventAttendance(eventId: string, receive: (value: AttendanceSession | null) => void, fail: () => void) {
  return onSnapshot(doc(database(), sessionCollection, eventId), snapshot => {
    receive(snapshot.exists() ? snapshot.data() as AttendanceSession : null);
  }, fail);
}

export function watchAttendance(receive: (value: AttendanceSession[]) => void, fail: () => void) {
  return onSnapshot(collection(database(), sessionCollection), snapshot => {
    receive(snapshot.docs.map(item => item.data() as AttendanceSession));
  }, fail);
}

export function watchMemberAttendance(uid: string, receive: (value: AttendanceEntry[]) => void, fail: () => void) {
  return onSnapshot(collection(database(), memberCollection, uid, 'entries'), snapshot => {
    receive(snapshot.docs.map(item => item.data() as AttendanceEntry));
  }, fail);
}

export async function saveCloudAttendance(eventId: string, selected: string[], expectedRevision: number) {
  const store = database();
  await runAppTransaction(store, async transaction => {
    const sessionRef = doc(store, sessionCollection, eventId);
    const [eventSnapshot, sessionSnapshot] = await Promise.all([
      transaction.get(doc(store, 'events', eventId)), transaction.get(sessionRef),
    ]);
    if (!eventSnapshot.exists()) throw new Error('일정을 찾을 수 없어요.');
    const previous = sessionSnapshot.exists() ? sessionSnapshot.data() as AttendanceSession : null;
    const members = await Promise.all([...new Set(selected)].map(id => transaction.get(doc(store, 'members', id))));
    const next = makeAttendanceSession(eventSnapshot.data() as MoimEvent, previous, selected,
      members.flatMap(item => item.exists() ? [{ ...item.data(), id: item.id } as Member] : []), expectedRevision);
    transaction.set(sessionRef, next);
    for (const uid of Object.keys(next.attendees)) {
      transaction.set(doc(store, memberCollection, uid, 'entries', eventId), next.entry);
    }
    for (const uid of Object.keys(previous?.attendees ?? {})) {
      if (!Object.hasOwn(next.attendees, uid)) transaction.delete(doc(store, memberCollection, uid, 'entries', eventId));
    }
  });
}
