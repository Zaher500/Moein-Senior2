import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HttpResponse, http } from 'msw/http';
import { beforeEach, describe, expect, it } from 'vitest';
import i18n from '../../i18n';
import { makeToken } from '../../test/fixtures';
import { useAssistant as installAssistant, type AssistantDb } from '../../test/msw/assistant';
import { makeCourse, makeLecture, makeLecturePreview, seedCourses, seedLectures } from '../../test/msw/courses';
import { server } from '../../test/msw/server';
import { renderApp } from '../../test/renderApp';
import { setPreferences } from '../../theme/preferences';
import '../courses/coursesChunk';
import '../../shared/ui/Markdown';
import type { LectureStatus } from '../courses/api';
import { pendingDeletes } from '../courses/pendingDeletes';
import './AnswerText';
import './assistantChunk';
import './later';

const t = i18n.t.bind(i18n);
let db: AssistantDb;

beforeEach(() => {
  setPreferences({ lang: 'en' });
  window.scrollTo = () => {};
  db = installAssistant();
});

const box = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: t('assistant.composer.label') });
const starter = (label: 'explain' | 'compare' | 'quiz') => screen.getByRole('button', { name: new RegExp(`^${t(`assistant.welcome.${label}`)}`) });

async function openLecture(status: LectureStatus, name = 'Joins') {
  const course = makeCourse({ course_name: 'Databases' });
  seedCourses([course]);
  const lecture = makeLecture(course, { lecture_name: name, summary_status: status, created_at: new Date().toISOString() });
  seedLectures([lecture]);
  const app = await renderApp(`/courses/${course.course_id}/lectures/${lecture.lecture_id}`, { token: makeToken() });
  await screen.findByRole('heading', { level: 2, name });
  return { ...app, user: userEvent.setup() };
}

describe('"Ask Moein about this lecture"', () => {
  it('opens a new conversation with the name ready, the caret after it, and sends nothing', async () => {
    const { user, router } = await openLecture('READY');
    await user.click(screen.getByRole('button', { name: t('lecture.ask') }));
    await waitFor(() => expect(box()).toHaveValue('In the lecture “Joins”: '));
    await waitFor(() => expect(box()).toHaveFocus());
    expect(box().selectionStart).toBe(box().value.length);
    expect(router.state.location).toMatchObject({ pathname: '/assistant', state: null });
    expect(db.sent).toEqual([]);
    expect(db.conversations).toEqual([]);
    // Back and forward: written once, and what was typed since is still there.
    await user.keyboard('why?');
    await act(() => router.navigate(-1));
    await user.click(await screen.findByRole('button', { name: t('lecture.ask') }));
    await waitFor(() => expect(box()).toHaveValue('In the lecture “Joins”: why?'));
  });

  it.each(['PROCESSING', 'PENDING'] as const)('%s: a line says when, and there is no button', async (status) => {
    await openLecture(status);
    expect(screen.getByText(t('lecture.askLater'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('lecture.ask') })).toBeNull();
  });

  it('failed: neither', async () => {
    await openLecture('FAILED');
    expect(screen.queryByText(t('lecture.askLater'))).toBeNull();
    expect(screen.queryByRole('button', { name: t('lecture.ask') })).toBeNull();
  });
});

