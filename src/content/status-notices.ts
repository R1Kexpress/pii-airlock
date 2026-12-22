import type { AirlockErrorCode } from '../protocol/errors';
import type { AirlockStatusEvent } from '../protocol/events';
import type { NoticeRequest } from './turn-controller';

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * Maps status events to short, non-blocking notices. Static strings and counts only. Error
 * events are deliberately not mapped: the turn controller raises explicit dialogs and notices
 * for them, and a second toast would only repeat it.
 */
export function describeStatusEvent(event: AirlockStatusEvent): NoticeRequest | undefined {
  switch (event.kind) {
    case 'degraded':
      switch (event.reason) {
        case 'model-timeout':
          return { level: 'warn', text: 'Checked with pattern matching only: the AI check timed out.' };
        case 'model-unavailable':
          return { level: 'warn', text: 'Checked with pattern matching only: the AI check is unavailable.' };
        case 'model-failed':
          return { level: 'warn', text: 'Checked with pattern matching only: the AI check failed.' };
        case 'worker-unreachable':
          return {
            level: 'warn',
            text: 'Checked with pattern matching only: the Airlock background service did not answer.',
          };
      }
      return undefined;
    case 'bypassed':
      if (event.reason === 'nothing-detected') {
        return { level: 'info', text: 'No sensitive data found.' };
      }
      if (event.reason === 'user-allowed-all' || event.reason === 'user-sent-original') {
        return { level: 'warn', text: 'Sent without protection, as you chose.' };
      }
      return undefined;
    case 'protected':
      return {
        level: 'info',
        text: `Protected ${plural(event.replaced, 'value', 'values')} before sending.`,
      };
    case 'restored':
      return event.tokensRestored > 0
        ? { level: 'info', text: `Restored ${plural(event.tokensRestored, 'value', 'values')} in the reply.` }
        : undefined;
    default:
      return undefined;
  }
}

/** Explanation shown in the "could not check this prompt" dialog. Static text per code. */
export function describeUncheckedCode(code: AirlockErrorCode): string {
  switch (code) {
    case 'input-write-failed':
      return 'Airlock could not write the protected text into the message box.';
    case 'input-read-failed':
    case 'input-not-found':
      return 'Airlock could not read your prompt from the message box.';
    case 'detection-failed':
    case 'bad-response':
      return 'Airlock could not check this prompt for sensitive data.';
    default:
      return 'Airlock ran into an unexpected problem while checking this prompt.';
  }
}
