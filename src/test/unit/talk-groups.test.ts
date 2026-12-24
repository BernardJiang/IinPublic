/** @jest-environment jsdom */
import { settingsStorage } from '../../web/services/core-storage';
import {
  createTalkGroup, dissolveTalkGroup, groupOf, moveToTalkGroup, readTalkGroups, renameTalkGroup, splitByTalkGroup, talkGroupKeys,
} from '../../web/ui/talk-groups';
import { arrangeTalkGroups, dropOn, forgetOpenTalkGroups, toggleTalkGroup } from '../../web/ui/talk-groups-view';
import { starterChipsScrolledPast } from '../../web/ui/tag-chip-fly';

const names = () => readTalkGroups().map((group) => `${group.name}:${group.members.map((member) => member[0]).join('+')}`);
const text = { t: (key: string) => key, tf: (key: string, params: Record<string, unknown>) => `${key}:${params.count}` } as never;

beforeEach(() => {
  settingsStorage.removeItem('iinpublic_talk_groups_v1');
  localStorage.clear();
  forgetOpenTalkGroups();
  document.body.innerHTML = '<div id="talks-list"></div>';
});

describe('my groups of tags and Talks', () => {
  it('holds a row in one group at most, and goes away with its last row', () => {
    const weekend = createTalkGroup(' Weekend ', [['coffee'], ['hike']]);
    const food = createTalkGroup('Food', [['coffee']]);
    expect(names()).toEqual(['Weekend:hike', 'Food:coffee']);
    moveToTalkGroup([['hike']], food);
    expect(readTalkGroups().some((group) => group.id === weekend)).toBe(false);
    moveToTalkGroup([['coffee']], null);
    expect(names()).toEqual(['Food:hike']);
    renameTalkGroup(food, 'Out');
    renameTalkGroup(food, '  ');
    expect(names()).toEqual(['Out:hike']);
    dissolveTalkGroup(food);
    expect(names()).toEqual([]);
  });

  it('adds to the group of that name instead of making a second one', () => {
    createTalkGroup('Food', [['coffee']]);
    createTalkGroup('food', [['tea']]);
    expect(names()).toEqual(['Food:coffee+tea']);
  });

  it('keeps a tag in its group when I like it and its row gets another id', () => {
    const tag = { type: 'tag', title: 'Coffee', questions: [{ id: 'q', text: 'Coffee', answers: [{ id: 'a', text: 'Checked' }] }] };
    const content = talkGroupKeys(undefined, undefined, tag);
    expect(content).toHaveLength(1);
    createTalkGroup('Food', [talkGroupKeys('starter-1', content[0])]);
    expect(groupOf(talkGroupKeys('talk-of-mine', undefined, { ...tag }))?.name).toBe('Food');
    expect(groupOf(talkGroupKeys('starter-1', 'answered:starter-1'))?.name).toBe('Food');
    expect(groupOf(talkGroupKeys('other', 'qa_other'))).toBeUndefined();
  });

  it('survives a setting that is not a list of groups', () => {
    for (const bad of ['{nope', '{}', '[null,{"id":1}]']) {
      settingsStorage.setItem('iinpublic_talk_groups_v1', bad);
      expect(readTalkGroups()).toEqual([]);
    }
  });

  it('draws one closed line per group; open, its tags come before its Talks', () => {
    const id = createTalkGroup('<Fun>', [['flow'], ['tag'], ['gone']]);
    const rows = ['x', 'flow', 'tag'];
    const arrange = () => arrangeTalkGroups(rows, { keysOf: (row) => [row], isTag: (row) => row === 'tag', needsAnswer: (row) => row === 'flow' }, text);
    let drawn = arrange();
    expect(drawn.rest).toEqual(['x']);
    expect(drawn.grouped).toHaveLength(1);
    document.getElementById('talks-list')!.innerHTML = (drawn.grouped[0] as { html: string }).html;
    const heading = document.querySelector<HTMLElement>('.talk-group-heading')!;
    expect(heading.dataset.groupId).toBe(id);
    expect(heading.textContent).toContain('<Fun> 2 · talkGroupToAnswer:1');
    expect(heading.getAttribute('aria-expanded')).toBe('false');
    expect(toggleTalkGroup(heading)).toBe(true);
    drawn = arrange();
    expect(drawn.grouped.map((entry) => ('row' in entry ? entry.row : 'html'))).toEqual(['html', 'tag', 'flow', 'html']);
  });

  it('leaves a list without groups as it was', () => {
    expect(splitByTalkGroup(['a', 'b'], (row) => [row])).toEqual({ groups: [], rest: ['a', 'b'] });
  });

  it('knows what a dropped row joins', () => {
    const id = createTalkGroup('Food', [['a'], ['b']]);
    document.getElementById('talks-list')!.innerHTML = `<div class="talk-group-heading" data-group-id="${id}"></div>
      ${['a', 'b', 'c', 'd'].map((key) => `<div class="talk-list-item" data-role="incoming" data-talk-id="${key}"></div>`).join('')}
      <div class="talk-list-item" data-role="ignored" data-talk-id="e"></div><i id="gap"></i>`;
    const row = (key: string) => document.querySelector<HTMLElement>(`[data-talk-id="${key}"]`)!;
    expect(dropOn(row('c'), row('d'))).toEqual({ withRow: row('d') });
    expect(dropOn(row('c'), row('a'))).toEqual({ into: id });
    expect(dropOn(row('c'), document.querySelector('.talk-group-heading'))).toEqual({ into: id });
    expect(dropOn(row('a'), row('b'))).toBeNull();
    expect(dropOn(row('a'), row('c'))).toEqual({ out: true });
    expect(dropOn(row('a'), document.getElementById('gap'))).toEqual({ out: true });
    expect(dropOn(row('c'), row('e'))).toBeNull();
    expect(dropOn(row('c'), document.getElementById('gap'))).toBeNull();
    expect(dropOn(row('a'), document.body)).toBeNull();
  });

  it('a Like below a group does not pass the tags in it', () => {
    document.getElementById('talks-list')!.innerHTML = ['g', 'a', 'b'].map((key) =>
      `<div class="talk-tag-chip talk-incoming-new${key === 'g' ? ' in-talk-group' : ''}" data-starter-tag="true" id="${key}"></div>`).join('');
    const past = (id: string) => starterChipsScrolledPast(document.getElementById(id)!).map((chip) => chip.id);
    expect(past('b')).toEqual(['a']);
    expect(past('g')).toEqual([]);
  });
});
