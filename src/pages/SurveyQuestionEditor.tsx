import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import { GripVertical, Plus, Save, Trash2 } from 'lucide-react';
import { Button, Field, IconButton, Modal } from '../components/ui';
import { useDraftClose } from '../components/useDraftClose';
import { useI18n } from '../lib/preferences';
import { uid } from '../lib/utils';
import { MAX_SURVEY_QUESTIONS, sameSurveyQuestions } from '../lib/year-end-survey';
import type { SurveyQuestion } from '../lib/year-end-survey';

interface DragSession {
  key: string;
  pointerId: number;
  handle: HTMLButtonElement;
  scroll: HTMLElement;
  startY: number;
  y: number;
  origin: number;
  target: number | null;
  frame: number;
}
interface DropGuide { key: string; before?: string; atEnd: boolean }

export function SurveyQuestionEditor({ questions, busy, canSave, responsesStarted, documentTitle, creating, onSave, onClose }: {
  questions: SurveyQuestion[]; busy: boolean; canSave: boolean; responsesStarted?: boolean;
  documentTitle?: string; creating?: boolean;
  onSave: (questions: SurveyQuestion[], changesList: boolean, title?: string) => void; onClose: () => void;
}) {
  const { t } = useI18n();
  const formId = useId();
  const keyboardHintId = useId();
  const [draft, setDraft] = useState(() => questions.map((question, index) => ({ ...question, key: `question-${index}` })));
  const [title, setTitle] = useState(documentTitle ?? '');
  const [guide, setGuide] = useState<DropGuide | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const rows = useRef<HTMLOListElement>(null);
  const drag = useRef<DragSession | null>(null);
  const focus = useRef<{key: string; target: 'input' | '.survey-editor-grip'} | null>(null);
  const edited = draft.map(({ title, prompt }) => ({ title: title.trim(), prompt: prompt.trim() }));
  const changesList = draft.length !== questions.length || draft.some((row, index) => row.key !== `question-${index}`);
  const dirty = changesList || !sameSurveyQuestions(edited, questions) || title.trim() !== (documentTitle ?? '');
  const editable = canSave && !busy;
  const saveEnabled = editable && !guide && dirty && (documentTitle === undefined || title.trim())
    && edited.every(row => row.title && row.prompt);
  const close = useDraftClose(dirty, busy, onClose);

  useLayoutEffect(() => {
    const pending = focus.current;
    if (!pending) return;
    focus.current = null;
    const row = Array.from(rows.current?.children ?? []).find(node =>
      node instanceof HTMLElement && node.dataset.questionKey === pending.key);
    const field = row?.querySelector<HTMLElement>(pending.target);
    field?.focus({ preventScroll: true });
    field?.scrollIntoView({ block: 'nearest' });
  }, [draft]);

  useEffect(() => () => {
    if (drag.current) cancelAnimationFrame(drag.current.frame);
    drag.current = null;
  }, []);

  useLayoutEffect(() => {
    if (!editable) stopDrag();
  }, [editable]);

  function change(key: string, field: 'title' | 'prompt', value: string) {
    setDraft(current => current.map(row => row.key === key ? { ...row, [field]: value } : row));
  }

  function move(key: string, from: number, to: number, keyboard = false) {
    if (from === to || to < 0 || to >= draft.length) return;
    if (keyboard) focus.current = { key, target: '.survey-editor-grip' };
    setDraft(current => {
      const question = current.find(row => row.key === key);
      if (!question) return current;
      const next = current.filter(row => row.key !== key);
      next.splice(to, 0, question);
      return next;
    });
    setAnnouncement(t('질문을 {0}번으로 옮겼어요.', { '0': to + 1 }));
  }

  function startDrag(event: PointerEvent<HTMLButtonElement>, key: string, index: number) {
    if (!editable || drag.current || !event.isPrimary || event.button !== 0) return;
    const handle = event.currentTarget;
    const scroll = handle.closest<HTMLElement>('.modal-body');
    if (!scroll) return;
    handle.setPointerCapture(event.pointerId);
    drag.current = { key, pointerId: event.pointerId, handle, scroll, origin: index,
      startY: event.clientY, y: event.clientY, target: null, frame: 0 };
  }

  function updateDrop(session: DragSession) {
    const peers = Array.from(rows.current?.children ?? []).filter((row): row is HTMLElement =>
      row instanceof HTMLElement && !!row.dataset.questionKey && row.dataset.questionKey !== session.key);
    const next = peers.findIndex(row => {
      const bounds = row.getBoundingClientRect();
      return session.y < bounds.top + bounds.height / 2;
    });
    const target = next < 0 ? peers.length : next;
    if (session.target === target) return;
    session.target = target;
    setGuide({ key: session.key,
      before: target !== session.origin && next >= 0 ? peers[next].dataset.questionKey : undefined,
      atEnd: target !== session.origin && next < 0 });
  }

  function scrollAtEdge() {
    const session = drag.current;
    if (!session) return;
    const bounds = session.scroll.getBoundingClientRect();
    const edge = 48;
    const above = Math.max(0, bounds.top + edge - session.y);
    const below = Math.max(0, session.y - (bounds.bottom - edge));
    if (above || below) {
      const before = session.scroll.scrollTop;
      session.scroll.scrollTop += Math.max(-16, Math.min(16, (below - above) / 3));
      if (session.scroll.scrollTop !== before) updateDrop(session);
    }
    session.frame = requestAnimationFrame(scrollAtEdge);
  }

  function trackDrag(event: PointerEvent<HTMLButtonElement>) {
    const session = drag.current;
    if (!session || session.pointerId !== event.pointerId) return;
    session.y = event.clientY;
    if (session.target === null && Math.abs(session.y - session.startY) < 5) return;
    if (session.target === null) session.frame = requestAnimationFrame(scrollAtEdge);
    updateDrop(session);
  }

  function stopDrag() {
    const session = drag.current;
    if (!session) return;
    drag.current = null;
    cancelAnimationFrame(session.frame);
    if (session.handle.hasPointerCapture(session.pointerId)) session.handle.releasePointerCapture(session.pointerId);
    setGuide(null);
  }

  function dropQuestion(event: PointerEvent<HTMLButtonElement>) {
    const session = drag.current;
    if (!session || session.pointerId !== event.pointerId) return;
    if (session.target !== null && editable) {
      session.y = event.clientY;
      updateDrop(session);
      move(session.key, session.origin, session.target);
    }
    stopDrag();
  }

  function moveWithKeyboard(event: KeyboardEvent<HTMLButtonElement>, key: string, index: number) {
    if (!editable || drag.current || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    event.preventDefault();
    move(key, index, index + (event.key === 'ArrowUp' ? -1 : 1), true);
  }

  return <><Modal title={t(creating ? '설문 만들기' : '질문 편집')} className="survey-editor-dialog" busy={busy}
    onClose={() => drag.current ? stopDrag() : close.close()} footer={
      <div className="survey-editor-actions">
        <Button size="sm" variant="secondary" icon={Plus} disabled={!editable || !!guide || draft.length >= MAX_SURVEY_QUESTIONS}
          onClick={() => {
            const key = uid();
            focus.current = { key, target: 'input' };
            setDraft(current => [...current, { key, title: '', prompt: '' }]);
          }}>{t('질문 추가')}</Button>
        <Button type="submit" form={formId} iconOnly icon={Save} loading={busy} disabled={!saveEnabled}>{t('저장')}</Button>
      </div>
    }>
    <form id={formId} className="survey-editor" onSubmit={event => {
      event.preventDefault();
      if (saveEnabled) onSave(edited, changesList, documentTitle === undefined ? undefined : title.trim());
    }}>
      {documentTitle !== undefined && <Field label={t('설문 제목')} required><input value={title} onChange={event => setTitle(event.target.value)}
        maxLength={100} disabled={!editable} required autoFocus={creating}/></Field>}
      <span id={keyboardHintId} className="sr-only">{t('위아래 방향키로 순서를 바꿀 수 있어요.')}</span>
      <span className="sr-only" role="status">{announcement}</span>
      <ol ref={rows} role="list" className="survey-editor-list" data-drop-last={guide?.atEnd || undefined}>
        {draft.map((row, index) => <li key={row.key} data-question-key={row.key} data-dragging={guide?.key === row.key || undefined}
          data-drop-before={guide?.before === row.key || undefined}>
          <fieldset>
            <legend className="sr-only">{t('질문 {0}', { '0': index + 1 })}</legend>
            <button type="button" className="survey-editor-grip" aria-label={t('질문 {0} 순서 이동', { '0': index + 1 })}
              aria-describedby={keyboardHintId} aria-keyshortcuts="ArrowUp ArrowDown" disabled={!editable || draft.length < 2}
              onPointerDown={event => startDrag(event, row.key, index)} onPointerMove={trackDrag}
              onPointerUp={dropQuestion} onLostPointerCapture={stopDrag} onPointerCancel={stopDrag}
              onKeyDown={event => moveWithKeyboard(event, row.key, index)}>
              <GripVertical size={17} aria-hidden="true"/><span aria-hidden="true">{index + 1}</span>
            </button>
            <div className="survey-editor-fields">
              <input aria-label={t('제목')} placeholder={t('제목')} maxLength={40} required value={row.title} disabled={!editable || !!guide}
                onChange={event => change(row.key, 'title', event.target.value)}/>
              <div className="survey-editor-prompt" data-value={row.prompt}>
                <textarea aria-label={t('질문')} placeholder={t('질문')} maxLength={200} required rows={1} value={row.prompt}
                  disabled={!editable || !!guide} onChange={event => change(row.key, 'prompt', event.target.value)}/>
              </div>
            </div>
            <IconButton label={t('질문 {0} 삭제', { '0': index + 1 })} icon={Trash2} disabled={!editable || !!guide || draft.length === 1}
              onClick={() => setDraft(current => current.filter(item => item.key !== row.key))}/>
          </fieldset>
        </li>)}
      </ol>
      {!canSave && <p className="muted" role="status">{t(responsesStarted
        ? '공식 응답이 들어와 질문을 수정할 수 없어요.'
        : '설문이 변경되었어요. 편집을 닫고 다시 열어 주세요.')}</p>}
    </form>
  </Modal>{close.confirmation}</>;
}
