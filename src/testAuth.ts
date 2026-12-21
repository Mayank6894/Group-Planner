// Only directly loaded by the emulator E2E test, never included in production bundles.
import { signInWithEmailAndPassword } from 'firebase/auth';
import { auth } from './firebase';
export async function signInTestAccount(email:string,password:string) {
  if(!import.meta.env.DEV || import.meta.env.VITE_FIREBASE_TEST_EMULATORS !== 'true')throw new Error('Test login disabled');
  await signInWithEmailAndPassword(auth,email,password);
}
