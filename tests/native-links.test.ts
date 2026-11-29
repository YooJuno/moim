import {describe,it,expect} from 'vitest';
import {nativeDestination,shareOrigin} from '../src/native/platform';
describe('native links',()=>{
 it('returns only known object links with a single valid identifier',()=>{
  expect(nativeDestination('moim://polls?poll=weekend-1')).toBe('/polls?poll=weekend-1');
  expect(nativeDestination('moim://calendar?event=meeting_1')).toBe('/calendar?event=meeting_1');
  expect(nativeDestination('https://moim-juno.web.app/calendar?event=meeting_1&mvp=1')).toBe('/calendar?event=meeting_1&mvp=1');
  expect(nativeDestination('moim://calendar?event=meeting_1&mvp=1&token=private')).toBeNull();
  expect(nativeDestination('https://moim-juno.web.app/board?post=notice-1')).toBe('/board?post=notice-1');
 });
 it.each(['moim://polls?poll=x&token=secret','moim://polls?poll=x&poll=y','moim://polls?poll=../private','moim://calendar?event=x#token=private','moim://settings','moim://polls/path?poll=x','https://evil.test/polls?poll=x','javascript:alert(1)','https://user:secret@moim-juno.web.app/polls?poll=x'])('rejects unsafe link %s',value=>expect(nativeDestination(value)).toBeNull());
 it('accepts only a bounded one-use OAuth callback and never tokens',()=>{
  expect(nativeDestination('moim://auth/callback?provider=kakao&intent=link&code=opaque')).toBe('/auth/callback?provider=kakao&intent=link&code=opaque');
  expect(nativeDestination('moim://auth/callback?provider=naver&intent=signin&error=oauth_cancelled')).toContain('/auth/callback');
  for(const value of ['moim://auth/callback?provider=google&intent=signin&code=x','moim://auth/callback?provider=kakao&intent=signin&code=x&code=y','moim://auth/callback?provider=kakao&intent=signin&code=x&error=x','moim://auth/callback?provider=kakao&intent=signin&firebaseCustomToken=secret','moim://auth/elsewhere?provider=kakao&intent=signin&code=x'])expect(nativeDestination(value)).toBeNull();
 });
 it('keeps web sharing on the current origin',()=>{const old=globalThis.window;Object.assign(globalThis,{window:{location:{origin:'https://demo.example.test'}}});try{expect(shareOrigin()).toBe('https://demo.example.test');}finally{Object.assign(globalThis,{window:old});}});
});
