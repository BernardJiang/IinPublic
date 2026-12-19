/**
 * A template is instantiated only when the author fills in their own values (owner 2026-12-14):
 * the dating draft leaves "I am" and the age range blank, and the route editor will not save it
 * until they are filled in. Once filled, it saves as an ordinary route Talk.
 */
import { TALK_TEMPLATES } from '../../web/ui/talk-templates';
import { collectRouteEditorQuestions, initializeRouteEditorQuestions } from '../../web/ui/route-editor-model';

const text = (key: string) => key as string;
const datingDraft = () => TALK_TEMPLATES.find((entry) => entry.id === 'dating')!.build('en');

describe('route editor: template blanks must be filled before saving', () => {
  it('refuses the dating draft with blank author roles and no age range', () => {
    const { errors } = collectRouteEditorQuestions(initializeRouteEditorQuestions(datingDraft()), text as any);
    expect(errors).toContain('editorBuiltInAgeRangeRequired');
    expect(errors.filter((e) => e === 'editorTagAuthorRoleRequired')).toHaveLength(3);
  });

  it('saves it once the author has entered their age, the range and their own word', () => {
    const model = initializeRouteEditorQuestions(datingDraft());
    model.find((q) => q.id === 'q_0')!.builtIn = { kind: 'ageRange', ageRange: { age: 30, acceptableRange: { min: 25, max: 40 } } };
    for (const id of ['q_1', 'q_2', 'q_3']) model.find((q) => q.id === id)!.answers[0]!.text = 'women';
    const { errors, questions } = collectRouteEditorQuestions(model, text as any);
    expect(errors).toEqual([]);
    expect(questions.find((q) => q.id === 'q_1')).toMatchObject({
      text: 'men', pairTag: true, answers: [expect.objectContaining({ text: 'women' })],
    });
  });

  it('refuses a cleared age (an emptied field is not 0) and a range the wrong way round', () => {
    for (const ageRange of [
      { age: Number.NaN, acceptableRange: { min: 25, max: 40 } },
      { age: 30, acceptableRange: { min: 40, max: 25 } },
    ]) {
      const model = initializeRouteEditorQuestions(datingDraft());
      model.find((q) => q.id === 'q_0')!.builtIn = { kind: 'ageRange', ageRange };
      for (const id of ['q_1', 'q_2', 'q_3']) model.find((q) => q.id === id)!.answers[0]!.text = 'women';
      expect(collectRouteEditorQuestions(model, text as any).errors).toEqual(['editorBuiltInAgeRangeRequired']);
    }
  });
});
