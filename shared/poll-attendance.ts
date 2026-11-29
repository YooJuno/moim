interface Slot { id: string; date: string; start: string; end: string }
interface EventRange { pollId?: string; date: string; start: string; end: string }
interface AvailabilityPoll { id: string; slots: Slot[] }
interface AvailabilityVote { pollId: string; memberId: string; slotIds: string[] }
interface AttendanceMember { id: string; status: string; removedAt?: string }

/** A member must be available for the entire confirmed range, including its edges. */
export function availablePollMemberIds(event: EventRange, poll: AvailabilityPoll, votes: AvailabilityVote[], members: AttendanceMember[]): string[] {
  if (event.pollId !== poll.id) return [];
  const slots = poll.slots.filter(slot => slot.date === event.date && slot.start >= event.start && slot.end <= event.end)
    .sort((a, b) => a.start.localeCompare(b.start));
  if (!slots.length || slots[0].start !== event.start || slots.at(-1)!.end !== event.end
    || slots.some((slot, index) => slot.start >= slot.end || (index > 0 && slots[index - 1].end !== slot.start))) return [];
  const available = new Set(votes.filter(vote => vote.pollId === poll.id && slots.every(slot => vote.slotIds.includes(slot.id))).map(vote => vote.memberId));
  return members.filter(member => member.status === 'active' && !member.removedAt && available.has(member.id)).map(member => member.id);
}
