import type { Member } from './types';

export const YEAR_END_SURVEY_ID = 'year-end-2026';
export const YEAR_END_OFFICIAL_SURVEY_ID = 'year-end-2026-official';
export const YEAR_END_SURVEY_PATH = `/board?survey=${YEAR_END_SURVEY_ID}`;
export const YEAR_END_NOTICE_START = Date.parse('2026-12-10T00:00:00+09:00');
export const YEAR_END_NOTICE_END = Date.parse('2026-12-13T00:00:00+09:00');
export const MAX_SURVEY_QUESTIONS = 12;
export const MIN_SURVEY_RESULTS = 3;

export function boardSurveyPath(id: string): string {
  return id === YEAR_END_OFFICIAL_SURVEY_ID ? YEAR_END_SURVEY_PATH : `/board?survey=${encodeURIComponent(id)}`;
}

export function boardSurveyId(pathname: string, search: string): string | null {
  if (pathname !== '/board') return null;
  const params = new URLSearchParams(search);
  if (params.has('post') || params.getAll('survey').length !== 1) return null;
  const id = params.get('survey');
  if (id === YEAR_END_SURVEY_ID) return YEAR_END_OFFICIAL_SURVEY_ID;
  return id && /^survey-[0-9a-f-]{36}$/.test(id) ? id : null;
}

export interface SurveyQuestion {
  title: string;
  prompt: string;
}

export function sameSurveyQuestions(first: SurveyQuestion[], second: SurveyQuestion[]): boolean {
  return first.length === second.length && first.every((question, index) =>
    question.title === second[index].title && question.prompt === second[index].prompt);
}

export interface YearEndSurvey {
  status: 'draft' | 'open' | 'closed';
  title?: string;
  createdAt?: string;
  revision: number;
  questions: SurveyQuestion[];
  candidates: Record<string, string>;
  nomineeIds?: string[];
  candidateAliases?: Record<string, string>;
}

export interface SurveyTally {
  revision: number;
  total: number;
  counts: Record<string, Record<string, { id: string; count: number }>>;
}

export function isSurveyNominee(member: Member): boolean {
  return member.status === 'active' && !member.removedAt && !member.isRoster
    && (member.role === 'leader' || member.membershipType !== 'nonMember');
}

export function surveyNomineeIds(survey: YearEndSurvey): string[] {
  return survey.nomineeIds ?? Object.keys(survey.candidates);
}

export function canonicalSurveyCandidate(survey: YearEndSurvey, id: string): string {
  return survey.candidateAliases?.[id] ?? id;
}

export function updatedSurveyNominees(survey: YearEndSurvey, member: Member): string[] | null {
  if (survey.status !== 'open' || !Object.hasOwn(survey.candidates, member.id) || survey.candidateAliases?.[member.id]) return null;
  const ids = surveyNomineeIds(survey);
  const included = ids.includes(member.id);
  if (included === isSurveyNominee(member)) return null;
  return included ? ids.filter(id => id !== member.id) : [...ids, member.id];
}

export function rankedSurveyVotes(survey: YearEndSurvey, results: SurveyTally['counts'][string]) {
  const nominees = new Set(surveyNomineeIds(survey));
  const counts = new Map<string, number>();
  for (const vote of Object.values(results)) {
    const id = canonicalSurveyCandidate(survey, vote.id);
    if (vote.count > 0 && nominees.has(id)) counts.set(id, (counts.get(id) ?? 0) + vote.count);
  }
  return [...counts].map(([id, count]) => ({ id, count }))
    .sort((a, b) => b.count - a.count || survey.candidates[a.id].localeCompare(survey.candidates[b.id], 'ko'));
}

export const surveyQuestionKey = (index: number) => `q${index + 1}`;

export const defaultYearEndSurvey: YearEndSurvey = {
  status: 'draft', revision: 0, candidates: {},
  questions: [
    { title: '성장왕', prompt: '농구 실력이 가장 많이 늘어난 사람은?' },
    { title: '체력왕', prompt: '아무리 뛰어도 지치지 않는 사람은?' },
    { title: '아가리슈터', prompt: '슛보다 말이 먼저 나가고, 득점보다 입담으로 상대를 압도하는 사람은?' },
    { title: '회식왕', prompt: '농구보다 뒤풀이에 더 진심인 사람은?' },
    { title: '인기왕', prompt: '하룻밤을 함께 보내고 싶은 사람은?' },
    { title: 'MVP', prompt: '같은 팀이면 든든하고, 상대 팀이면 가장 까다로운 사람은?' },
  ],
};
