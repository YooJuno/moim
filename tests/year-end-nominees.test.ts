import { expect, it } from 'vitest';
import type { Member } from '../src/lib/types';
import { defaultYearEndSurvey, rankedSurveyVotes, updatedSurveyNominees } from '../src/lib/year-end-survey';
import type { YearEndSurvey } from '../src/lib/year-end-survey';

const survey: YearEndSurvey = {
  ...defaultYearEndSurvey,
  status: 'open',
  candidates: { prior: '겹친 후보', primary: '겹친 후보', visitor: '비회원', regular: '정회원' },
  nomineeIds: ['primary', 'regular'],
  candidateAliases: { prior: 'primary' },
};

it('combines historical votes for the same nominee and omits ineligible names from the ranking', () => {
  expect(rankedSurveyVotes(survey, {
    prior: { id: 'prior', count: 2 },
    primary: { id: 'primary', count: 1 },
    visitor: { id: 'visitor', count: 4 },
    regular: { id: 'regular', count: 2 },
  })).toEqual([{ id: 'primary', count: 3 }, { id: 'regular', count: 2 }]);
});

it('updates the active shortlist without removing the original ballot candidates', () => {
  const member: Member = {
    id: 'regular', name: '정회원', email: '', role: 'member', status: 'active', canCreatePoll: false, joinedAt: '',
  };
  expect(updatedSurveyNominees(survey, { ...member, membershipType: 'nonMember' })).toEqual(['primary']);
  expect(updatedSurveyNominees(survey, { ...member, id: 'visitor', membershipType: 'regular' })).toEqual(['primary', 'regular', 'visitor']);
  expect(updatedSurveyNominees(survey, { ...member, id: 'prior' })).toBeNull();
  expect(updatedSurveyNominees({ ...survey, status: 'closed' }, { ...member, status: 'rejected' })).toBeNull();
});
