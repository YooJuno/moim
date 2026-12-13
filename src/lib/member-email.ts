import type { Member } from './types';

export function validContactEmail(value: string) {
  return value.length <= 320 && /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(value);
}

export function memberContactEmail(member: Pick<Member, 'email' | 'contactEmail'> | null | undefined) {
  return [member?.contactEmail?.trim(), member?.email?.trim()].find(email => email && validContactEmail(email)) ?? '';
}
