import { describe, expect, it } from 'vitest';
import { availablePollMemberIds } from '../shared/poll-attendance';

const event={pollId:'poll',date:'2026-11-29',start:'18:00',end:'21:00'};
const poll={id:'poll',slots:[
  {id:'a',date:event.date,start:'18:00',end:'19:00'},
  {id:'b',date:event.date,start:'19:00',end:'20:00'},
  {id:'c',date:event.date,start:'20:00',end:'21:00'},
  {id:'other-day',date:'2026-11-30',start:'18:00',end:'19:00'},
]};
const members=['full','partial','empty','other','pending','removed','no-vote'].map(id=>({id,status:id==='pending'?'pending':'active',...(id==='removed'?{removedAt:'2026-11-28'}:{})}));
const vote=(memberId:string,slotIds=['a','b','c'],pollId='poll')=>({memberId,slotIds,pollId});
describe('attendance from confirmed availability',()=>{
  it('includes only active members available for the entire confirmed range',()=>{
    const votes=[vote('full'),vote('partial',['a','c']),vote('empty',[]),vote('other',undefined,'different-poll'),vote('pending'),vote('removed')];
    expect(availablePollMemberIds(event,poll,votes,members)).toEqual(['full']);
  });
  it('uses the confirmed date and range instead of every candidate in the poll',()=>{
    expect(availablePollMemberIds({...event,end:'19:00'},poll,[vote('partial',['a'])],members)).toEqual(['partial']);
    expect(availablePollMemberIds(event,poll,[vote('partial',['other-day'])],members)).toEqual([]);
  });
  it('rejects gaps, missing edges, overlaps and unrelated polls',()=>{
    for(const slots of [poll.slots.filter(slot=>slot.id!=='b'),poll.slots.slice(1),poll.slots.slice(0,2),[...poll.slots,poll.slots[0]]]){
      expect(availablePollMemberIds(event,{...poll,slots},[vote('full')],members)).toEqual([]);
    }
    expect(availablePollMemberIds({...event,pollId:'another'},poll,[vote('full')],members)).toEqual([]);
    expect(availablePollMemberIds({...event,pollId:undefined},poll,[vote('full')],members)).toEqual([]);
  });
  it('handles midnight endings and unordered slots',()=>{
    const midnight={...event,start:'22:00',end:'24:00'};
    const late={id:'poll',slots:[{id:'b',date:event.date,start:'23:00',end:'24:00'},{id:'a',date:event.date,start:'22:00',end:'23:00'}]};
    expect(availablePollMemberIds(midnight,late,[vote('full',['b','a'])],members)).toEqual(['full']);
  });
});
