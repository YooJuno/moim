import { arrayUnion, collection, doc, getDocFromServer, getDocsFromServer, increment, onSnapshot, query, updateDoc, where, writeBatch } from 'firebase/firestore';
import { db, isDemo } from './firebase';
import type { Member } from './types';
import {
  defaultYearEndSurvey, MIN_SURVEY_RESULTS, surveyQuestionKey, YEAR_END_SURVEY_ID,
} from './year-end-survey';
import type { SurveyTally, YearEndSurvey } from './year-end-survey';

const demoKey = 'moim-demo-year-end-2026';
const demoChange = 'moim-demo-year-end-changed';
const tallyParts = ['first', 'second', 'third'] as const;
const questionsPerPart = 4;
type DemoData = { survey: YearEndSurvey; submitted: string[]; tally: SurveyTally };
type StoredTally = Omit<SurveyTally, 'counts'> & { counts: Record<string, Record<string, { id: string; tokens: string[] }>> };
const emptyTally = (revision: number): SurveyTally => ({ revision, total: 0, counts: {} });

function demoData(): DemoData {
  const stored = localStorage.getItem(demoKey);
  return stored ? JSON.parse(stored) as DemoData : {
    survey: defaultYearEndSurvey, submitted: [], tally: emptyTally(0),
  };
}

function saveDemo(data: DemoData) {
  localStorage.setItem(demoKey, JSON.stringify(data));
  window.dispatchEvent(new Event(demoChange));
}

function listenDemo<T>(select: (data: DemoData) => T, receive: (value: T) => void, fail: () => void) {
  const sync = () => {
    try { receive(select(demoData())); }
    catch { fail(); }
  };
  sync();
  window.addEventListener(demoChange, sync);
  window.addEventListener('storage', sync);
  return () => {
    window.removeEventListener(demoChange, sync);
    window.removeEventListener('storage', sync);
  };
}

function database() {
  if (!db) throw new Error('설문에 연결할 수 없어요.');
  return db;
}

const surveyRef = () => doc(database(), 'yearEndSurveys', YEAR_END_SURVEY_ID);
const tallyRef = (part: typeof tallyParts[number]) => doc(surveyRef(), 'results', part);
const participationRef = (uid: string) => doc(surveyRef(), 'participation', uid);

export function watchYearEndSurvey(receive: (value: YearEndSurvey) => void, fail: () => void) {
  if (isDemo) return listenDemo(data => data.survey, receive, fail);
  return onSnapshot(surveyRef(), { includeMetadataChanges: true }, snapshot => {
    if (!snapshot.metadata.hasPendingWrites) {
      receive(snapshot.exists() ? snapshot.data() as YearEndSurvey : defaultYearEndSurvey);
    }
  }, fail);
}

export function watchOwnSubmission(uid: string, receive: (value: boolean) => void, fail: () => void) {
  if (isDemo) return listenDemo(data => data.submitted.includes(uid), receive, fail);
  return onSnapshot(participationRef(uid), { includeMetadataChanges: true }, snapshot => {
    // A missing receipt in the local cache does not prove the member has not submitted.
    if (!snapshot.metadata.hasPendingWrites && (!snapshot.metadata.fromCache || snapshot.exists())) {
      receive(snapshot.exists());
    }
  }, fail);
}

export function watchSubmittedMembers(receive: (value: string[]) => void, fail: () => void) {
  if (isDemo) return listenDemo(data => data.submitted, receive, fail);
  return onSnapshot(collection(surveyRef(), 'participation'), { includeMetadataChanges: true }, snapshot => {
    receive(snapshot.docs.filter(item => !item.metadata.hasPendingWrites).map(item => item.id));
  }, fail);
}

export async function readSurveyCandidates(demoMembers: Member[]): Promise<Record<string, string>> {
  const members = isDemo ? demoMembers : (await getDocsFromServer(query(
    collection(database(), 'members'), where('status', '==', 'active'),
  ))).docs.map(member => ({ ...member.data(), id: member.id }) as Member);
  return Object.fromEntries(members
    .filter(member => member.status === 'active' && !member.removedAt && !member.isRoster)
    .map(member => [member.id, member.name]));
}

