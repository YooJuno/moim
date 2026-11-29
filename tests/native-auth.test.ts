import {beforeEach,describe,it,expect,vi} from 'vitest';
const mock=vi.hoisted(()=>({tokens:vi.fn(),credential:vi.fn(),signin:vi.fn(),popup:vi.fn(),link:vi.fn(),reauth:vi.fn(),report:vi.fn(),auth:{currentUser:null as null|{uid:string;email:string},authStateReady:vi.fn()}}));
vi.mock('../src/native/platform',()=>({isNativeApp:true,clientOrigin:()=> 'capacitor://localhost',shareOrigin:()=> 'https://moim-juno.web.app'}));
vi.mock('../src/native/google',()=>({nativeGoogleTokens:mock.tokens}));
vi.mock('../src/lib/firebase-auth',()=>({auth:mock.auth,isDemo:false}));
vi.mock('../src/lib/transaction',()=>({runAppTransaction:vi.fn()}));
vi.mock('../src/lib/telemetry',()=>({reportError:mock.report}));
vi.mock('firebase/auth',()=>({GoogleAuthProvider:class{static credential=mock.credential;setCustomParameters(){}},signInWithPopup:mock.popup,signInWithCredential:mock.signin,linkWithCredential:mock.link,linkWithPopup:mock.popup,reauthenticateWithCredential:mock.reauth,reauthenticateWithPopup:mock.popup,onAuthStateChanged:vi.fn(),signInWithCustomToken:vi.fn(),signOut:vi.fn()}));
import {signInWithGoogle} from '../src/lib/google-auth';
import {linkGoogleAccount} from '../src/lib/social-auth';
import type {Auth} from 'firebase/auth';
beforeEach(()=>{vi.clearAllMocks();mock.auth.currentUser={uid:'saved-user',email:'user@example.test'};mock.auth.authStateReady.mockResolvedValue(undefined);mock.credential.mockReturnValue({providerId:'google.com'});mock.tokens.mockResolvedValue({idToken:'native-id-token',accessToken:'native-access-token'});});
describe('native Google authentication',()=>{
 it('uses the native account picker and Firebase credential without a WebView popup',async()=>{
  const auth=mock.auth as unknown as Auth,result={user:{uid:'saved-user'}};mock.signin.mockResolvedValue(result);
  const first=signInWithGoogle(auth),second=signInWithGoogle(auth);expect(first).toBe(second);await expect(first).resolves.toBe(result);
  expect(mock.tokens).toHaveBeenCalledTimes(1);expect(mock.credential).toHaveBeenCalledWith('native-id-token','native-access-token');expect(mock.signin).toHaveBeenCalledWith(auth,{providerId:'google.com'});expect(mock.popup).not.toHaveBeenCalled();
 });
 it('returns native cancellation and allows an explicit retry',async()=>{
  const auth=mock.auth as unknown as Auth;const error=Object.assign(new Error('cancelled'),{code:'auth/popup-closed-by-user'});mock.tokens.mockRejectedValueOnce(error);
  await expect(signInWithGoogle(auth)).rejects.toBe(error);expect(mock.signin).not.toHaveBeenCalled();
  mock.signin.mockResolvedValue({user:{uid:'saved-user'}});await expect(signInWithGoogle(auth)).resolves.toMatchObject({user:{uid:'saved-user'}});
 });
 it('links only to the account that explicitly started the operation',async()=>{
  mock.link.mockResolvedValue({user:{uid:'saved-user'}});await linkGoogleAccount('saved-user');expect(mock.link).toHaveBeenCalledWith(mock.auth.currentUser,{providerId:'google.com'});expect(mock.signin).not.toHaveBeenCalled();
  mock.link.mockClear();mock.tokens.mockImplementationOnce(async()=>{mock.auth.currentUser={uid:'other-user',email:'other@example.test'};return {idToken:'id',accessToken:null};});await expect(linkGoogleAccount('saved-user')).rejects.toThrow('일치하지');expect(mock.link).not.toHaveBeenCalled();
 });
 it('requests calendar access separately and rejects a different Google account',async()=>{
  const module=await import('../src/lib/google-calendar');mock.reauth.mockResolvedValue({user:{uid:'other-user'}});await expect(module.connectGoogleCalendar()).rejects.toThrow('캘린더 연결');expect(module.hasGoogleCalendarAccess()).toBe(false);expect(mock.tokens).toHaveBeenLastCalledWith(['https://www.googleapis.com/auth/calendar.events.owned']);
  mock.reauth.mockResolvedValue({user:{uid:'saved-user'}});await module.connectGoogleCalendar();expect(module.hasGoogleCalendarAccess()).toBe(true);expect(mock.popup).not.toHaveBeenCalled();
 });
});
