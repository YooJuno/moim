import { connectStorageEmulator, getBlob, getStorage, ref } from 'firebase/storage';
import { firebaseApp, useFirebaseEmulators } from './firebase-auth';

const storage = firebaseApp ? getStorage(firebaseApp) : null;
if (useFirebaseEmulators && storage) connectStorageEmulator(storage, '127.0.0.1', 9199);

export function readLegacyPhoto(path: string) {
  return storage ? getBlob(ref(storage, path), 5 * 1024 * 1024) : undefined;
}
