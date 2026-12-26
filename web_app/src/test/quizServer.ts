// An in-memory Quiz service that answers like the real one (Quiz_Generator_service/quiz/views.py):
// answers are kept, the score is counted, a second submit is refused. The unit tests (msw/quizzes.ts)
// and the e2e tests (e2e/support.ts) both use it. No framework here, so both can import it.

export interface ServerQuestion {
  question_id: string;
  question_type: 'MCQ' | 'TRUE_FALSE';
  question_text: string;
  options: string[];
  order: number;
  correct_answer: string;
  explanation: string;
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
  error?: string | null;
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
const refused = (message: string): QuizReply => ({ status: 400, body: { success: false, message, data: null } });
const missing = (what: string): QuizReply => ({ status: 404, body: { detail: `No ${what} matches the given query.` } });

export function createQuizServer(quizzes: ServerQuiz[] = []) {
  const state = {
    quizzes: [...quizzes],
    attempts: [] as ServerAttempt[],
    /** Every answer that arrived: [question id, answer]. */
    saved: [] as Array<[string, string]>,
    /** The bodies of the submits. */
    submits: [] as unknown[],
    /** The requests that created a quiz: [existing | scope | exam, body]. */
    created: [] as Array<[string, Record<string, unknown>]>,
    deleted: [] as string[],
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
    const attempt = openAttempt(quiz.quiz_id);
    if (!attempt?.answers.size) return refused('No in-progress attempt or answers were found');
    const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
    const results = quiz.questions
      .filter((question) => attempt.answers.has(question.question_id))
      .map((question) => {
        const selected = attempt.answers.get(question.question_id) ?? '';
        const { question_id, question_text, correct_answer, explanation } = question;
        return { question_id, question_text, selected_answer: selected, correct_answer, is_correct: same(selected, correct_answer), explanation };
      });
    const score = results.filter((row) => row.is_correct).length;
    Object.assign(attempt, { status: 'SUBMITTED', percentage: (score / quiz.questions.length) * 100, submitted_at: new Date().toISOString() });
    return ok({ attempt_id: attempt.attempt_id, score, total: quiz.questions.length, percentage: Math.round(attempt.percentage * 100) / 100, results }, 201);
  }

  /** Without the right answers, as the real one. */
  const quizOut = (quiz: ServerQuiz) => ({
    student_id: 'student',
    difficulty: 3,
    source: 'EXISTING',
    error: null,
    created_at: '2026-12-25T08:00:00Z',
    updated_at: '2026-12-25T08:01:00Z',
    num_questions: quiz.questions.length,
    ...quiz,
    questions: quiz.status === 'READY' ? quiz.questions.map(({ question_id, question_type, question_text, options, order }) => ({ question_id, question_type, question_text, options, order })) : [],
  });

  /** A new quiz is PENDING; `finish` ends it. */
  function create(kind: string, body: Record<string, unknown>): QuizReply {
    const lectures = body.lecture_ids as string[] | undefined;
    if (kind === 'scope' && !body.scope) return refused('lecture_id, course_id, and scope are required fields');
    if (kind === 'exam' && (body.selection_mode !== 'selected' || !lectures?.length || Number(body.num_questions) < lectures.length)) return refused('Invalid exam');
    state.created.push([kind, body]);
    const quiz: ServerQuiz = {
      quiz_id: quizId(500 + state.created.length),
      lecture_id: kind === 'exam' ? null : String(body.lecture_id),
      course_id: String(body.course_id),
      title: String(body.title),
      status: 'PENDING',
      questions: [],
      source: kind === 'exam' ? 'EXAM' : kind === 'scope' ? 'SCOPE' : 'EXISTING',
      num_questions: Number(body.num_questions),
      created_at: new Date().toISOString(),
    };
    state.quizzes.push(quiz);
    return ok({ quiz_id: quiz.quiz_id, status: 'PENDING', difficulty: 3 }, 202);
  }

  /** The answer to one request, or undefined when it is not one of these endpoints. */
  function handle(method: string, path: string, body: Record<string, unknown> = {}): QuizReply | undefined {
    const parts = path.split('/').filter(Boolean).slice(2); // after /api/quiz/
    const call = `${method} ${parts.map((part) => (/^[0-9a-f-]{36}$/.test(part) ? ':id' : part)).join('/')}`;
    if (call === 'GET progress') {
      const done = state.attempts.filter((attempt) => attempt.status === 'SUBMITTED');
      const titleOf = (quiz: string) => state.quizzes.find((other) => other.quiz_id === quiz)?.title;
      return ok({
        score_trend: done.map((a) => ({ attempt_id: a.attempt_id, quiz_id: a.quiz_id, title: titleOf(a.quiz_id), submitted_at: a.submitted_at, percentage: Math.round(a.percentage * 100) / 100 })),
      });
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
    if (/^POST generate\/(existing|scope|exam)$/.test(call)) return create(parts[1], body);
    if (call === 'GET lecture/:id') return ok(state.quizzes.filter((other) => other.lecture_id === parts[1]).map(quizOut));
    const quiz = state.quizzes.find((other) => other.quiz_id === parts[0]);
    if (!['GET :id', 'GET :id/status', 'DELETE :id', 'POST :id/attempts/start', 'POST :id/submit'].includes(call)) return undefined;
    if (!quiz) return missing('Quiz');
    if (call === 'POST :id/attempts/start') return start(quiz);
    if (call === 'POST :id/submit') return submit(quiz, body);
    if (call === 'GET :id/status') return ok({ quiz_id: quiz.quiz_id, status: quiz.status, error: quiz.error ?? null });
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
    finish(quiz: string, like: ServerQuiz | null, error = 'LLM failed to generate valid questions matching the requested schema.') {
      const own = state.quizzes.find((other) => other.quiz_id === quiz);
      if (own) Object.assign(own, like ? { status: 'READY', questions: like.questions } : { status: 'FAILED', error });
    },
    /** An attempt that exists already, with the first `answers` in the quiz's order ('right' | 'wrong' | a text). */
    attempt(quiz: ServerQuiz, answers: string[], submitted = false): string {
      start(quiz);
      const attempt = openAttempt(quiz.quiz_id)!;
      answers.forEach((answer, i) => {
        const question = quiz.questions[i];
        const other = question.question_type === 'TRUE_FALSE' ? (question.correct_answer === 'True' ? 'False' : 'True') : question.options.find((option) => option !== question.correct_answer)!;
        attempt.answers.set(question.question_id, answer === 'right' ? question.correct_answer : answer === 'wrong' ? other : answer);
      });
      if (submitted) submit(quiz, {});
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
