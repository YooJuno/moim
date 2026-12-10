import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Check, ChevronDown, ChevronLeft, ChevronRight, ClipboardList, LockKeyhole, Pencil, Share2, Square, Trash2 } from 'lucide-react';
import { ActionMenu } from '../components/ActionMenu';
import { InviteShare } from '../components/InviteShare';
import { Button, IconButton, Modal, useToast } from '../components/ui';
import { useI18n } from '../lib/preferences';
import { useApp } from '../lib/store';
import { deleteDraftSurvey, readSurveyCandidates, surveyData } from '../lib/year-end-survey-data';
import type { BrowserBallot, SurveyReceipt } from '../lib/year-end-survey-data';
import { canonicalSurveyCandidate, isSurveyNominee, MIN_SURVEY_RESULTS, rankedSurveyVotes, sameSurveyQuestions, surveyNomineeIds, surveyQuestionKey, YEAR_END_OFFICIAL_SURVEY_ID } from '../lib/year-end-survey';
import type { SurveyQuestion, SurveyTally, YearEndSurvey as Survey } from '../lib/year-end-survey';
import { SurveyQuestionEditor } from './SurveyQuestionEditor';
import './year-end-survey.css';

export function YearEndSurvey({ id }: { id: string }) {
  const { t } = useI18n();
  const app = useApp();
  const navigate = useNavigate();
  const data = useMemo(() => surveyData(id), [id]);
  const isYearEnd = id === YEAR_END_OFFICIAL_SURVEY_ID;
  const toast = useToast();
  const userId = app.user?.id;
  const canParticipate = app.canParticipate;
  const [survey, setSurvey] = useState<Survey | null>(null);
  const [submitted, setSubmitted] = useState<string[] | null>(null);
  const [ownSubmission, setOwnSubmission] = useState<{ uid: string; receipt: SurveyReceipt | null } | null>(null);
  const [editingBallot, setEditingBallot] = useState<string | null>(null);
  const [editing, setEditing] = useState<Survey | null>(null);
  const [sharing, setSharing] = useState(false);
  const [closing, setClosing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  const eligible = canParticipate && !!userId && !!survey && Object.hasOwn(survey.candidates, userId)
    && canonicalSurveyCandidate(survey, userId) === userId;
  const live = survey?.status === 'open';
  const locked = survey?.status === 'closed';
  const responsesStarted = !!submitted?.length;
  const canEdit = app.isAdmin && (survey?.status === 'draft' || (live && submitted?.length === 0));
  const editingCurrent = !!editing && !!survey && editing.status === survey.status
    && editing.revision === survey.revision && editing.title === survey.title && sameSurveyQuestions(editing.questions, survey.questions);
  const viewingParticipation = app.isAdmin && (live || locked);

  useEffect(() => data.watchYearEndSurvey(setSurvey, () => setError(true)), [data]);
  useEffect(() => {
    if (!viewingParticipation) return;
    return data.watchSubmittedMembers(setSubmitted, () => setError(true));
  }, [data, viewingParticipation]);
  useEffect(() => {
    if (!userId || !canParticipate) return;
    return data.watchOwnSubmission(userId, receipt => setOwnSubmission({ uid: userId, receipt }), () => setError(true));
  }, [data, canParticipate, userId]);

  async function save(questions: SurveyQuestion[], { start = false, changesList = false, title }: { start?: boolean; changesList?: boolean; title?: string } = {}) {
    const previous = start ? survey : editing;
    if (!canEdit || !previous || busy) return;
    if (start ? previous.status !== 'draft' : !editingCurrent) return;
    setBusy(true);
    try {
      const participants = start ? await readSurveyCandidates(app.members) : null;
      if (participants && participants.nomineeIds.length === 0) {
        toast('후보로 등록할 정회원이 없어요.', 'error');
        return;
      }
      // Text changes keep the ballot revision so existing responses and in-progress selections still match.
      const revision = previous.status === 'open' && !changesList ? previous.revision : previous.revision + 1;
      await data.saveYearEndSurvey(previous, {
        ...previous, ...participants, ...(title ? { title } : {}), status: start ? 'open' : previous.status, revision, questions,
      });
      setEditing(null);
      toast(start ? '설문을 열었어요.' : '질문을 저장했어요.');
    } catch {
      toast('질문을 저장할 수 없어요. 설문 상태를 확인해 주세요.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function close() {
    if (busy) return;
    setBusy(true);
    try {
      await data.closeYearEndSurvey();
      setClosing(false);
      toast('설문을 마감했어요.');
    } catch {
      toast('설문을 마감할 수 없어요. 다시 시도해 주세요.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function removeDraft() {
    if (busy || !app.isAdmin || survey?.status !== 'draft') return;
    setBusy(true);
    try {
      await deleteDraftSurvey(id);
      navigate('/board?category=notice', { replace: true });
    } catch {
      toast('설문을 삭제할 수 없어요.', 'error');
      setBusy(false);
    }
  }

  const title = isYearEnd ? t('2026 연말 설문') : survey?.title ?? t('익명 설문');
  const candidates = Object.entries(survey?.candidates ?? {}).sort((a, b) => a[1].localeCompare(b[1], 'ko'));
  const nomineeIds = new Set(survey ? surveyNomineeIds(survey) : []);
  const nominees = candidates.filter(([id]) => nomineeIds.has(id));
  const testCandidates: [string, string][] = survey?.status === 'draft' && canParticipate ? app.members
    .filter(isSurveyNominee)
    .map((member): [string, string] => [member.id, member.name])
    .sort((a, b) => a[1].localeCompare(b[1], 'ko')) : [];
  const submittedIds = new Set(survey ? submitted?.map(id => canonicalSurveyCandidate(survey, id)) : []);
  const missing = survey && submitted && candidates.filter(([id]) =>
    canonicalSurveyCandidate(survey, id) === id && !submittedIds.has(id));
  const ownReceipt = ownSubmission?.uid === userId ? ownSubmission?.receipt : undefined;
  const ballot = survey && live && eligible && userId && ownReceipt ? data.getBrowserBallot(userId, survey, ownReceipt) : null;
  const previous = ballot?.saveId === editingBallot ? ballot : null;
  const share = { label: t('설문 공유'), icon: Share2, onSelect: () => setSharing(true) };
  const actions = !error && app.isAdmin && survey ? [
    ...(canEdit ? [{ label: t('질문 편집'), icon: Pencil, onSelect: () => setEditing(survey) }] : []),
    ...(!isYearEnd && survey.status === 'draft' ? [{ label: t('설문 삭제'), icon: Trash2, danger: true, onSelect: () => setDeleting(true) }] : []),
    ...(live ? [share, { label: t('설문 마감'), icon: Square, danger: true, onSelect: () => setClosing(true) }] : []),
  ] : [];

  return <div className="page survey-page">
    <Link to="/board?category=notice" className="survey-back"><ChevronLeft size={17} aria-hidden="true"/>{t('공지사항')}</Link>
    <article className="card survey-paper" aria-labelledby="year-end-title">
      <header className="survey-title-row">
        <div>
          <h1 id="year-end-title">{title}</h1>
          <p><LockKeyhole size={13} aria-hidden="true"/>{t('익명 설문')}
            {survey?.status === 'draft' && <span>· {t('테스트')}</span>}</p>
        </div>
        <div className="survey-heading-actions">
          {!error && app.isAdmin && survey?.status === 'draft' && <Button size="sm" variant="secondary"
            className="survey-start" loading={busy} onClick={() => void save(survey.questions, { start: true })}>
            {t('투표 시작')}
          </Button>}
          {actions.length > 0 ? <ActionMenu label={t('설문 관리')} actions={actions} disabled={busy}/>
            : live && canParticipate && <IconButton label={share.label} icon={Share2} onClick={share.onSelect}/>}
        </div>
      </header>
      {error ? <p className="survey-feedback" role="alert">{t('설문을 불러오지 못했어요. 새로고침해 주세요.')}</p>
        : !survey ? <p className="survey-feedback" role="status">{t('불러오는 중')}</p>
        : survey.status === 'draft' ? <section aria-label={t('설문 질문')}>
            {userId && testCandidates.length > 0
              ? <SurveyForm submitBallot={data.submitYearEndSurvey} key={`test:${survey.revision}`} survey={survey} candidates={testCandidates} userId={userId} preview/>
              : <ol className="survey-questions">{survey.questions.map((question, index) => <li className="survey-question" key={index}>
                <SurveyQuestionHeading question={question} index={index}/>
              </li>)}</ol>}
          </section>
        : locked ? <p className="survey-feedback">{t('설문이 마감됐어요.')}</p>
        : eligible && userId && (ownReceipt === null || previous)
          ? <SurveyForm submitBallot={data.submitYearEndSurvey} key={`${userId}:${survey.revision}:${previous?.saveId ?? 'new'}`} survey={survey} candidates={nominees} userId={userId}
              previous={previous ?? undefined} onCancel={() => setEditingBallot(null)}
              onSubmitted={receipt => { setOwnSubmission({ uid: userId, receipt }); setEditingBallot(null); }}/>
        : ownReceipt ? <div className="survey-receipt">
            <p className="survey-feedback survey-success" role="status"><Check size={19} aria-hidden="true"/>{t('응답을 제출했어요.')}</p>
            {ballot ? <Button size="sm" variant="secondary" icon={Pencil} onClick={() => setEditingBallot(ballot.saveId)}>{t('응답 수정')}</Button>
              : <small>{t(ownReceipt.saveId ? '제출한 브라우저에서 응답을 수정할 수 있어요.' : '이전에 제출한 익명 응답은 수정할 수 없어요.')}</small>}
          </div>
          : <p className="survey-feedback" role="status">{t(eligible ? '불러오는 중' : '설문 시작 당시 승인된 멤버만 참여할 수 있어요.')}</p>}
    </article>

    {!error && survey && <>
      {viewingParticipation && missing && <section className="card survey-admin" aria-label={t('미응답자')}>
        <details className="survey-missing">
          <summary>{t('미응답자')} <span>{missing.length}</span><ChevronRight size={16} aria-hidden="true"/></summary>
          {missing.length > 0
            ? <ul>{missing.map(([id, name]) => <li key={id}>{name}</li>)}</ul>
            : <p>{t('모두 응답했어요.')}</p>}
        </details>
      </section>}
      {locked && app.isAdmin && submitted && <SurveyResults readTally={data.readSurveyTally} survey={survey} total={submitted.length}/>}

      {app.isAdmin && editing && <SurveyQuestionEditor questions={editing.questions} documentTitle={isYearEnd ? undefined : editing.title} busy={busy}
        canSave={canEdit && editingCurrent} responsesStarted={responsesStarted}
        onSave={(questions, changesList, title) => void save(questions, { changesList, title })} onClose={() => setEditing(null)}/>}
      {sharing && live && <InviteShare survey={{ id, title }} onClose={() => setSharing(false)}/>}
      {deleting && survey.status === 'draft' && <Modal title={t('설문을 삭제할까요?')} busy={busy} onClose={() => setDeleting(false)}
        footer={<Button variant="danger" icon={Trash2} loading={busy} onClick={() => void removeDraft()}>{t('삭제')}</Button>}/>}
      {closing && live && <Modal title={t('설문을 마감할까요?')} busy={busy} onClose={() => setClosing(false)}
        footer={<><Button variant="secondary" disabled={busy} onClick={() => setClosing(false)}>{t('취소')}</Button>
          <Button variant="danger" icon={Square} loading={busy} onClick={() => void close()}>{t('마감')}</Button></>}>
        <p className="muted">{t('마감한 설문은 다시 열 수 없어요.')}</p>
      </Modal>}
    </>}
  </div>;
}

function SurveyQuestionHeading({ question, index }: { question: SurveyQuestion; index: number }) {
  return <>
    <h2 id={`survey-title-${index}`}><span aria-hidden="true">{index + 1}.</span>{question.title}</h2>
    <p id={`survey-prompt-${index}`}>{question.prompt}</p>
  </>;
}

function SurveyForm({ submitBallot, survey, candidates, userId, previous, onSubmitted, onCancel, preview = false }: {
  submitBallot: ReturnType<typeof surveyData>['submitYearEndSurvey'];
  survey: Survey; candidates: [string, string][]; userId: string; previous?: BrowserBallot; preview?: boolean;
  onSubmitted?: (receipt: SurveyReceipt) => void; onCancel?: () => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const [selection, setChoices] = useState(() => previous?.choices ?? survey.questions.map(() => ''));
  const candidateNames = new Map(candidates);
  const choices = selection.map(id => canonicalSurveyCandidate(survey, id)).map(id => candidateNames.has(id) ? id : '');
  const [picking, setPicking] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const answered = choices.filter(Boolean).length;
  const canSave = answered === choices.length && (!previous || choices.some((id, index) => id !== previous.choices[index]));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !canSave) return;
    if (preview) {
      setChoices(survey.questions.map(() => ''));
      return;
    }
    setBusy(true);
    try {
      const receipt = await submitBallot(survey, userId, choices, previous);
      if (previous) toast('수정한 응답을 저장했어요.');
      onSubmitted?.(receipt);
    } catch {
      toast('응답을 제출할 수 없어요. 설문 상태를 확인해 주세요.', 'error');
    } finally {
      setBusy(false);
    }
  }

  return <>
    <form onSubmit={event => void submit(event)}>
      <ol className="survey-questions">{survey.questions.map((question, index) => {
        const selected = candidateNames.get(choices[index]);
        return <li className="survey-question" key={index}>
          <SurveyQuestionHeading question={question} index={index}/>
          <button type="button" className={`survey-choice${selected ? ' is-selected' : ''}`}
            aria-haspopup="dialog" aria-expanded={picking === index}
            aria-labelledby={`survey-title-${index} survey-choice-${index}`}
            aria-describedby={`survey-prompt-${index}`} disabled={busy} onClick={() => setPicking(index)}>
            <span id={`survey-choice-${index}`}>{selected ?? t(previous?.choices[index] ? '다시 선택' : '멤버 선택')}</span>
            {selected ? <Check size={15} aria-hidden="true"/> : <ChevronDown size={15} aria-hidden="true"/>}
          </button>
        </li>;
      })}</ol>
      <div className="survey-submit">
        <span role="status">{t('{0}/{1} 응답', { '0': answered, '1': choices.length })}</span>
        {previous && <Button variant="secondary" disabled={busy} onClick={onCancel}>{t('취소')}</Button>}
        <Button type="submit" disabled={!canSave} loading={busy}>{t(preview ? '테스트 제출' : previous ? '변경 저장' : '제출')}</Button>
      </div>
    </form>
    {picking !== null && <Modal className="survey-picker" title={survey.questions[picking].title} onClose={() => setPicking(null)}>
      <div className="survey-picker-list" role="group" aria-label={t('멤버 선택')}>
        {candidates.map(([id, name]) => <button type="button" key={id} aria-pressed={choices[picking] === id} onClick={() => {
          setChoices(current => current.map((choice, position) => position === picking ? id : choice));
          setPicking(null);
        }}><span>{name}</span>{choices[picking] === id && <Check size={17} aria-hidden="true"/>}</button>)}
      </div>
    </Modal>}
  </>;
}

function SurveyResults({ readTally, survey, total }: { readTally: ReturnType<typeof surveyData>['readSurveyTally']; survey: Survey; total: number }) {
  const { t } = useI18n();
  const [result, setResult] = useState<SurveyTally | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (total < MIN_SURVEY_RESULTS) return;
    let current = true;
    void readTally().then(value => { if (current) setResult(value); }, () => { if (current) setError(true); });
    return () => { current = false; };
  }, [readTally, total]);

  return <section className="card survey-admin" aria-label={t('설문 결과')}>
    <h2><ClipboardList size={17} aria-hidden="true"/>{t('설문 결과')}</h2>
    {total < MIN_SURVEY_RESULTS ? <p>{t('응답이 3명 이상일 때 집계를 볼 수 있어요.')}</p>
      : error ? <p role="alert">{t('집계를 불러오지 못했어요.')}</p>
      : !result ? <p role="status">{t('불러오는 중')}</p>
      : <div className="survey-results">{survey.questions.map((question, index) => {
        const votes = rankedSurveyVotes(survey, result.counts[surveyQuestionKey(index)] ?? {});
        return <details key={index}>
          <summary>{question.title}<ChevronRight size={16} aria-hidden="true"/></summary>
          <ol>{votes.map(({ id, count }) => <li key={id}><span>{survey.candidates[id]}</span><strong>{t('{0}표', { '0': count })}</strong></li>)}</ol>
        </details>;
      })}</div>}
  </section>;
}