describe('starters', () => {
  const at = (day: number) => new Date(Date.UTC(2026, 11, day)).toISOString();
  const lecture = (lecture_name: string, day: number, has_file = true) => makeLecturePreview({ lecture_name, created_at: at(day), has_file });
  const open = async () => {
    await renderApp('/assistant', { token: makeToken() });
    await screen.findByRole('list', { name: t('assistant.welcome.starters') });
    return userEvent.setup();
  };

  it('are about the student’s own lectures; a course without lectures is left out', async () => {
    seedCourses([
      makeCourse({ course_name: 'Empty', created_at: at(20) }),
      makeCourse({ course_name: 'Databases', lectures: [lecture('Keys', 1), lecture('Joins', 9), lecture('No file', 12, false)] }),
      makeCourse({ course_name: 'Networks', lectures: [lecture('TCP', 5)] }),
    ]);
    const user = await open();
    await waitFor(() => expect(starter('explain')).toHaveAccessibleName('Explain… Joins'));
    expect(starter('quiz')).toHaveAccessibleName('Quiz me on… TCP');
    expect(starter('compare')).toHaveAccessibleName(/ideas from\s+Databases$/);
    await user.click(starter('explain'));
    expect(box()).toHaveValue('Explain the main ideas in the lecture “Joins”');
    await user.click(starter('quiz'));
    expect(box()).toHaveValue('Quiz me on the lecture “TCP”');
    expect(db.sent).toEqual([]);
  });

  it('skip a lecture and a course being deleted, and name them again after Undo', async () => {
    const databases = makeCourse({ course_name: 'Databases', lectures: [lecture('Keys', 1), lecture('Joins', 9)] });
    const networks = makeCourse({ course_name: 'Networks', lectures: [lecture('TCP', 5)] });
    seedCourses([databases, networks]);
    const joins = databases.lectures[1].lecture_id;
    pendingDeletes.hide({ courseId: databases.course_id, lectureId: joins, name: 'Joins' });
    await open();
    await waitFor(() => expect(starter('explain')).toHaveAccessibleName('Explain… TCP'));
    expect(starter('quiz')).toHaveAccessibleName('Quiz me on… Keys');
    act(() => pendingDeletes.hide({ courseId: networks.course_id, name: 'Networks' }));
    expect(starter('explain')).toHaveAccessibleName('Explain… Keys');
    expect(starter('compare')).toHaveAccessibleName(/ideas from\s+Databases$/);
    act(() => pendingDeletes.undo(joins));
    expect(starter('explain')).toHaveAccessibleName('Explain… Joins');
  });

  it('prefer READY lectures when their status is known already, and ask for nothing more', async () => {
    const course = makeCourse({ course_name: 'Databases' });
    const stored = ([['Old', 1, 'READY'], ['Ready', 3, 'READY'], ['Failed', 7, 'FAILED'], ['Processing', 9, 'PROCESSING']] as const).map(([lecture_name, day, summary_status]) =>
      makeLecture(course, { lecture_name, summary_status, created_at: at(day) }),
    );
    seedCourses([{ ...course, lectures: stored.map(({ lecture_id, lecture_name, has_file, created_at }) => ({ lecture_id, lecture_name, has_file, created_at })) }]);
    seedLectures(stored);
    const asked: string[] = [];
    server.events.on('request:start', ({ request }) => void asked.push(new URL(request.url).pathname));
    const { router } = await renderApp(`/courses/${course.course_id}`, { token: makeToken() });
    await screen.findByText('Processing');
    const before = asked.filter((path) => path.includes('lectures')).length;
    await act(() => router.navigate('/assistant'));
    await waitFor(() => expect(starter('explain')).toHaveAccessibleName('Explain… Ready'));
    expect(starter('quiz')).toHaveAccessibleName('Quiz me on… Old');
    expect(asked.filter((path) => path.includes('lectures'))).toHaveLength(before);
  });

  it('an error leaves the general ones, without a message', async () => {
    let asked = 0;
    server.use(http.get('*/api/courses/', () => ((asked += 1), HttpResponse.json({ error: 'x' }, { status: 400 }))));
    const user = await open();
    await waitFor(() => expect(asked).toBe(1));
    expect(starter('explain')).toHaveAccessibleName('Explain…');
    await user.click(starter('explain'));
    expect(box()).toHaveValue('Explain ');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('typing anywhere', () => {
  const open = async () => {
    await renderApp('/assistant', { token: makeToken() });
    await screen.findByRole('textbox', { name: t('assistant.composer.label') });
    act(() => (document.activeElement as HTMLElement | null)?.blur());
    expect(box()).not.toHaveFocus();
  };
  const press = (init: KeyboardEventInit & { keyCode?: number }) => fireEvent.keyDown(document.activeElement ?? document.body, init);

  it.each(['a', 'ش', 'لا', 'لأ', '؟', '7', '😀'])('%s goes to the box', async (key) => {
    await open();
    press({ key });
    expect(box()).toHaveFocus();
  });

  it('“لا” in Chrome on Windows, a key without a name', async () => {
    await open();
    press({ key: 'Unidentified', code: 'AudioVolumeUp' });
    expect(box()).not.toHaveFocus();
    press({ key: 'Unidentified', code: 'KeyB' });
    expect(box()).toHaveFocus();
  });

  it.each([
    ['Space', { key: ' ' }],
    ['Enter', { key: 'Enter' }],
    ['F2', { key: 'F2' }],
    ['a dead key', { key: 'Dead' }],
    ['Ctrl', { key: 'c', ctrlKey: true }],
    ['Alt', { key: 'c', altKey: true }],
    ['Meta', { key: 'c', metaKey: true }],
    ['an input method', { key: 'a', isComposing: true }],
    ['an input method, by its code', { key: 'a', keyCode: 229 }],
  ])('%s does not', async (_name, init) => {
    await open();
    press(init);
    expect(box()).not.toHaveFocus();
  });

  it('AltGr types a character', async () => {
    await open();
    press({ key: '@', ctrlKey: true, altKey: true, modifierAltGraph: true });
    expect(box()).toHaveFocus();
  });

  it('not from another field, and not on touch screens', async () => {
    await open();
    const other = document.body.appendChild(document.createElement('input'));
    other.focus();
    press({ key: 'a' });
    expect(other).toHaveFocus();
    other.remove();
    const original = window.matchMedia;
    window.matchMedia = (query) => ({ ...original(query), matches: query === '(pointer: coarse)' });
    press({ key: 'a' });
    expect(box()).not.toHaveFocus();
    window.matchMedia = original;
  });
});
