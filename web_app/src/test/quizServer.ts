// An in-memory Quiz service that answers like the real one (Quiz_Generator_service/quiz/views.py):
// answers are kept, the score is counted, a repeated submit answers with the same result. The unit tests (msw/quizzes.ts)
// and the e2e tests (e2e/support.ts) both use it. No framework here, so both can import it.

export interface ServerQuestion {
  question_id: string;
  question_type: 'MCQ' | 'TRUE_FALSE';
  question_text: string;
  options: string[];
  order: number;
  correct_answer: string;
  explanation: string;
  /** What the model says the question is about. Used by review-topics only. */
  topic?: string;
}

export interface ServerQuiz {
  quiz_id: string;
  lecture_id: string | null;
  course_id: string | null;
  title: string;
  status: 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED';
  questions: ServerQuestion[];
  source?: 'EXISTING' | 'SCOPE' | 'EXAM' | 'FILE';
  created_at?: string;
  num_questions?: number;
  difficulty?: number;
  error_code?: string | null;
}

interface ServerAttempt {
  attempt_id: string;
  quiz_id: string;
  status: 'IN_PROGRESS' | 'SUBMITTED';
  answers: Map<string, string>;
  percentage: number;
  submitted_at: string | null;
}

export interface QuizReply {
  status: number;
  body: unknown;
}

