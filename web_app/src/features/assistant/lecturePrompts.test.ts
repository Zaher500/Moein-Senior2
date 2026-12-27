import { describe, expect, it } from 'vitest';
import i18n from '../../i18n';
import './assistantI18n';
import { askAboutOf, nameInQuestion, withLecture, withStarter } from './lecturePrompts';

const ar = i18n.getFixedT('ar');
const en = i18n.getFixedT('en');
const about = (draft: string, name: string) => withLecture(draft, name, en, 'en');

describe('the lecture in the box', () => {
  it('comes before what was typed, which is never lost', () => {
    expect(about('', 'Joins')).toBe('In the lecture “Joins”: ');
    expect(about('what is a key?', 'Joins')).toBe('In the lecture “Joins”: what is a key?');
    expect(withLecture('ما المفتاح؟', 'الربط', ar, 'ar')).toBe('في محاضرة «الربط»: ما المفتاح؟');
  });

  it('is not written twice', () => {
    const once = about('', 'Joins');
    expect(about(once, 'Joins')).toBe(once);
    expect(about(`${once}why?`, 'Joins')).toBe(`${once}why?`);
  });

  it('takes the place of our own words, not of the student’s', () => {
    expect(about('Explain ', 'Joins')).toBe('In the lecture “Joins”: ');
    expect(about(about('', 'Trees'), 'Joins')).toBe('In the lecture “Joins”: ');
    expect(about(en('assistant.about.quiz', { name: 'Trees' }), 'Joins')).toBe('In the lecture “Joins”: ');
    const typed = 'In the lecture “Trees”: what is a leaf?';
    const both = `${typed}\nIn the lecture “Joins”: `;
    expect(about(typed, 'Joins')).toBe(both);
    expect(about(both, 'Joins')).toBe(both);
    // It ends like our words, but it is the student's.
    expect(about('In the lecture “Trees”: what does “leaf”: ', 'Joins')).toContain('what does “leaf”:');
  });

  it('keeps a very long name short', () => {
    const name = 'مقدمة في هندسة المتطلبات '.repeat(8);
    expect([...nameInQuestion(name, 'ar')].length).toBeLessThanOrEqual(81);
    expect(nameInQuestion(name, 'ar')).toMatch(/…$/);
  });

  it('keeps the ends of a name of the other language on their side', () => {
    expect(nameInQuestion('Joins', 'ar')).toBe('Joins');
    expect(nameInQuestion('01 - Intro to C++', 'ar')).toBe('\u200e01 - Intro to C++\u200e');
    expect(nameInQuestion('01 - Intro to C++', 'en')).toBe('01 - Intro to C++');
    expect(nameInQuestion('1- مقدمة', 'en')).toBe('\u200f1- مقدمة');
    expect(nameInQuestion('2026', 'ar')).toBe('2026');
  });

  it('reads the router state only when it is ours', () => {
    expect(askAboutOf({ askAbout: 'Joins' })).toBe('Joins');
    for (const state of [null, undefined, 'x', {}, { askAbout: 3 }, { askAbout: ' ' }]) expect(askAboutOf(state)).toBeUndefined();
  });
});

describe('a starter', () => {
  it('replaces an untouched one and goes before what was typed', () => {
    const quiz = en('assistant.about.quiz', { name: 'Joins' });
    expect(withStarter('Explain ', quiz, en)).toBe(quiz);
    expect(withStarter(en('assistant.about.explain', { name: 'Trees' }), quiz, en)).toBe(quiz);
    expect(withStarter('with short answers', quiz, en)).toBe(`${quiz}: with short answers`);
    expect(withStarter('joins', 'Explain ', en)).toBe('Explain joins');
  });
});
