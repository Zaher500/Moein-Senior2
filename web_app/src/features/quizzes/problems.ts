import type { ApiError } from '../../shared/api/errors';

// Why a quiz could not be made. The Quiz service says it with `error_code`, the gateway (which checks an
// uploaded file, for viruses too) with `reason`. Each becomes one of our own short texts (quiz.problems.*);
// an unknown one gets the general text. What they say themselves is never shown.

export type ProblemKey = 'generation' | 'timedOut' | 'noText' | 'unreadable' | 'fileType' | 'oldFile' | 'fileSize' | 'emptyFile' | 'lectureFile' | 'busy' | 'unsafe' | 'scanSlow' | 'scanOff' | 'failed';

/** Quiz_Generator_service/quiz/services/generation_errors.py */
const SERVICE: Record<string, ProblemKey> = {
  generation_failed: 'generation',
  timed_out: 'timedOut',
  no_text_found: 'noText',
  extraction_failed: 'unreadable',
  unsupported_file: 'fileType',
  course_unavailable: 'lectureFile',
  queue_unavailable: 'busy',
};
/** api_gateway/gateway/middleware: file_validation.py and antivirus.py. Still being discussed with their author. */
const GATEWAY: Record<string, ProblemKey> = {
  EMPTY_FILE: 'emptyFile',
  FILE_TOO_LARGE: 'fileSize',
  INVALID_FILE_TYPE: 'fileType',
  MALICIOUS_FILE: 'unsafe',
  SUSPICIOUS_FILE: 'unsafe',
  ANTIVIRUS_TIMEOUT: 'scanSlow',
  ANTIVIRUS_UNAVAILABLE: 'scanOff',
};

const known = (table: Record<string, ProblemKey>, code: unknown) => (typeof code === 'string' && Object.hasOwn(table, code) ? table[code] : undefined);

/** The reason of a FAILED quiz. */
export const failureOf = (code: string | null | undefined): ProblemKey => known(SERVICE, code) ?? 'generation';

/** Trying the same again can't help. */
export const isFinal = (problem: string) => ['noText', 'unreadable', 'fileType', 'fileSize', 'emptyFile', 'unsafe'].includes(problem);

/**
 * The reason in a refusal: nothing is being made. Null when it is no refusal: no answer, or the gateway's own
 * "no answer in time" (a 500 without `success` or `reason`), after which the service may still make the quiz.
 */
export function refusalOf({ status, body }: ApiError): ProblemKey | null {
  const { success, reason, data } = (body ?? {}) as { success?: unknown; reason?: unknown; data?: { error_code?: unknown } | null };
  if (typeof reason === 'string') return known(GATEWAY, reason) ?? 'failed';
  if (success === false) return known(SERVICE, data?.error_code) ?? 'failed';
  return status >= 400 && status < 500 ? 'failed' : null;
}