export async function readSurveyTally(): Promise<SurveyTally> {
  if (isDemo) {
    const data = demoData();
    if (data.survey.status === 'closed' && data.tally.total >= MIN_SURVEY_RESULTS) return data.tally;
    throw new Error('집계를 볼 수 없어요.');
  }
  const parts = await Promise.all(tallyParts.map(async part => (await getDocFromServer(tallyRef(part))).data() as StoredTally));
  const counts = Object.fromEntries(parts.flatMap(part => Object.entries(part.counts).map(([question, choices]) => [
    question, Object.fromEntries(Object.entries(choices).map(([id, vote]) => [id, { id, count: vote.tokens.length }])),
  ])));
  return { ...parts[0], counts };
}

export async function saveYearEndSurvey(previous: YearEndSurvey, next: YearEndSurvey) {
  if (isDemo) {
    const data = demoData();
    if (data.survey.revision !== previous.revision || data.survey.status !== previous.status
      || data.survey.status === 'closed' || data.submitted.length) throw new Error('설문이 변경되었어요. 다시 확인해 주세요.');
    saveDemo({ ...data, survey: next, tally: previous.status === 'draft' && next.status === 'open'
      ? emptyTally(next.revision) : data.tally });
    return;
  }
  const batch = writeBatch(database());
  batch.set(surveyRef(), next);
  if (previous.status === 'draft' && next.status === 'open') {
    for (const part of tallyParts) batch.set(tallyRef(part), emptyTally(next.revision));
  }
  await batch.commit();
}

export async function closeYearEndSurvey() {
  if (isDemo) {
    const data = demoData();
    if (data.survey.status !== 'open') throw new Error('진행 중인 설문을 찾을 수 없어요.');
    saveDemo({ ...data, survey: { ...data.survey, status: 'closed' } });
    return;
  }
  await updateDoc(surveyRef(), { status: 'closed' });
}

export async function submitYearEndSurvey(survey: YearEndSurvey, uid: string, choices: string[]) {
  if (choices.length !== survey.questions.length || choices.some(id => !Object.hasOwn(survey.candidates, id))) {
    throw new Error('각 문항의 멤버를 선택해 주세요.');
  }

  if (isDemo) {
    const data = demoData();
    if (data.submitted.includes(uid)) return;
    if (data.survey.status !== 'open' || data.survey.revision !== survey.revision || !Object.hasOwn(data.survey.candidates, uid))
      throw new Error('설문이 변경되었어요. 다시 확인해 주세요.');
    const counts = Object.fromEntries(choices.map((id, index) => {
      const key = surveyQuestionKey(index);
      const old = data.tally.counts[key] ?? {};
      return [key, { ...old, [id]: { id, count: (old[id]?.count ?? 0) + 1 } }];
    }));
    saveDemo({ ...data, submitted: [...data.submitted, uid], tally: { revision: survey.revision, total: data.tally.total + 1, counts } });
    return;
  }

  const batch = writeBatch(database());
  batch.set(participationRef(uid), { submitted: true });
  // Bound each rules evaluation while keeping all counters and the receipt in a single commit.
  for (const [partIndex, part] of tallyParts.entries()) {
    const offset = partIndex * questionsPerPart;
    // Array union does not return the current value in a Firestore commit response.
    const counts = Object.fromEntries(choices.slice(offset, offset + questionsPerPart).map((id, index) => [
      surveyQuestionKey(offset + index), { [id]: { id, tokens: arrayUnion(crypto.randomUUID()) } },
    ]));
    batch.set(tallyRef(part), { revision: survey.revision, total: increment(1), counts }, { merge: true });
  }
  try {
    await batch.commit();
  } catch (error) {
    // A retry after an ambiguous network failure should still resolve as submitted.
    const receipt = await getDocFromServer(participationRef(uid)).catch(() => null);
    if (!receipt?.exists()) throw error;
  }
}
