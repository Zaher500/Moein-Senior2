import { uploadRefusal, type ApiError, type UploadRefusal } from '../../shared/api/errors';

// Why a quiz could not be made. The Quiz service says it with `error_code`, the gateway (which checks an
// uploaded file, for viruses too) with `reason`. Each becomes one of our own short texts (quiz.problems.*);
// an unknown one gets the general text. What they say themselves is never shown.

export type ProblemKey = 'generation' | 'timedOut' | 'noText' | 'unreadable' | 'fileType' | 'oldWord' | 'oldSlides' | 'fileSize' | 'emptyFile' | 'lectureFile' | 'busy' | 'broken' | 'content' | 'refused' | 'unsafe' | 'scanSlow' | 'scanOff' | 'failed';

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
/** What has another name here. */
const GATEWAY: Partial<Record<UploadRefusal, ProblemKey>> = { empty: 'emptyFile', size: 'fileSize', notTaken: 'failed' };

const known = (table: Record<string, ProblemKey>, code: unknown) => (typeof code === 'string' && Object.hasOwn(table, code) ? table[code] : undefined);

/** The reason of a FAILED quiz. */
export const failureOf = (code: string | null | undefined): ProblemKey => known(SERVICE, code) ?? 'generation';

/** Its text says what to do with the file; to the others "choose another one" is added. */
export const saysWayOn = (problem: ProblemKey) => ['oldWord', 'oldSlides', 'broken', 'content'].includes(problem);
/** Trying the same again can't help. */
export const isFinal = (problem: string) => ['noText', 'unreadable', 'fileType', 'fileSize', 'emptyFile', 'broken', 'content', 'refused', 'unsafe'].includes(problem);

/**
 * The reason in a refusal: nothing is being made. Null when it is no refusal: no answer, or the gateway's own
 * "no answer in time" (a 500 without `success` or `reason`), after which the service may still make the quiz.
 */
export function refusalOf(error: ApiError): ProblemKey | null {
  const { status, body } = error;
  const { success, data } = (body ?? {}) as { success?: unknown; data?: { error_code?: unknown } | null };
  const refusal = uploadRefusal(error);
  if (refusal) return GATEWAY[refusal] ?? (refusal as ProblemKey);
  if (success === false) return known(SERVICE, data?.error_code) ?? 'failed';
  return status >= 400 && status < 500 ? 'failed' : null;
}
