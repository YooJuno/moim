import type { Poll, PollSlot, Vote } from './types';
import { timeToMinutes } from './poll-times';
import { getLanguage } from './i18n';

export interface PollAvailabilityWindow {
  date: string;
  start: string;
  end: string;
  durationMinutes: number;
  memberIds: string[];
  startSlotId: string;
  endSlotId: string;
}
function compareResults(a: PollAvailabilityWindow, b: PollAvailabilityWindow): number {
  return b.memberIds.length - a.memberIds.length || b.durationMinutes - a.durationMinutes
    || a.date.localeCompare(b.date) || a.start.localeCompare(b.start) || a.end.localeCompare(b.end)
    || a.memberIds.join('\0').localeCompare(b.memberIds.join('\0'));
}

export function sortPollResults(windows: PollAvailabilityWindow[]): PollAvailabilityWindow[] {
  return windows.slice().sort(compareResults);
}

function indexAvailability(poll: Pick<Poll, 'id' | 'slots'>, votes: Vote[]) {
  const latest = new Map<string, Vote>();
  for (const vote of votes) {
    if (vote.pollId !== poll.id) continue;
    const previous = latest.get(vote.memberId);
    if (!previous || vote.updatedAt >= previous.updatedAt) latest.set(vote.memberId, vote);
  }
  const available = new Map<string, Set<string>>();
  for (const vote of latest.values()) for (const slotId of new Set(vote.slotIds)) {
    const members = available.get(slotId) ?? new Set<string>(); members.add(vote.memberId); available.set(slotId, members);
  }
  const byDate = new Map<string, PollSlot[]>();
  for (const slot of poll.slots) {
    if (!(timeToMinutes(slot.end) > timeToMinutes(slot.start))) continue;
    const slots = byDate.get(slot.date) ?? []; slots.push(slot); byDate.set(slot.date, slots);
  }
  for (const slots of byDate.values()) {
    slots.sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end) || a.id.localeCompare(b.id));
  }
  return {available, byDate};
}

/** A highest-ranked range retains the same peak-sized cohort across every adjacent slot. */
export function getBestPollAvailability(poll: Pick<Poll, 'id' | 'slots'>, votes: Vote[]): PollAvailabilityWindow | undefined {
  const {available, byDate} = indexAvailability(poll, votes);
  let peak = 0;
  for (const slots of byDate.values()) {
    for (const slot of slots) peak = Math.max(peak, available.get(slot.id)?.size ?? 0);
  }
  if (!peak) return;
  let best: PollAvailabilityWindow | undefined;
  for (const [date, slots] of byDate) {
    let current: PollAvailabilityWindow | undefined;
    for (const slot of slots) {
      const members = available.get(slot.id);
      if (members?.size !== peak) { current = undefined; continue; }
      if (current?.end === slot.start && current.memberIds.every(id => members.has(id))) {
        current = {...current,end:slot.end,endSlotId:slot.id,durationMinutes:timeToMinutes(slot.end)-timeToMinutes(current.start)};
      } else {
        // Reuse the sorted names for identical adjacent cohorts even across gaps.
        const memberIds = current?.memberIds.every(id => members.has(id)) ? current.memberIds : [...members].sort();
        current = {date,start:slot.start,end:slot.end,startSlotId:slot.id,endSlotId:slot.id,durationMinutes:timeToMinutes(slot.end)-timeToMinutes(slot.start),memberIds};
      }
      if (!best || compareResults(current,best)<0) best = current;
    }
  }
  return best;
}

/** Each result keeps the same participants available throughout its entire time range. */
export function getPollAvailabilityWindows(poll: Pick<Poll, 'id' | 'slots'>, votes: Vote[], minParticipants = 1): PollAvailabilityWindow[] {
  const minimum = Number.isFinite(minParticipants) ? Math.max(1, Math.ceil(minParticipants)) : 1;
  const {available, byDate} = indexAvailability(poll, votes);
  const cohorts = new Map<string, PollAvailabilityWindow[]>();
  const seen = new Set<string>();
  for (const [date, slots] of byDate) {
    for (let first = 0; first < slots.length; first++) {
      let members = new Set(available.get(slots[first].id) ?? []);
      for (let last = first; last < slots.length; last++) {
        if (last > first) {
          if (slots[last - 1].end !== slots[last].start) break;
          const current = available.get(slots[last].id);
          members = new Set([...members].filter(id => current?.has(id)));
        }
        if (members.size < minimum) break;
        const memberIds = [...members].sort();
        const start = slots[first].start; const end = slots[last].end;
        const fingerprint = JSON.stringify([date, start, end, memberIds]);
        if (seen.has(fingerprint)) continue;
        seen.add(fingerprint);
        const result: PollAvailabilityWindow = { date, start, end, durationMinutes:timeToMinutes(end) - timeToMinutes(start), memberIds, startSlotId:slots[first].id, endSlotId:slots[last].id };
        const key = JSON.stringify([date, memberIds]);
        const group = cohorts.get(key) ?? []; group.push(result); cohorts.set(key, group);
      }
    }
  }
  const maximal: PollAvailabilityWindow[] = [];
  for (const group of cohorts.values()) {
    // Earlier starts with later ends contain shorter windows for this exact cohort only.
    group.sort((a, b) => a.start.localeCompare(b.start) || b.end.localeCompare(a.end));
    let furthestEnd = '';
    for (const window of group) {
      if (window.end <= furthestEnd) continue;
      maximal.push(window); furthestEnd = window.end;
    }
  }
  return sortPollResults(maximal);
}

export function formatPollDuration(minutes: number): string {
  const hours = Math.floor(minutes / 60); const remainder = minutes % 60;
  if (getLanguage() === 'en') return [hours ? `${hours}h` : '', remainder ? `${remainder}m` : ''].filter(Boolean).join(' ') || '0m';
  return [hours ? `${hours}시간` : '', remainder ? `${remainder}분` : ''].filter(Boolean).join(' ') || '0분';
}
