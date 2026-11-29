import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore';
import { firebaseApp, useFirebaseEmulators } from './firebase-auth';

export { auth, configurationError, firebaseApp, isDemo } from './firebase-auth';
export const db = firebaseApp ? getFirestore(firebaseApp) : null;
if (useFirebaseEmulators && db) connectFirestoreEmulator(db, '127.0.0.1', 8080);
