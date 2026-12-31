import { keepPreviousData, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { request } from '../../shared/api/client';
import { isApiError } from '../../shared/api/errors';
import { allowed, getStudent, type Student } from './api';
import { useCan } from './permissions';
import { keys } from './queries';

// The logs of the Account service (audit_views.py, student_upload_audit_views.py) and of the Notification service
// (FailedOTPListAPIView). For the main admin only: for anyone else the server refuses, so nobody else may ask.

export const ACTIONS = [
  'CREATE_ADMIN', 'EDIT_ADMIN', 'UPDATE_ADMIN_PERMISSIONS', 'DEACTIVATE_ADMIN', 'REACTIVATE_ADMIN', 'LIST_ADMINS',
  'EDIT_STUDENT', 'DEACTIVATE_STUDENT', 'REACTIVATE_STUDENT', 'LIST_STUDENTS', 'VIEW_STUDENT_DETAILS',
  'CREATE_COURSE', 'EDIT_COURSE', 'DELETE_COURSE', 'LIST_STUDENT_COURSES', 'VIEW_COURSE_DETAILS',
  'CREATE_LECTURE', 'EDIT_LECTURE', 'DELETE_LECTURE', 'LIST_COURSE_LECTURES', 'VIEW_LECTURE_DETAILS', 'VIEW_LECTURE_FILE',
] as const;
export type Action = (typeof ACTIONS)[number];
export const RESULTS = ['SUCCESS', 'FAILED'] as const;
export type Result = (typeof RESULTS)[number];
export const SERVICES = ['COURSE', 'CHATBOT', 'STT', 'QUIZ'] as const;
export const PURPOSES = ['REGISTRATION', 'PASSWORD_RESET'] as const;

/** The value, if it is one of the known ones: an address can say anything, and a new backend too. */
export const oneOf = <T extends string>(known: readonly T[], value: string | null | undefined): T | undefined => known.find((one) => one === value);

export interface ActionEntry {
  id: number;
  action: string;
  status: Result;
  actor_username: string;
  target_type: string;
  target_id: string | null;
  /** Null for what was refused, and for courses and lectures: their name is in `changes`. */
  target_username: string | null;
  changes: Record<string, { before: unknown; after: unknown }>;
  reason: string;
  created_at: string;
}
export interface UploadEntry {
  id: number;
  student_id: string;
  service: string;
  files: { name: string; size: number }[];
  status: Result;
  reason: string;
  created_at: string;
}
export interface FailedCode {
  id: number;
  email: string;
  purpose: string;
  failure_reason: string;
  failed_at: string;
}

type Filters = Record<string, string | undefined>;

/** One page of a log. The page before stays while the next one loads. */
function useLog<T>(path: string, page: number, filters: Filters) {
  const query = Object.fromEntries(Object.entries({ page: String(page), ...filters }).filter((pair): pair is [string, string] => !!pair[1]));
  return useQuery({
    networkMode: 'always',
    queryKey: ['admin', path, query],
    // `chosen`: the page that stays meanwhile keeps its own words.
    queryFn: async ({ signal }) => ({ ...(await allowed<{ count: number; results: T[] }>('MAIN_ADMIN', path, { query, signal })), chosen: Object.values(filters).some(Boolean) }),
    enabled: useCan()('MAIN_ADMIN'),
    placeholderData: keepPreviousData,
    staleTime: 0,
  });
}
export const useActions = (page: number, filters: { action?: Action; status?: Result }) => useLog<ActionEntry>('audit-logs/', page, filters);
export const useUploads = (page: number, filters: { student_id?: string; service?: string; status?: Result }) => useLog<UploadEntry>('student-upload-audit-logs/', page, filters);

/** The last 50, all at once. Another service: it can be down while the rest works. */
export const useFailedCodes = () =>
  useQuery({ networkMode: 'always', queryKey: ['admin', 'failed-codes'], queryFn: ({ signal }) => request<FailedCode[]>('/api/notifications/failed-otps/', { signal }), staleTime: 0 });

// ---- Names of students: the uploads come with ids only

const AT_ONCE = 4;
let running = 0;
const waiting: Array<() => void> = [];

async function inTurn<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
  if (running < AT_ONCE) running += 1;
  else await new Promise<void>((resolve) => waiting.push(resolve)); // takes the place of the one that ends
  try {
    signal.throwIfAborted(); // the page was left meanwhile
    return await run();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  }
}

/** A name; null: there is no such student any more; undefined: not known yet; false: it could not be loaded. */
export type StudentName = string | null | undefined | false;

export function useStudentNames(ids: readonly string[]): (id: string) => StudentName {
  const client = useQueryClient();
  const different = [...new Set(ids)];
  const names = useQueries({
    queries: different.map((id) => ({
      networkMode: 'always' as const,
      queryKey: keys.name(id),
      queryFn: async ({ signal }: { signal: AbortSignal }): Promise<string | null> => {
        const known = client.getQueryData<Student>(keys.one(id));
        if (known) return known.username;
        try {
          return (await inTurn(signal, () => getStudent(id, signal))).username;
        } catch (error) {
          if (isApiError(error) && error.status === 404) return null;
          throw error;
        }
      },
      retry: false,
      staleTime: Infinity,
    })),
  });
  return (id) => {
    const found = names[different.indexOf(id)];
    return found?.isError ? false : found?.data;
  };
}
