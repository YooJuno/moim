export const YEAR_END_SURVEY_ID = 'year-end-2026';
export const YEAR_END_OFFICIAL_SURVEY_ID = 'year-end-2026-official';
export const YEAR_END_SURVEY_PATH = `/board?survey=${YEAR_END_SURVEY_ID}`;
export const YEAR_END_NOTICE_START = Date.parse('2026-12-10T00:00:00+09:00');
export const YEAR_END_NOTICE_END = Date.parse('2026-12-13T00:00:00+09:00');
export const MAX_SURVEY_QUESTIONS = 12;
export const MIN_SURVEY_RESULTS = 3;

export function isYearEndSurveyRoute(pathname: string, search: string): boolean {
  if (pathname !== '/board') return false;
  const params = new URLSearchParams(search);
  return !params.has('post') && params.getAll('survey').length === 1 && params.get('survey') === YEAR_END_SURVEY_ID;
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
  revision: number;
  questions: SurveyQuestion[];
  candidates: Record<string, string>;
}

export interface SurveyTally {
  revision: number;
  total: number;
  counts: Record<string, Record<string, { id: string; count: number }>>;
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
