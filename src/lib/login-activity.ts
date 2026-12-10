import type { User } from 'firebase/auth';
import { doc, increment, setDoc } from 'firebase/firestore';
import { db } from './firebase';

export async function recordSuccessfulLogin(user: User, provider: 'google' | 'kakao' | 'naver'): Promise<void> {
  if (!db) return;
  const session = await user.getIdTokenResult();
  const authTime = session.claims.auth_time;
  const expectedProvider = provider === 'google' ? 'google.com' : 'custom';
  if (session.signInProvider !== expectedProvider || typeof authTime !== 'number' || !Number.isInteger(authTime)) return;
  await setDoc(doc(db, 'loginActivity', user.uid), {
    lastProvider: provider,
    lastAuthTime: authTime,
    [provider]: { count: increment(1), lastAuthTime: authTime },
  }, { merge: true });
}
