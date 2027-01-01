import * as sha from '../../shared/portable-sha256';
import { answerKey, canonicalJson, contextHash } from '../../core/device-graph/keys';

// BUG-4: the chatbot asks about a waiting Talk up to 50 times; its keys are hashed once.
describe('keys of the device graph, made once', () => {
  const situation = (question: string, previous: string[] = []) => contextHash({
    type: 'flow', language: 'en', question, choices: ['Yes', 'No'], ...(previous.length ? { parent: { contextHash: 'p', answers: previous } } : {}),
  });

  it('hashes the same text once, and every other text for itself', () => {
    const hashed = jest.spyOn(sha, 'portableSha256Hex');
    const first = situation('Coffee today?');
    expect(hashed).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 50; i += 1) expect(situation('Coffee today?')).toBe(first);
    expect(hashed).toHaveBeenCalledTimes(1);
    const others = [situation('coffee today?'), situation('Coffee today?', ['Yes']), situation('Coffee today?', ['No']), answerKey('Coffee today?')];
    expect(new Set([first, ...others]).size).toBe(5);
    expect(hashed).toHaveBeenCalledTimes(5);
    hashed.mockRestore();
  });

  it('a long text is kept too, and gives way when much came after it', () => {
    const text = `Tea tomorrow? ${'x'.repeat(5_000)}`;
    const hashed = jest.spyOn(sha, 'portableSha256Hex');
    const before = answerKey(text);
    expect(answerKey(text)).toBe(before);
    expect(hashed).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 500; i += 1) answerKey(`${i} ${'y'.repeat(5_000)}`);
    hashed.mockClear();
    expect(answerKey(text)).toBe(before);
    expect(hashed).toHaveBeenCalledTimes(1);
    hashed.mockRestore();
    expect(before).toBe(sha.portableSha256Hex(canonicalJson({ domain: 'iinpublic-answer-v2', text })));
  });
});
