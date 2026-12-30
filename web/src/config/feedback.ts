/**
 * The feedback form's words and where it posts. See `feedback/feedback.ts`.
 * The copy is the same in every Pease Studio tool.
 */
import type { FeedbackTool } from '../feedback/feedback';

export const FEEDBACK_TOOL: FeedbackTool = {
  name: 'Psychrometric Studio',
  repo: 'patpease/psychrometric-studio',
};

/** The studio's public address, as every footer on peasestudio.com carries it. */
export const FEEDBACK_EMAIL = 'peasestudio@gmail.com';

export const FEEDBACK_COPY = {
  button: 'Feedback',
  title: 'Send feedback',
  kind: 'What is it about?',
  text: 'Your feedback',
  placeholder: 'What happened, and what did you expect?',
  privacy:
    'Posted publicly on GitHub with the tool version, your unit system, your browser type and your window size. Your project is not sent. Leave out names and confidential details.',
  send: 'Send',
  sending: 'Sending…',
  cancel: 'Cancel',
  close: 'Close',
  empty: 'Write a few words first.',
  failed: 'The message did not send. Your words are still here. Two other ways to send them:',
  openIssue: 'Open it as a GitHub issue',
  email: 'Send it by email',
  thanks: 'Thank you',
  posted: 'Your feedback was posted.',
  follow: 'Follow it on GitHub',
} as const;
