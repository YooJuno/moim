import { arrayRemove, arrayUnion, collection, doc, deleteDoc, getDocFromServer, getDocsFromServer, increment, onSnapshot, query, serverTimestamp, setDoc, where, writeBatch } from 'firebase/firestore';
import type { Transaction } from 'firebase/firestore';
import { db, isDemo } from './firebase';
import { runAppTransaction } from './transaction';
import type { Member } from './types';
import {
  defaultYearEndSurvey, isSurveyNominee, MIN_SURVEY_RESULTS, sameSurveyQuestions, surveyNomineeIds, surveyQuestionKey,
  updatedSurveyNominees, YEAR_END_OFFICIAL_SURVEY_ID,
} from './year-end-survey';
import type { SurveyQuestion, SurveyTally, YearEndSurvey } from './year-end-survey';

const demoIndex = "moim-demo-survey-index";
const surveyCollection = "yearEndSurveys";
const demoChange = 'moim-demo-year-end-changed';
const tallyParts = ['first', 'second', 'third'] as const;
const questionsPerPart = 4;
type DemoData = { survey: YearEndSurvey; submitted: string[]; tally: SurveyTally; saveIds?: Record<string, string> };
type StoredTally = Omit<SurveyTally, 'counts'> & { counts: Record<string, Record<string, { id: string; tokens: string[] }>> };
export type SurveyReceipt = { submitted: true; saveId?: string };
export type BrowserBallot = { saveId: string; revision: number; choices: string[]; tokens: string[] };
const browserBallots = new Map<string, BrowserBallot>();
const emptyTally = (revision: number): SurveyTally => ({ revision, total: 0, counts: {} });
function database() {
  if (!db) throw new Error('설문에 연결할 수 없어요.');
  return db;
}

function activeSurveysRef() { return doc(database(), 'surveyState', 'active'); }

function surveyParticipants(members: Member[]) {
  const participants = members.filter(member => member.status === 'active' && !member.removedAt && !member.isRoster);
  return {
    candidates: Object.fromEntries(participants.map(member => [member.id, member.name])),
    nomineeIds: participants.filter(isSurveyNominee).map(member => member.id),
  };
}

function demoSurveyIds(): string[] {
  return JSON.parse(localStorage.getItem(demoIndex) ?? '[]') as string[];
}

export interface BoardSurvey extends YearEndSurvey { id: string }

export function watchBoardSurveys(admin: boolean, receive: (items: BoardSurvey[]) => void, fail: () => void) {
  if (isDemo) {
    const sync = () => {
      try {
        receive(demoSurveyIds().flatMap(id => {
          const saved = localStorage.getItem(`moim-demo-${id}`);
          if (!saved) return [];
          const { survey } = JSON.parse(saved) as DemoData;
          return admin || survey.status !== 'draft' ? [{ ...survey, id }] : [];
        }));
      } catch { fail(); }
    };
    sync();
    window.addEventListener(demoChange, sync);
    return () => window.removeEventListener(demoChange, sync);
  }
  const root = collection(database(), surveyCollection);
  const target = admin ? root : query(root, where('status', 'in', ['open', 'closed']));
  return onSnapshot(target, snapshot => receive(snapshot.docs
    .filter(item => item.id !== YEAR_END_OFFICIAL_SURVEY_ID)
    .map(item => ({ ...item.data(), id: item.id }) as BoardSurvey)), fail);
}

export async function createBoardSurvey(title: string, questions: SurveyQuestion[]) {
  const id = `survey-${crypto.randomUUID()}`;
  const survey: YearEndSurvey = { title: title.trim(), createdAt: new Date().toISOString(),
    status: 'draft', revision: 1, questions, candidates: {} };
  if (isDemo) {
    const data: DemoData = { survey, submitted: [], tally: emptyTally(1) };
    localStorage.setItem(`moim-demo-${id}`, JSON.stringify(data));
    localStorage.setItem(demoIndex, JSON.stringify([...demoSurveyIds(), id]));
    window.dispatchEvent(new Event(demoChange));
  } else await setDoc(doc(database(), surveyCollection, id), survey);
  return id;
}

export async function deleteDraftSurvey(id: string) {
  if (id === YEAR_END_OFFICIAL_SURVEY_ID) throw new Error('설문을 삭제할 수 없어요.');
  if (isDemo) {
    const key = `moim-demo-${id}`;
    const saved = localStorage.getItem(key);
    if (!saved || (JSON.parse(saved) as DemoData).survey.status !== 'draft') throw new Error('설문을 삭제할 수 없어요.');
    localStorage.removeItem(key);
    localStorage.setItem(demoIndex, JSON.stringify(demoSurveyIds().filter(surveyId => surveyId !== id)));
    window.dispatchEvent(new Event(demoChange));
  } else await deleteDoc(doc(database(), surveyCollection, id));
}

