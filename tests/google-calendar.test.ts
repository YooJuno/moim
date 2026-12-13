import { beforeEach,afterEach,describe,expect,it,vi } from 'vitest';
const mocks=vi.hoisted(()=>({scope:vi.fn(),reauth:vi.fn(async()=>({user:{uid:'leader'}})),current:{uid:'leader',email:'leader@example.com'}}));
vi.mock('../src/lib/firebase-auth',()=>({auth:{currentUser:mocks.current},isDemo:false}));
vi.mock('firebase/auth',()=>({GoogleAuthProvider:class{addScope=mocks.scope;setCustomParameters(){}static credentialFromResult(){return {accessToken:'test-token-only'};}},reauthenticateWithPopup:mocks.reauth,onAuthStateChanged:()=>()=>{}}));
import { buildGoogleCalendarPayload,calendarSignature,connectGoogleCalendar,googleInviteRoster,hasGoogleCalendarAccess,syncGoogleCalendarEvent } from '../src/lib/google-calendar';
const event={id:'event-1',title:'저녁 모임',description:'준비물',date:'2026-11-01',start:'18:00',end:'21:00',location:'서울',creatorId:'leader',createdAt:''};
const attendees=[{id:'member',email:'MEMBER@example.com',name:'멤버'}];
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
beforeEach(async()=>{vi.clearAllMocks();await connectGoogleCalendar();});afterEach(()=>vi.unstubAllGlobals());
describe('Google calendar invitations',()=>{
 it('requests only owned event scope during explicit connection',()=>{expect(mocks.scope).toHaveBeenCalledWith('https://www.googleapis.com/auth/calendar.events.owned');expect(hasGoogleCalendarAccess()).toBe(true);});
 it('uses Korean timezone and deduplicates attendees',()=>{const payload=buildGoogleCalendarPayload(event,[...attendees,...attendees]);expect(payload.start).toEqual({dateTime:'2026-11-01T18:00:00+09:00',timeZone:'Asia/Seoul'});expect(payload.attendees).toHaveLength(1);expect(payload.attendees[0].email).toBe('member@example.com');expect(calendarSignature(event,['a','b'])).toBe(calendarSignature(event,['b','a','a']));});
 it('normalizes midnight end to a valid next-day instant',()=>{const payload=buildGoogleCalendarPayload({...event,date:'2026-11-01',end:'24:00'},[]);expect(payload.end.dateTime).toBe('2026-11-01T15:00:00.000Z');expect(new Date(payload.end.dateTime).getTime()).toBe(new Date('2026-11-02T00:00:00+09:00').getTime());});
 it('creates a stable event and sends invitations only on sync',async()=>{const fetcher=vi.fn().mockResolvedValueOnce(json({},404)).mockResolvedValueOnce(json({id:'created',htmlLink:'https://www.google.com/calendar/event?eid=abc'}));vi.stubGlobal('fetch',fetcher);const link=await syncGoogleCalendarEvent(event,[...attendees,{id:'leader',email:'leader@example.com',name:'관리자'}]);const [url,options]=fetcher.mock.calls[1];expect(url).toContain('?sendUpdates=all');expect(options.method).toBe('POST');const body=JSON.parse(options.body);expect(body.id).toMatch(/^moim[0-9a-f]{64}$/);expect(body.attendees).toHaveLength(1);expect(link.htmlLink).toBe('https://calendar.google.com/calendar/event?eid=abc');expect(link.attendeeIds).toEqual(['member']);expect(JSON.stringify(link)).not.toContain('test-token-only');});
 it('updates existing event and preserves guest replies',async()=>{const fetcher=vi.fn().mockResolvedValueOnce(json({id:'existing',extendedProperties:{private:{moimEventId:event.id}},attendees:[{email:'member@example.com',responseStatus:'accepted'}]})).mockResolvedValueOnce(json({id:'existing',htmlLink:'https://unsafe.example/'}));vi.stubGlobal('fetch',fetcher);const link=await syncGoogleCalendarEvent(event,attendees);expect(fetcher.mock.calls[1][1].method).toBe('PATCH');expect(JSON.parse(fetcher.mock.calls[1][1].body).attendees[0].responseStatus).toBe('accepted');expect(link.htmlLink).toBe('https://calendar.google.com/');});
 it('clears expired authorization and requires reconnect',async()=>{vi.stubGlobal('fetch',vi.fn().mockResolvedValue(json({},401)));await expect(syncGoogleCalendarEvent(event,attendees)).rejects.toThrow('만료');expect(hasGoogleCalendarAccess()).toBe(false);});
});

it('prioritizes confirmed attendees and filters duplicate, declined and organizer addresses', () => {
  const member = (id: string, email: string) => ({
    id, email, name: id, status: 'active' as const, role: 'member' as const, joinedAt: '', canCreatePoll: false,
  });
  const reply = (memberId: string, status: 'going' | 'notGoing') => ({ id: memberId, memberId, eventId: event.id, status, updatedAt: '' });
  const roster = googleInviteRoster([
    member('awaiting', 'guest@example.com'), { ...member('confirmed', ''), contactEmail: ' GUEST@example.com ' },
    member('declined', 'declined@example.com'), member('owner', 'owner@example.com'),
    member('same-owner-email', 'OWNER@example.com'), member('manual', 'manual@example.com'),
    { ...member('removed', 'removed@example.com'), removedAt: '2026-10-24' },
    member('without-email', ''),
  ], [reply('confirmed', 'going'), reply('declined', 'notGoing'), reply('removed', 'going'), reply('without-email', 'going')], event.id, 'owner', 'owner@example.com');
  expect(roster.eligible.map(item => item.id)).toEqual(['confirmed', 'manual']);
  expect(roster.attending.map(item => item.id)).toEqual(['confirmed']);
  expect(roster.missingEmailCount).toBe(1);
});

it('checks a current organizer event without resending Google invitation emails', async () => {
  const payload = buildGoogleCalendarPayload(event, attendees);
  const fetcher = vi.fn().mockResolvedValue(json({
    ...payload, id: 'existing', htmlLink: 'https://calendar.google.com/calendar/event?eid=abc',
    attendees: [...payload.attendees, { email: 'my-calendar@example.com', self: true, organizer: true }],
  }));
  vi.stubGlobal('fetch', fetcher);
  const result = await syncGoogleCalendarEvent(event, attendees);
  expect(result.attendeeIds).toEqual(['member']);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0][1].method).toBe('GET');
});
