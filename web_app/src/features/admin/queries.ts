import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { getStudent, listAdmins, listStudents, type Student } from './api';
import { useCan } from './permissions';

export const keys = {
  students: ['admin', 'students'] as const,
  list: (page: number, search: string) => ['admin', 'students', 'list', page, search] as const,
  one: (id: string) => ['admin', 'students', 'one', id] as const,
  /** For the logs. Under `students`: asked for again after a change. */
  name: (id: string) => ['admin', 'students', 'name', id] as const,
  admins: ['admin', 'admins'] as const,
};

// `enabled`: after a 403 nothing asks again, not even when the page is opened once more or the connection returns.
const ALWAYS = { networkMode: 'always' } as const;

export const useStudents = (page: number, search: string) =>
  useQuery({
    ...ALWAYS,
    queryKey: keys.list(page, search),
    // With its search: the list before stays while the next one loads, and keeps its own words.
    queryFn: async ({ signal }) => ({ ...(await listStudents(page, search, signal)), search }),
    enabled: useCan()('VIEW_STUDENTS'),
    placeholderData: keepPreviousData,
    staleTime: 0,
  });

export const useStudent = (id: string) =>
  useQuery({ ...ALWAYS, queryKey: keys.one(id), queryFn: ({ signal }) => getStudent(id, signal), enabled: useCan()('VIEW_STUDENTS'), staleTime: 0 });

export const useAdmins = () =>
  useQuery({ ...ALWAYS, queryKey: keys.admins, queryFn: ({ signal }) => listAdmins(signal), enabled: useCan()('MAIN_ADMIN'), staleTime: 0 });

/** After a change. */
export function useRefresh() {
  const client = useQueryClient();
  return {
    admins: () => void client.invalidateQueries({ queryKey: keys.admins }),
    /** `now`: what is known already. The rest is asked for. */
    student: (id: string, now: Partial<Student> = {}) => {
      client.setQueryData<Student>(keys.one(id), (student) => student && { ...student, ...now });
      void client.invalidateQueries({ queryKey: keys.students });
    },
  };
}