export async function syncSurveyNominee(member: Member, transaction?: Transaction) {
  if (isDemo) {
    for (const id of [YEAR_END_OFFICIAL_SURVEY_ID, ...demoSurveyIds()]) surveyData(id).updateDemoNominee(member);
    return;
  }
  if (!transaction) return;
  const registry = await transaction.get(activeSurveysRef());
  const ids = new Set<string>([YEAR_END_OFFICIAL_SURVEY_ID, ...(registry.data()?.ids ?? [])]);
  const snapshots = await Promise.all([...ids].map(id => transaction.get(doc(database(), surveyCollection, id))));
  for (const snapshot of snapshots) {
    const current = snapshot.data() as YearEndSurvey | undefined;
    const nomineeIds = current && updatedSurveyNominees(current, member);
    if (nomineeIds) transaction.update(snapshot.ref, { nomineeIds });
  }
}

export async function readSurveyCandidates(demoMembers: Member[]) {
  const members = isDemo ? demoMembers : (await getDocsFromServer(query(
    collection(database(), 'members'), where('status', '==', 'active'),
  ))).docs.map(member => ({ ...member.data(), id: member.id }) as Member);
  return surveyParticipants(members);
}

export function surveyData(id: string) {
  const demoKey = `moim-demo-${id}`;
  const ballotKey = (uid: string, saveId: string) => `moim-survey-ballot:${id}:${uid}:${saveId}`;

  function getBrowserBallot(uid: string, survey: YearEndSurvey, receipt: SurveyReceipt): BrowserBallot | null {
    if (!receipt.saveId) return null;
    const key = ballotKey(uid, receipt.saveId);
    let ballot = browserBallots.get(key);
    if (!ballot) {
      try {
        const stored = localStorage.getItem(key);
        if (stored) ballot = JSON.parse(stored) as BrowserBallot;
      } catch { /* A browser without persistent storage can still vote. */ }
    }
    return ballot && ballot.saveId === receipt.saveId && ballot.revision === survey.revision
      && Array.isArray(ballot.choices) && Array.isArray(ballot.tokens)
      && ballot.choices.length === survey.questions.length && ballot.tokens.length === ballot.choices.length
      && ballot.choices.every(id => Object.hasOwn(survey.candidates, id)) ? ballot : null;
  }

  function rememberBallot(uid: string, ballot: BrowserBallot) {
    const key = ballotKey(uid, ballot.saveId);
    browserBallots.set(key, ballot);
    try { localStorage.setItem(key, JSON.stringify(ballot)); }
    catch { /* The ballot remains editable in this browser session. */ }
  }

  function forgetBallot(uid: string, ballot: BrowserBallot) {
    const key = ballotKey(uid, ballot.saveId);
    browserBallots.delete(key);
    try { localStorage.removeItem(key); }
    catch { /* An older receipt cannot authorize another edit. */ }
  }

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

  const surveyRef = () => doc(database(), surveyCollection, id);
  const tallyRef = (part: typeof tallyParts[number]) => doc(surveyRef(), 'results', part);
  const editProofRef = (part: typeof tallyParts[number]) => doc(surveyRef(), 'editProofs', part);
  const participationRef = (uid: string) => doc(surveyRef(), 'participation', uid);

  function watchYearEndSurvey(receive: (value: YearEndSurvey) => void, fail: () => void) {
    if (isDemo) return listenDemo(data => data.survey, receive, fail);
    return onSnapshot(surveyRef(), { includeMetadataChanges: true }, snapshot => {
      if (!snapshot.metadata.hasPendingWrites) {
        const value = snapshot.exists() ? snapshot.data() as YearEndSurvey : id === YEAR_END_OFFICIAL_SURVEY_ID ? defaultYearEndSurvey : null;
        if (value) receive(value);
        else if (!snapshot.metadata.fromCache) fail();
      }
    }, fail);
  }

  function watchOwnSubmission(uid: string, receive: (value: SurveyReceipt | null) => void, fail: () => void) {
    if (isDemo) return listenDemo<SurveyReceipt | null>(data => data.submitted.includes(uid)
      ? { submitted: true, saveId: data.saveIds?.[uid] } : null, receive, fail);
    return onSnapshot(participationRef(uid), { includeMetadataChanges: true }, snapshot => {
      // A missing receipt in the local cache does not prove the member has not submitted.
      if (!snapshot.metadata.hasPendingWrites && (!snapshot.metadata.fromCache || snapshot.exists())) {
        receive(snapshot.exists() ? snapshot.data() as SurveyReceipt : null);
      }
    }, fail);
  }

  function watchSubmittedMembers(receive: (value: string[]) => void, fail: () => void) {
    if (isDemo) return listenDemo(data => data.submitted, receive, fail);
    return onSnapshot(collection(surveyRef(), 'participation'), { includeMetadataChanges: true }, snapshot => {
      receive(snapshot.docs.filter(item => !item.metadata.hasPendingWrites).map(item => item.id));
    }, fail);
  }

  async function readSurveyTally(): Promise<SurveyTally> {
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

  async function saveYearEndSurvey(previous: YearEndSurvey, next: YearEndSurvey) {
    const starts = previous.status === 'draft' && next.status === 'open';
    const textOnly = previous.status === 'open' && next.status === 'open' && next.revision === previous.revision;
    function checkCurrent(current: YearEndSurvey) {
      if (current.status !== previous.status || current.revision !== previous.revision || current.title !== previous.title
        || !sameSurveyQuestions(current.questions, previous.questions) || current.status === 'closed') {
        throw new Error('설문이 변경되었어요. 다시 확인해 주세요.');
      }
    }

    if (isDemo) {
      const data = demoData();
      checkCurrent(data.survey);
      if (data.submitted.length) {
        throw new Error('첫 응답이 제출되어 질문을 수정할 수 없어요.');
      }
      const survey = starts ? next : { ...data.survey, ...(next.title ? { title: next.title } : {}), questions: next.questions, revision: next.revision };
      saveDemo({ ...data, survey, tally: starts ? emptyTally(next.revision) : data.tally });
      return;
    }

    await runAppTransaction(database(), async transaction => {
      const ref = surveyRef();
      const saved = await transaction.get(ref);
      checkCurrent(saved.exists() ? saved.data() as YearEndSurvey : defaultYearEndSurvey);
      let savedSurvey = next;
      if (starts) {
        const snapshots = await Promise.all(Object.keys(next.candidates).map(uid =>
          transaction.get(doc(database(), 'members', uid))));
        const members = snapshots.flatMap(snapshot => snapshot.exists() ? [{ ...snapshot.data(), id: snapshot.id } as Member] : []);
        savedSurvey = { ...next, ...surveyParticipants(members) };
        if (!savedSurvey.nomineeIds?.length) throw new Error('후보로 등록할 정회원이 없어요.');
      }
      const content = { questions: next.questions, ...(next.title ? { title: next.title } : {}) };
      if (textOnly) transaction.update(ref, content);
      else if (previous.status === 'open') transaction.update(ref, { ...content, revision: next.revision });
      else transaction.set(ref, savedSurvey);
      if (starts) {
        transaction.set(activeSurveysRef(), { ids: arrayUnion(id) }, { merge: true });
        for (const part of tallyParts) transaction.set(tallyRef(part), emptyTally(next.revision));
      }
    });
  }

  async function closeYearEndSurvey() {
    if (isDemo) {
      const data = demoData();
      if (data.survey.status !== 'open') throw new Error('진행 중인 설문을 찾을 수 없어요.');
      saveDemo({ ...data, survey: { ...data.survey, status: 'closed' } });
      return;
    }
    const batch = writeBatch(database());
    batch.update(surveyRef(), { status: 'closed' });
    batch.set(activeSurveysRef(), { ids: arrayRemove(id) }, { merge: true });
    for (const part of tallyParts) batch.delete(editProofRef(part));
    await batch.commit();
  }

  async function submitYearEndSurvey(survey: YearEndSurvey, uid: string, choices: string[], previous?: BrowserBallot): Promise<SurveyReceipt> {
    const nomineeIds = new Set(surveyNomineeIds(survey));
    if (survey.status !== 'open' || choices.length !== survey.questions.length || choices.some(id => !nomineeIds.has(id))) {
      throw new Error('각 문항의 멤버를 선택해 주세요.');
    }
    const ballot: BrowserBallot = {
      saveId: crypto.randomUUID(), revision: survey.revision, choices,
      tokens: previous?.tokens ?? choices.map(() => crypto.randomUUID()),
    };
    const receipt: SurveyReceipt = { submitted: true, saveId: ballot.saveId };
    // Persist before committing so a reload or an ambiguous response cannot lose the edit capability.
    rememberBallot(uid, ballot);

    if (isDemo) {
      const data = demoData();
      if (data.survey.status !== 'open' || data.survey.revision !== survey.revision || !Object.hasOwn(data.survey.candidates, uid)
        || (previous ? data.saveIds?.[uid] !== previous.saveId : data.submitted.includes(uid)))
        throw new Error('설문이 변경되었어요. 다시 확인해 주세요.');
      const counts = Object.fromEntries(choices.map((id, index) => {
        const key = surveyQuestionKey(index);
        const old = data.tally.counts[key] ?? {};
        const from = previous?.choices[index];
        if (from === id) return [key, old];
        const next = { ...old, [id]: { id, count: (old[id]?.count ?? 0) + 1 } };
        if (from) next[from] = { id: from, count: old[from].count - 1 };
        return [key, next];
      }));
      saveDemo({
        ...data, submitted: previous ? data.submitted : [...data.submitted, uid],
        saveIds: { ...data.saveIds, [uid]: ballot.saveId },
        tally: { revision: survey.revision, total: data.tally.total + (previous ? 0 : 1), counts },
      });
      if (previous) forgetBallot(uid, previous);
      return receipt;
    }

    try {
      if (previous) await replaceBallot(uid, previous, ballot, receipt);
      else await recordBallot(uid, ballot, receipt);
    } catch (error) {
      const confirmed = await getDocFromServer(participationRef(uid)).catch(() => null);
      if (confirmed?.data()?.saveId !== ballot.saveId) {
        if (confirmed) forgetBallot(uid, ballot);
        throw error;
      }
    }
    if (previous) forgetBallot(uid, previous);
    return receipt;
  }

  async function recordBallot(uid: string, ballot: BrowserBallot, receipt: SurveyReceipt) {
    const batch = writeBatch(database());
    batch.set(participationRef(uid), receipt);
    // Bound each rules evaluation while keeping all counters and the receipt in a single commit.
    for (const [partIndex, part] of tallyParts.entries()) {
      const offset = partIndex * questionsPerPart;
      // Array union does not return the current value in a Firestore commit response.
      const counts = Object.fromEntries(ballot.choices.slice(offset, offset + questionsPerPart).map((id, index) => [
        surveyQuestionKey(offset + index), { [id]: { id, tokens: arrayUnion(ballot.tokens[offset + index]) } },
      ]));
      batch.set(tallyRef(part), { revision: ballot.revision, total: increment(1), counts }, { merge: true });
    }
    await batch.commit();
  }

  async function replaceBallot(uid: string, previous: BrowserBallot, next: BrowserBallot, receipt: SurveyReceipt) {
    await runAppTransaction(database(), async transaction => {
      const ref = participationRef(uid);
      const saved = await transaction.get(ref);
      if (saved.data()?.saveId !== previous.saveId) throw new Error('설문 응답이 변경되었어요.');
      transaction.set(ref, receipt);
      for (const [partIndex, part] of tallyParts.entries()) {
        const offset = partIndex * questionsPerPart;
        const moves = next.choices.slice(offset, offset + questionsPerPart).flatMap((to, index) => {
          const position = offset + index;
          const from = previous.choices[position];
          return from === to ? [] : [{ question: surveyQuestionKey(position), from, to, token: previous.tokens[position] }];
        });
        if (moves.length === 0) continue;
        transaction.set(editProofRef(part), {
          at: serverTimestamp(),
          moves: Object.fromEntries(moves.map(({ question, ...move }) => [question, move])),
        });
        // Neither array transform discloses the server-side contents in the commit response.
        const counts = Object.fromEntries(moves.map(({ question, from, to, token }) => [
          question, { [from]: { id: from, tokens: arrayRemove(token) }, [to]: { id: to, tokens: arrayUnion(token) } },
        ]));
        transaction.set(tallyRef(part), { counts }, { merge: true });
      }
    });
  }

  function updateDemoNominee(member: Member) {
    const data = demoData();
    const nomineeIds = updatedSurveyNominees(data.survey, member);
    if (nomineeIds) saveDemo({ ...data, survey: { ...data.survey, nomineeIds } });
  }

  return {
    getBrowserBallot, watchYearEndSurvey, watchOwnSubmission, watchSubmittedMembers, readSurveyTally,
    saveYearEndSurvey, closeYearEndSurvey, submitYearEndSurvey, updateDemoNominee,
  };
}
