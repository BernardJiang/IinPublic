/**
 * Validation messages name questions by their internal id ("q_3"), which no screen shows. On
 * screen they are numbered: a Flow's "Question 4", a Route's "Question 1.2".
 */
export function errorWithQuestionNumbers(message: string, questionWord: string, root: ParentNode = document): string {
  const labelOf = (id: string): string | undefined => {
    const node = root.querySelector<HTMLElement>(`.route-node[data-qid="${id}"]`);
    if (node?.dataset.label) return node.dataset.label;
    const index = Number(/^q_(\d+)$/.exec(id)?.[1]);
    return root.querySelector(`.question-item[data-question-index="${index}"]`) ? String(index + 1) : undefined;
  };
  return message.replace(/(?:\b[Qq]uestion )?"?\b(q_\d+)\b"?(?!_)/g, (whole, id: string) => {
    const label = labelOf(id);
    return label ? `${questionWord} ${label}` : whole;
  });
}
