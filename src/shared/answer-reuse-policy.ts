/** Only a complete set of explicitly reusable answers may become a new automatic template. */
export function canSaveAutomaticTemplate(answers: unknown): boolean {
  return Array.isArray(answers) && answers.length > 0 && answers.every((answer) =>
    answer && typeof answer === 'object'
    && ['auto', 'whenever', 'permanent'].includes(String((answer as { mode?: unknown }).mode ?? '')));
}

/** Older templates may lack modes; do not reinterpret those, but never use an explicit Manual. */
export function containsManualTemplateAnswer(answers: unknown): boolean {
  return Array.isArray(answers) && answers.some((answer) =>
    answer && typeof answer === 'object' && (answer as { mode?: unknown }).mode === 'manual');
}
