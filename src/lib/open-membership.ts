import { doc } from 'firebase/firestore';
import type { Firestore } from 'firebase/firestore';
import { runAppTransaction } from './transaction';
import { registrationComplete } from './registration';
import type { Member, Profile, Settings } from './types';

/** Recheck the policy and profile before activating only this pending account. */
export async function activateOpenMember(database: Firestore, uid: string, currentSession: () => boolean): Promise<boolean> {
  return runAppTransaction(database, async transaction => {
    const memberRef=doc(database,'members',uid),profileRef=doc(database,'profiles',uid);
    const [memberSnapshot,profileSnapshot,settingsSnapshot]=await Promise.all([
      transaction.get(memberRef),transaction.get(profileRef),transaction.get(doc(database,'settings','club')),
    ]);
    const member=memberSnapshot.data() as Member|undefined,profile=profileSnapshot.data() as Profile|undefined,settings=settingsSnapshot.data() as Settings|undefined;
    const signup=profile ? {...profile,birthday:profile.birthday ?? member?.birthday}:undefined;
    if(!currentSession() || settings?.requireApproval!==false || !member || member.status!=='pending' || member.role!=='member'
      || member.canCreatePoll || member.isRoster || member.removedAt || !signup || !registrationComplete(member.name,signup))return false;
    if(!profile?.birthday)transaction.update(profileRef,{birthday:signup.birthday!});
    transaction.update(memberRef,{status:'active',name:member.name.trim(),phone:signup.phone,area:signup.area,birthday:signup.birthday!});
    return true;
  });
}
