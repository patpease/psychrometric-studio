/**
 * The Feedback button and its form. The same file in every Pease Studio tool;
 * what differs is in `config/feedback.ts` and the `--fb-*` colours in
 * styles.css.
 *
 * A native <dialog>, so the focus trap, Escape and the return of focus to the
 * button are the browser's. The form says before anything is sent that the
 * message will be public and what goes with it.
 */
import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';

import { FEEDBACK_COPY as COPY, FEEDBACK_EMAIL, FEEDBACK_TOOL } from '../config/feedback';
import { emailLink, FEEDBACK_PATH, issueLink, KINDS, MAX_TEXT } from '../feedback/feedback';
import type { Feedback, Kind } from '../feedback/feedback';

/** Closing the form by accident, or a failed send, keeps what was typed. */
let draft: { kind: Kind; text: string } = { kind: 'problem', text: '' };

interface FeedbackProps {
  /** The version and unit system, sent with the message. */
  context: string;
}

export function FeedbackButton({ context, className = 'fb-open' }: FeedbackProps & { className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {COPY.button}
      </button>
      {open && <FeedbackForm context={context} onClose={() => setOpen(false)} />}
    </>
  );
}

function FeedbackForm({ context, onClose }: FeedbackProps & { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [kind, setKind] = useState<Kind>(draft.kind);
  const [text, setText] = useState(draft.text);
  const [website, setWebsite] = useState('');
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState('');
  const [failed, setFailed] = useState<Feedback | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  const close = () => dialog.current?.close();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (sending) return;
    setFailed(null);
    if (!text.trim()) return setProblem(COPY.empty);
    const feedback: Feedback = {
      kind,
      text: text.trim(),
      context,
      device: `${navigator.userAgent} (${window.innerWidth} x ${window.innerHeight})`,
    };
    setSending(true);
    setProblem('');
    try {
      const response = await fetch(FEEDBACK_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...feedback, website }),
      });
      const answer = (await response.json()) as { url?: string; message?: string };
      if (response.ok && answer.url) {
        draft = { kind: 'problem', text: '' };
        setSent(answer.url);
      } else if (response.status === 429 && answer.message) {
        setProblem(answer.message);
      } else {
        throw new Error('not sent');
      }
    } catch {
      setProblem(COPY.failed);
      setFailed(feedback);
    } finally {
      setSending(false);
    }
  };

  return (
    <dialog ref={dialog} className="fb-dialog" aria-labelledby={`${id}-title`} onClose={onClose}>
      {sent ? (
        <div className="fb-body">
          <h2 id={`${id}-title`}>{COPY.thanks}</h2>
          <p role="status">
            {COPY.posted}{' '}
            <a href={sent} target="_blank" rel="noopener noreferrer">
              {COPY.follow}
            </a>
          </p>
          <div className="fb-actions">
            <button type="button" className="fb-button fb-button--primary" onClick={close}>
              {COPY.close}
            </button>
          </div>
        </div>
      ) : (
        <form className="fb-body" onSubmit={(event) => void submit(event)}>
          <h2 id={`${id}-title`}>{COPY.title}</h2>
          <label className="fb-field">
            <span>{COPY.kind}</span>
            <select
              value={kind}
              onChange={(event) => {
                draft.kind = event.target.value as Kind;
                setKind(draft.kind);
              }}
            >
              {Object.entries(KINDS).map(([key, { label }]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="fb-field">
            <span>{COPY.text}</span>
            <textarea
              rows={6}
              maxLength={MAX_TEXT}
              value={text}
              placeholder={COPY.placeholder}
              onChange={(event) => {
                draft.text = event.target.value;
                setText(draft.text);
              }}
            />
          </label>
          <label className="fb-trap" aria-hidden="true">
            Website
            <input tabIndex={-1} autoComplete="off" value={website} onChange={(event) => setWebsite(event.target.value)} />
          </label>
          <p className="fb-note">{COPY.privacy}</p>
          {problem && (
            <div className="fb-problem" role="alert">
              <p>{problem}</p>
              {failed && (
                <p>
                  <a href={issueLink(failed, FEEDBACK_TOOL)} target="_blank" rel="noopener noreferrer">
                    {COPY.openIssue}
                  </a>
                  {' · '}
                  <a href={emailLink(failed, FEEDBACK_TOOL, FEEDBACK_EMAIL)}>{COPY.email}</a>
                </p>
              )}
            </div>
          )}
          <div className="fb-actions">
            <button type="button" className="fb-button" onClick={close}>
              {COPY.cancel}
            </button>
            <button type="submit" className="fb-button fb-button--primary" disabled={sending}>
              {sending ? COPY.sending : COPY.send}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}
