import { BYLAWS_NOTICE_ID, BYLAWS_NOTICE_PATH } from './bylaws-notice';
import { boardSurveyId, boardSurveyPath } from './year-end-survey';

export function mvpVotePath(eventId: string): string {
  return `/calendar?event=${encodeURIComponent(eventId)}&mvp=1`;
}

/** Rebuild only known deep links; discard tokens, fragments and arbitrary redirects. */
export function sharedDestination(path: string | undefined, search = ''): string | undefined {
  if (!path) return;
  const key = path === '/polls' ? 'poll' : path === '/calendar' ? 'event' : path === '/board' ? 'post' : null;
  if (!key) return;
  const params = new URLSearchParams(search);
  const survey = boardSurveyId(path, search);
  if (survey) return boardSurveyPath(survey);
  const id = params.get(key);
  if (!id || !/^[A-Za-z0-9:_-]{1,128}$/.test(id) || params.getAll(key).length !== 1) return;
  if (path === '/board') return id === BYLAWS_NOTICE_ID ? BYLAWS_NOTICE_PATH : undefined;
  if (path === '/calendar' && params.get('mvp') === '1' && params.getAll('mvp').length === 1) return mvpVotePath(id);
  return `${path}?${key}=${encodeURIComponent(id)}`;
}

export function validSharedDestination(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const index = value.indexOf('?');
  return index >= 0 && sharedDestination(value.slice(0, index), value.slice(index)) === value;
}
