// "reason" and "failure_reason" are written for developers. The ones we know, in our words; the rest gets one general
// text. Values: authorization.py (Account), file_validation.py, antivirus.py and student_upload_audit.py (gateway),
// get_failure_reason in rabbitmq_consumer.py (Notification).

const REFUSALS = new Map([
  ['Insufficient permissions', 'permission'],
  ['Main Admin access required', 'main'],
  ['Admin access required', 'admins'],
] as const);

const UPLOADS = new Map([
  ['MALICIOUS_FILE', 'unsafe'],
  ['SUSPICIOUS_FILE', 'unsafe'],
  ['ANTIVIRUS_TIMEOUT', 'scan'],
  ['ANTIVIRUS_UNAVAILABLE', 'scan'],
  ['INVALID_FILE_TYPE', 'type'],
  ['FILE_TOO_LARGE', 'size'],
  ['EMPTY_FILE', 'empty'],
  ['INVALID_MULTIPART', 'broken'],
  ['FILE_REQUIRED', 'broken'],
  ['INVALID_FILE_FIELD', 'broken'],
] as const);

const CODES = new Map([
  ['SMTP_RECIPIENT_REFUSED', 'address'],
  ['EMAIL_SEND_TIMEOUT', 'slow'],
  ['SMTP_CONNECTION_FAILED', 'connection'],
  ['SMTP_AUTHENTICATION_FAILED', 'account'],
] as const);

const find = <V extends string>(known: ReadonlyMap<string, V>, reason: string) => known.get(reason) ?? ('other' as const);

export const refusalKey = (reason: string) => `adminLogs.reasons.${find(REFUSALS, reason)}` as const;
export const uploadProblemKey = (reason: string) => `adminLogs.problems.${find(UPLOADS, reason)}` as const;
export const codeProblemKey = (reason: string) => `adminLogs.codes.${find(CODES, reason)}` as const;
