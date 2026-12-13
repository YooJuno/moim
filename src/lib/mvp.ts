import type { AppData, Member, MoimEvent, MvpCandidateOverride } from './types';

function timestampMillis(value: MoimEvent['mvpStartedAt']) {
  return typeof value === 'number' ? value : value?.toMillis();
}

export function mvpWindow(event: MoimEvent, now = Date.now()) {
  const end = Date.parse(`${event.date}T${event.end}:00+09:00`);
  const manualStart = timestampMillis(event.mvpStartedAt);
  const manualClose = timestampMillis(event.mvpClosedAt);
  const opens = manualStart ?? end;
  const closes = Math.min(opens + 60 * 60 * 1000, manualClose ?? Infinity);
  const isClosed = manualClose !== undefined || now >= closes;
  return {
    opens, closes, isClosed,
    isOpen: !isClosed && now >= opens && now < closes,
    canStart: manualStart === undefined && !isClosed && now < end,
  };
}

export function mvpGuestCandidateId(name: string) {
  return `mvp-guest:${encodeURIComponent(name.normalize('NFKC').toLowerCase())}`;
}

export function mvpRoster(data: Pick<AppData, 'members' | 'rsvps' | 'mvpCandidates'>, eventId: string) {
  const attending = new Set(data.rsvps.filter(item => item.eventId === eventId && item.status === 'going').map(item => item.memberId));
  const entries = data.mvpCandidates.filter(item => item.eventId === eventId);
  const memberOverrides = new Map(entries.filter(item => item.kind === 'member').map(item => [item.candidateId, item.included]));
  const candidates: { id: string; name: string; member?: Member }[] = data.members
    .filter(member => member.status === 'active' && (memberOverrides.get(member.id) ?? attending.has(member.id)))
    .map(member => ({ id: member.id, name: member.name, member }));
  for (const item of entries) {
    if (item.kind === 'guest') candidates.push({ id: item.candidateId, name: item.name });
  }
  return { attending, candidates };
}

export function isMvpCandidate(override: MvpCandidateOverride | undefined, active: boolean, attending: boolean) {
  return override?.kind === 'guest' || (active && (override?.included ?? attending));
}