const id = (group: number, n: number) => `${group}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const quizId = (n: number) => id(6, n);
export const attemptId = (n: number) => id(8, n);

const ok = (data: unknown, status = 200): QuizReply => ({ status, body: { success: true, message: 'ok', data } });
const refused = (message: string, status = 400): QuizReply => ({ status, body: { success: false, message, data: null } });
const missing = (what: string): QuizReply => ({ status: 404, body: { detail: `No ${what} matches the given query.` } });

/** The fields of a multipart body (of a file: its name). */
export function formFields(body: string): Record<string, string> {
  const parts = [...body.matchAll(/name="([^"]+)"(?:; filename="([^"]*)")?[^]*?\r\n\r\n([^]*?)\r\n--/g)];
  return Object.fromEntries(parts.map(([, name, file, value]) => [name, file ?? value]));
}

export function createQuizServer(quizzes: ServerQuiz[] = []) {
  const state = {
    quizzes: [...quizzes],
    attempts: [] as ServerAttempt[],
    /** Every answer that arrived: [question id, answer]. */
    saved: [] as Array<[string, string]>,
    /** The bodies of the submits. */
    submits: [] as unknown[],
    /** The requests that created a quiz: [existing | scope | exam | file, body]. */
    created: [] as Array<[string, Record<string, unknown>]>,
    deleted: [] as string[],
    /** The service says which lectures a topic is from; an older one does not. */
    topicLectures: true,
  };
  const progressOf = (attempt: ServerAttempt) => {
    const total = state.quizzes.find((quiz) => quiz.quiz_id === attempt.quiz_id)?.questions.length ?? 0;
    return {
      attempt_id: attempt.attempt_id,
      quiz_id: attempt.quiz_id,
      status: attempt.status,
      answered_questions: attempt.answers.size,
      total_questions: total,
      progress_percentage: total ? Math.round((attempt.answers.size / total) * 100) : 0,
      started_at: '2026-12-25T09:00:00Z',
      updated_at: '2026-12-25T09:05:00Z',
      answers: [...attempt.answers].map(([question_id, selected_answer]) => ({ question_id, selected_answer })),
    };
  };
  const openAttempt = (quiz: string) => state.attempts.find((attempt) => attempt.quiz_id === quiz && attempt.status === 'IN_PROGRESS');

  function start(quiz: ServerQuiz): QuizReply {
    if (quiz.status !== 'READY') return refused('Quiz is not ready yet');
    if (!quiz.questions.length) return refused('Quiz has no questions');
    const open = openAttempt(quiz.quiz_id);
    if (open) return ok(progressOf(open));
    const attempt: ServerAttempt = { attempt_id: attemptId(state.attempts.length + 1), quiz_id: quiz.quiz_id, status: 'IN_PROGRESS', answers: new Map(), percentage: 0, submitted_at: null };
    state.attempts.push(attempt);
    return ok(progressOf(attempt), 201);
  }

  function submit(quiz: ServerQuiz, body: Record<string, unknown>): QuizReply {
    state.submits.push(body);
    const attempt = body.attempt_id ? state.attempts.find((other) => other.attempt_id === body.attempt_id && other.quiz_id === quiz.quiz_id) : openAttempt(quiz.quiz_id);
    if (!attempt) return missing('QuizAttempt');
    if (attempt.status === 'SUBMITTED') return ok(resultOf(attempt));
    if (!attempt.answers.size) return refused('No answers were found for this attempt');
    attempt.percentage = (rowsOf(quiz, attempt).filter((row) => row.is_correct).length / quiz.questions.length) * 100;
    Object.assign(attempt, { status: 'SUBMITTED', submitted_at: new Date().toISOString() });
    return ok(resultOf(attempt), 201);
  }

  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const rowsOf = (quiz: ServerQuiz, attempt: ServerAttempt) =>
    quiz.questions.map((question) => {
      const selected = attempt.answers.get(question.question_id);
      return { ...question, selected_answer: selected ?? null, is_correct: selected !== undefined && same(selected, question.correct_answer) };
    });
  function resultOf(attempt: ServerAttempt) {
    const quiz = state.quizzes.find((other) => other.quiz_id === attempt.quiz_id)!;
    const results = rowsOf(quiz, attempt);
    return {
      attempt_id: attempt.attempt_id,
      quiz_id: quiz.quiz_id,
      title: quiz.title,
      score: results.filter((row) => row.is_correct).length,
      total: results.length,
      percentage: Math.round(attempt.percentage * 100) / 100,
      submitted_at: attempt.submitted_at,
      results,
    };
  }

  /** Without the right answers, as the real one. */
  const quizOut = (quiz: ServerQuiz) => ({
    student_id: 'student',
    difficulty: 3,
    source: 'EXISTING',
    error: null,
    error_code: null,
    created_at: '2026-12-25T08:00:00Z',
    updated_at: '2026-12-25T08:01:00Z',
    num_questions: quiz.questions.length,
    ...quiz,
    questions: quiz.status === 'READY' ? quiz.questions.map(({ question_id, question_type, question_text, options, order }) => ({ question_id, question_type, question_text, options, order })) : [],
  });

  /** One quiz in the list of all: no questions, but the open attempt and the last result. */
  function mineOut(quiz: ServerQuiz) {
    const rest = { ...quizOut(quiz), questions: undefined };
    const open = openAttempt(quiz.quiz_id);
    const done = state.attempts.filter((attempt) => attempt.quiz_id === quiz.quiz_id && attempt.status === 'SUBMITTED');
    const last = done.length ? resultOf(done.at(-1)!) : null;
    return {
      ...rest,
      attempts_count: done.length,
      in_progress_attempt: open ? { attempt_id: open.attempt_id, answered_questions: open.answers.size, total_questions: quiz.questions.length, updated_at: '2026-12-25T09:05:00Z' } : null,
      last_result: last && { attempt_id: last.attempt_id, score: last.score, total: last.total, percentage: last.percentage, submitted_at: last.submitted_at },
    };
  }
  function mine(query: URLSearchParams): QuizReply {
    const [page, size] = [Number(query.get('page') ?? 1), Number(query.get('page_size') ?? 20)];
    if (!(page >= 1) || !(size >= 1 && size <= 50)) return refused('Invalid pagination');
    const all = state.quizzes.map(mineOut).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    return ok({ count: all.length, page, page_size: size, quizzes: all.slice((page - 1) * size, page * size) });
  }

  const round = (value: number) => Math.round(value * 100) / 100;
  /** Every submitted attempt with its quiz, oldest first. */
  const finished = () =>
    state.attempts
      .filter((attempt) => attempt.status === 'SUBMITTED')
      .map((attempt) => ({ attempt, quiz: state.quizzes.find((quiz) => quiz.quiz_id === attempt.quiz_id)! }))
      .sort((a, b) => Date.parse(a.attempt.submitted_at!) - Date.parse(b.attempt.submitted_at!));
  function groups<T>(items: T[], keyOf: (item: T) => string) {
    const map = new Map<string, T[]>();
    for (const item of items) map.set(keyOf(item), [...(map.get(keyOf(item)) ?? []), item]);
    return map;
  }
  /** progress_service.py */
  function progressData() {
    const all = finished().map(({ attempt, quiz }) => ({ ...resultOf(attempt), quiz }));
    const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
    const [correct, questions, scores] = [sum(all.map((one) => one.score)), sum(all.map((one) => one.total)), all.map((one) => one.percentage)];
    const lectures = groups(all.filter((one) => one.quiz.lecture_id), (one) => one.quiz.lecture_id!);
    return {
      overview: {
        total_attempts: all.length,
        unique_quizzes_completed: new Set(all.map((one) => one.quiz_id)).size,
        average_score: all.length ? round(sum(scores) / all.length) : 0,
        best_score: Math.max(0, ...scores),
        latest_score: scores.at(-1) ?? 0,
        total_questions: questions,
        correct_answers: correct,
        accuracy: questions ? round((correct / questions) * 100) : 0,
      },
      score_trend: all.map(({ attempt_id, quiz_id, title, submitted_at, percentage }) => ({ attempt_id, quiz_id, title, submitted_at, percentage })),
      lecture_performance: [...lectures].map(([lecture_id, own]) => ({ lecture_id, attempts: own.length, average_score: round(sum(own.map((one) => one.percentage)) / own.length) })),
      difficulty_progression: all.map(({ attempt_id, quiz_id, submitted_at, percentage, quiz }) => ({ attempt_id, quiz_id, submitted_at, difficulty: quiz.difficulty ?? 3, percentage })),
    };
  }
  /** error_analysis_service.py */
  function reviewTopics() {
    const asked = finished().flatMap(({ attempt, quiz }) => {
      const [scope_type, scope_id] = quiz.course_id ? ['course', quiz.course_id] : quiz.lecture_id ? ['lecture', quiz.lecture_id] : ['quiz', quiz.quiz_id];
      return rowsOf(quiz, attempt).flatMap((row) => (row.topic ? [{ topic: row.topic, scope_type, scope_id, lecture_id: quiz.lecture_id, right: row.is_correct, none: row.selected_answer === null }] : []));
    });
    const ORDER = ['HIGH', 'MEDIUM', 'LOW', 'INSUFFICIENT_DATA'];
    const topics = [...groups(asked, (row) => `${row.scope_id}:${row.topic.toLowerCase()}`).values()].map((rows) => {
      const [total, correct, unanswered] = [rows.length, rows.filter((row) => row.right).length, rows.filter((row) => row.none).length];
      const error = ((total - correct) / total) * 100;
      return {
        topic: rows[0].topic,
        scope_type: rows[0].scope_type,
        scope_id: rows[0].scope_id,
        total_questions: total,
        correct_answers: correct,
        incorrect_answers: total - correct - unanswered,
        unanswered_questions: unanswered,
        ungraded_answers: 0,
        evaluated_questions: total,
        accuracy: round(100 - error),
        error_rate: round(error),
        ...(state.topicLectures && { lectures: [...groups(rows.filter((row) => row.lecture_id), (row) => row.lecture_id!)].map(([lecture_id, own]) => ({ lecture_id, total_questions: own.length, incorrect_answers: own.filter((row) => !row.right).length })).sort((a, b) => b.incorrect_answers - a.incorrect_answers || a.lecture_id.localeCompare(b.lecture_id)) }),
        priority: total < 3 ? 'INSUFFICIENT_DATA' : error >= 60 ? 'HIGH' : error >= 30 ? 'MEDIUM' : 'LOW',
      };
    });
    topics.sort((a, b) => ORDER.indexOf(a.priority) - ORDER.indexOf(b.priority) || b.error_rate - a.error_rate || b.evaluated_questions - a.evaluated_questions);
    return { overview: { total_analyzed_attempts: finished().length }, topic_performance: topics, review_topics: topics.filter((topic) => topic.error_rate > 0) };
  }

  /** A new quiz is PENDING; `finish` ends it. */
  function create(kind: 'existing' | 'scope' | 'exam' | 'file', body: Record<string, unknown>): QuizReply {
    const lectures = body.lecture_ids as string[] | undefined;
    if (kind === 'scope' && !body.scope) return refused('lecture_id, course_id, and scope are required fields');
    if (kind === 'exam' && (body.selection_mode !== 'selected' || !lectures?.length || Number(body.num_questions) < lectures.length)) return refused('Invalid exam');
    state.created.push([kind, body]);
    const quiz: ServerQuiz = {
      quiz_id: quizId(500 + state.created.length),
      lecture_id: body.lecture_id ? String(body.lecture_id) : null,
      course_id: body.course_id ? String(body.course_id) : null,
      title: String(body.title),
      status: 'PENDING',
      questions: [],
      source: ({ exam: 'EXAM', scope: 'SCOPE', existing: 'EXISTING', file: 'FILE' } as const)[kind],
      num_questions: Number(body.num_questions),
      created_at: new Date().toISOString(),
    };
    state.quizzes.push(quiz);
    return ok({ quiz_id: quiz.quiz_id, status: 'PENDING', difficulty: 3 }, 202);
  }

  /** The answer to one request, or undefined when it is not one of these endpoints. */
  function handle(method: string, url: string, body: Record<string, unknown> = {}): QuizReply | undefined {
    const { pathname: path, searchParams } = new URL(url, 'http://quiz.test');
    const parts = path.split('/').filter(Boolean).slice(2); // after /api/quiz/
    const call = `${method} ${parts.map((part) => (/^[0-9a-f-]{36}$/.test(part) ? ':id' : part)).join('/')}`;
    if (call === 'GET mine') return mine(searchParams);
    if (call === 'GET progress') return ok(progressData());
    if (call === 'GET review-topics') return ok(reviewTopics());
    if (call === 'GET attempts/:id/result') {
      const attempt = state.attempts.find((other) => other.attempt_id === parts[1]);
      if (!attempt) return missing('QuizAttempt');
      return attempt.status === 'SUBMITTED' ? ok(resultOf(attempt)) : refused('Quiz attempt has not been submitted yet', 409);
    }
    if (call === 'GET attempts/in-progress') {
      return ok(
        state.attempts
          .filter((attempt) => attempt.status === 'IN_PROGRESS')
          .map((attempt) => {
            const quiz = state.quizzes.find((other) => other.quiz_id === attempt.quiz_id);
            return { ...progressOf(attempt), answers: undefined, title: quiz?.title, lecture_id: quiz?.lecture_id, course_id: quiz?.course_id };
          }),
      );
    }
    if (call === 'PUT attempts/:id/answer') {
      const attempt = state.attempts.find((other) => other.attempt_id === parts[1]);
      if (!attempt) return missing('QuizAttempt');
      if (attempt.status !== 'IN_PROGRESS') return refused('Only in-progress attempts can be updated');
      const answer = String(body.selected_answer ?? '').trim();
      if (!answer || answer.length > 255) return refused('Invalid answer');
      attempt.answers.set(String(body.question_id), answer);
      state.saved.push([String(body.question_id), answer]);
      return ok(progressOf(attempt));
    }
    if (/^POST generate\/(existing|scope|exam|file)$/.test(call)) return create(parts[1] as 'file', body);
    const quiz = state.quizzes.find((other) => other.quiz_id === parts[0]);
    if (!['GET :id', 'GET :id/status', 'DELETE :id', 'POST :id/attempts/start', 'POST :id/submit'].includes(call)) return undefined;
    if (!quiz) return missing('Quiz');
    if (call === 'POST :id/attempts/start') return start(quiz);
    if (call === 'POST :id/submit') return submit(quiz, body);
    if (call === 'GET :id/status') return ok({ quiz_id: quiz.quiz_id, status: quiz.status, error: null, error_code: quiz.status === 'FAILED' ? (quiz.error_code ?? 'generation_failed') : null });
    if (call === 'DELETE :id') {
      state.quizzes = state.quizzes.filter((other) => other !== quiz);
      state.attempts = state.attempts.filter((attempt) => attempt.quiz_id !== quiz.quiz_id);
      state.deleted.push(quiz.quiz_id);
      return { status: 204, body: null };
    }
    return ok(quizOut(quiz));
  }

  return {
    state,
    handle,
    /** The end of a quiz that was being prepared: ready with the questions of `like`, or failed. */
    finish(quiz: string, like: ServerQuiz | null, error_code = 'generation_failed') {
      const own = state.quizzes.find((other) => other.quiz_id === quiz);
      if (own) Object.assign(own, like ? { status: 'READY', questions: like.questions } : { status: 'FAILED', error_code });
    },
    /** An attempt that exists already, with the first `answers` in the quiz's order ('right' | 'wrong' | a text | null for none). */
    attempt(quiz: ServerQuiz, answers: Array<string | null>, submitted = false): string {
      start(quiz);
      const attempt = openAttempt(quiz.quiz_id)!;
      answers.forEach((answer, i) => {
        if (answer === null) return;
        const question = quiz.questions[i];
        const other = question.question_type === 'TRUE_FALSE' ? (question.correct_answer === 'True' ? 'False' : 'True') : question.options.find((option) => option !== question.correct_answer)!;
        attempt.answers.set(question.question_id, answer === 'right' ? question.correct_answer : answer === 'wrong' ? other : answer);
      });
      if (submitted) submit(quiz, { attempt_id: attempt.attempt_id });
      return attempt.attempt_id;
    },
  };
}
export type QuizServer = ReturnType<typeof createQuizServer>;

type Draft = [text: string, options: string[] | null, correct: string, explanation: string];
function build(n: number, title: string, drafts: Draft[]): ServerQuiz {
  return {
    quiz_id: quizId(n),
    lecture_id: id(3, 1),
    course_id: id(1, 1),
    title,
    status: 'READY',
    questions: drafts.map(([question_text, options, correct_answer, explanation], i) => ({
      question_id: id(7, n * 100 + i + 1),
      question_type: options ? 'MCQ' : 'TRUE_FALSE',
      question_text,
      options: options ?? [],
      order: i + 1,
      correct_answer,
      explanation,
    })),
  };
}

/** Five short questions, two of them true or false. */
export function sampleQuiz(lang: 'ar' | 'en', n = 1): ServerQuiz {
  return lang === 'ar'
    ? build(n, 'اختبار هندسة المتطلبات', [
        ['ما الهدف الأول من هندسة المتطلبات؟', ['فهم ما يحتاجه المستخدمون', 'اختيار لغة البرمجة', 'تقليل عدد المطوّرين', 'كتابة الاختبارات'], 'فهم ما يحتاجه المستخدمون', 'تبدأ هندسة المتطلبات بفهم حاجات أصحاب المصلحة، ثم تُكتب وتُراجع معهم.'],
        ['زمن الاستجابة متطلب غير وظيفي.', null, 'True', 'يصف زمن الاستجابة جودة أداء النظام، لا وظيفة يقدّمها.'],
        ['أي مما يلي متطلب وظيفي؟', ['يسجّل الطالب دخوله باسم المستخدم', 'يعمل النظام على مدار الساعة', 'تُحمّل الصفحة في ثانيتين', 'الواجهة سهلة الاستخدام'], 'يسجّل الطالب دخوله باسم المستخدم', 'المتطلب الوظيفي يصف شيئاً يفعله النظام.'],
        ['تنتهي هندسة المتطلبات قبل بدء التصميم، ولا نعود إليها بعد ذلك.', null, 'False', 'تتغير المتطلبات خلال المشروع، لذلك نعود إليها في كل مرحلة.'],
        ['من هم أصحاب المصلحة؟', ['كل من يتأثر بالنظام أو يؤثر فيه', 'المطوّرون فقط', 'مدير المشروع فقط', 'من يدفع ثمن النظام فقط'], 'كل من يتأثر بالنظام أو يؤثر فيه', 'يدخل فيهم المستخدمون والعميل وفريق التطوير وغيرهم.'],
      ])
    : build(n, 'Requirements engineering quiz', [
        ['What is the first goal of requirements engineering?', ['To understand what the users need', 'To choose a programming language', 'To have fewer developers', 'To write the tests'], 'To understand what the users need', 'It starts with the needs of the stakeholders, which are then written down and reviewed with them.'],
        ['Response time is a non-functional requirement.', null, 'True', 'Response time describes how well the system works, not something it does.'],
        ['Which of these is a functional requirement?', ['A student logs in with a username', 'The system runs day and night', 'A page loads in two seconds', 'The interface is easy to use'], 'A student logs in with a username', 'A functional requirement describes something the system does.'],
        ['Requirements engineering ends before the design starts, and we never return to it.', null, 'False', 'Requirements change during a project, so we return to them at every stage.'],
        ['Who are the stakeholders?', ['Everyone who affects the system or is affected by it', 'Only the developers', 'Only the project manager', 'Only those who pay for it'], 'Everyone who affects the system or is affected by it', 'They include the users, the client, the development team and others.'],
      ]);
}

const LONG = 'لأن كل طبقة في معمارية الخدمات المصغرة تعمل في عملية مستقلة، فيمكن نشرها وتوسيعها وحدها، لكن ذلك يضيف كلفة في الاتصال عبر الشبكة، ويجعل تتبّع الأخطاء والحفاظ على اتساق البيانات بين الخدمات أصعب مما هو عليه في تطبيق واحد متكامل، ولهذا يحتاج الفريق إلى أدوات مراقبة ونشر آلي قبل أن يبدأ';

/** Long, English, code, repeated and blank options, and a real option "I don't know". */
export function mixedQuiz(n = 2): ServerQuiz {
  return build(n, 'Software Engineering: مراجعة شاملة قبل الامتحان', [
    [
      'تعمل شركة على تحويل نظامها من تطبيق واحد كبير إلى خدمات مصغرة. بعد النقل لاحظ الفريق أن الطلب الواحد يمر بست خدمات، وأن زمن الاستجابة تضاعف، وأن الخطأ في خدمة واحدة يظهر للمستخدم في مكان آخر تماماً. ما أفضل تفسير لما حدث؟',
      [`${LONG}.`, 'الخدمات المصغرة أبطأ دائماً، ولا يصح استخدامها.', 'المشكلة في لغة البرمجة.', 'يجب حذف قاعدة البيانات.'],
      [...`${LONG}.`].slice(0, 255).join('').trim(),
      'التقسيم يعطي استقلالاً في النشر والتوسع، لكنه ينقل التعقيد إلى الشبكة.',
    ],
    [
      'Which of the following statements best describes the difference between verification and validation in software testing?',
      ['Verification checks that we build the product right; validation checks that we build the right product.', 'They are the same.', 'Validation happens before the design, and verification after the release.', 'Only verification needs a computer.'],
      'Verification checks that we build the product right; validation checks that we build the right product.',
      'Verification compares the product with its specification. Validation compares it with what the user really needs.',
    ],
    ['ما ناتج `print(3 // 2)` في Python؟', ['`1`', '`1.5`', '`2`', '`SyntaxError`'], '`1`', 'العامل `//` يقسم ويحذف الكسر.'],
    ['ماذا تطبع هذه الحلقة في C++؟\n```cpp\nfor (int i = 0; i < 3; i++) {\n  std::cout << i << " ";\n}\n```', ['0 1 2', '1 2 3', '0 1 2 3', '0 1 2 '], '0 1 2', 'تبدأ i من 0 وتتوقف قبل 3.'],
    ['أي تعبير يعني "x أكبر من أو يساوي 5"؟', ['x >= 5', 'x => 5', '', 'x <= 5'], 'x >= 5', 'في C# و C++ و Python يُكتب >= بهذا الترتيب.'],
    ['How do you politely say that you have no answer?', ["I don't know", 'Go away', 'Maybe yesterday', 'Twelve'], "I don't know", 'Short and honest.'],
    ['TCP يضمن وصول البيانات بالترتيب.', null, 'True', 'يرقّم TCP الأجزاء ويعيد إرسال ما ضاع.'],
  ]);
}
