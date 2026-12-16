/**
 * The starter Talks (owner, 2026-12-15): the uses people are expected to have most, taken from the
 * e2e scenarios and the spec's usage cases (TC-TEN-01 tennis, TC-HOBBY-01 hobby buddy, coffee,
 * TC-DATE-01 / stage2/96 dating, TC-BUY-01 / TC-SELL-01 deals, the job-seeker route, the restaurant
 * and TC-SURVEY-01 surveys, the dog Talks of stage3/72). Each is complete, with sample values where
 * the author's own facts go (owner's choice: sample values, not blanks); they start with Broadcast
 * Off, so nothing is sent until the user has looked at one and turned it on (spec §12.4). Places are
 * public ones only (a park, a trailhead, a café downtown), never where someone lives, and a starter
 * Talk carries no GPS position (owner 2026-12-15). Templates stay parameters without defaults.
 */
import { TalkAutofix } from '../../shared/talk-engine';
import { buildDatingTemplate, buildRouteTalk, type RouteQuestionSpec } from './talk-templates';
import type { UiLanguage } from './ui-translations';

/* eslint-disable @typescript-eslint/no-explicit-any */

type Step = { text: string; go: string; stop?: string[] };

/**
 * A Flow: each step's first answer goes on (the last one's is the match), the others stop it
 * (a Flow allows only its first answer to go on, `TalkValidator.validateFlowTalk`).
 */
function flow(title: string, steps: Step[], zh: boolean): any {
  const notNow = zh ? '暂时不' : 'Not now';
  return {
    type: 'flow', title,
    questions: steps.map((step, i) => ({
      id: `q_${i}`,
      text: step.text,
      answers: [
        i === steps.length - 1
          ? { id: `q_${i}_go`, text: step.go, isMatch: true, isTerminal: true }
          : { id: `q_${i}_go`, text: step.go, nextQuestionId: `q_${i + 1}` },
        ...(step.stop ?? [notNow]).map((text, k) => ({ id: `q_${i}_stop${k}`, text, isIgnore: true, isTerminal: true })),
      ],
    })),
  };
}

function survey(title: string, questions: Array<{ text: string; choices: string[] }>, zh: boolean): any {
  return {
    type: 'survey', title,
    questions: questions.map((question, i) => ({
      id: `q_${i}`, text: question.text, isAggregatable: true,
      answers: [
        ...question.choices.map((text, k) => ({ id: `q_${i}_a${k}`, text, isTerminal: true, counter: 0 })),
        { id: `q_${i}_skip`, text: zh ? '跳过' : 'Skip', isIgnore: true, isTerminal: true },
      ],
    })),
  };
}

/** A deal (TC-BUY-01 / TC-SELL-01): I buy ↔ they sell (or the reverse), the item, used, a price range. */
function deal(title: string, opts: { mine: string; theirs: string; item: string; priceMin: number; priceMax: number }, zh: boolean): any {
  const item: RouteQuestionSpec = {
    text: opts.item,
    tagKind: 'simple',
    answers: [{
      text: opts.item,
      parallel: [
        { text: zh ? '成色' : 'condition', answers: [{ text: zh ? '二手' : 'used', isMatch: true }] },
        { text: zh ? '价格范围' : 'price range', builtIn: { kind: 'priceRange', priceRange: { min: opts.priceMin, max: opts.priceMax } }, answers: [] },
      ],
    }],
  };
  return buildRouteTalk(title, {
    text: opts.mine,
    reciprocalTagContext: true,
    answers: [
      { text: opts.theirs, next: item },
      { text: zh ? '不感兴趣' : 'Not interested', isIgnore: true },
    ],
  }, false, zh ? 'zh' : 'en');
}

/** The job-seeker route of the e2e library (`talks-matching/lib/route-job-seeking.ts`). */
function jobSeeker(zh: boolean): any {
  const yes = zh ? '是' : 'Yes';
  const no = zh ? '否' : 'No';
  const experience = (): RouteQuestionSpec => ({
    text: zh ? '你有两年以上的工作经验吗？' : 'Do you have 2+ years of work experience?',
    answers: [{ text: yes, isMatch: true }, { text: no, isIgnore: true }],
  });
  return buildRouteTalk(zh ? '招聘：找工作的人' : 'Hiring: looking for a job?', {
    text: zh ? '你在找工作吗？' : 'Are you looking for a job?',
    answers: [
      { text: yes, next: {
        text: zh ? '你有工作许可吗？' : 'Do you have a work permit?',
        answers: [
          { text: yes, next: {
            text: zh ? '你能做哪类工作？' : 'What type of job can you do?',
            answers: [
              { text: zh ? '前台' : 'Receptionist', next: experience() },
              { text: zh ? '会计' : 'Accountant', next: experience() },
              { text: zh ? '工程师' : 'Engineer', next: experience() },
            ],
          } },
          { text: no, isIgnore: true },
        ],
      } },
      { text: no, isIgnore: true },
    ],
  }, false, zh ? 'zh' : 'en');
}

/** Dating (stage2/96) with sample facts: age 28, partners 21–45, "I am" men. */
function dating(zh: boolean): any {
  const talk = buildDatingTemplate(zh ? 'zh' : 'en');
  const iAm = zh ? '男性' : 'men';
  for (const question of talk.questions) {
    if (question.builtIn?.kind === 'ageRange') question.builtIn = { kind: 'ageRange', ageRange: { age: 28, acceptableRange: { min: 21, max: 45 } } };
    else if (question.reciprocalTagContext && !question.text) question.text = iAm;
  }
  return talk;
}

/** The starter Talks in the UI language, ready to save: no author or id yet. */
export function starterTalkCatalog(locale: UiLanguage): any[] {
  const zh = locale === 'zh';
  const talks = [
    flow(zh ? '找网球搭档' : 'Tennis partner', [
      { text: zh ? '你喜欢打网球吗？' : 'Do you like to play tennis?', go: zh ? '喜欢' : 'Yes' },
      { text: zh ? '周六上午 9 点有空吗？' : 'Are you free Saturday at 9 am?', go: zh ? '有空' : 'Yes' },
      { text: zh ? '可以在市立公园的公共球场打吗？' : 'Can you play at the city park public courts?', go: zh ? '可以' : 'Yes' },
      { text: zh ? '你的水平怎么样？' : 'What is your skill level?', go: zh ? '中级' : 'Intermediate', stop: zh ? ['初学', '专业'] : ['Beginner', 'Professional'] },
      { text: zh ? '想见面一起打球吗？' : 'Would you like to meet to play tennis?', go: zh ? '见面聊' : "Let's talk in person" },
    ], zh),
    flow(zh ? '找徒步伙伴' : 'Hiking buddy', [
      { text: zh ? '你喜欢徒步吗？' : 'Do you enjoy hiking?', go: zh ? '喜欢' : 'Yes' },
      { text: zh ? '周日上午有空吗？' : 'Are you free Sunday morning?', go: zh ? '有空' : 'Yes' },
      { text: zh ? '在步道入口的停车场集合可以吗？' : 'Can you meet at the trailhead parking lot?', go: zh ? '可以' : 'Yes' },
      { text: zh ? '一起去吗？' : 'Shall we go together?', go: zh ? '好' : "Let's go" },
    ], zh),
    flow(zh ? '一起喝咖啡吗？' : 'Meet for coffee?', [
      { text: zh ? '你想喝咖啡聊聊吗？' : 'Would you like to meet for coffee?', go: zh ? '想' : 'Yes' },
      { text: zh ? '这个周六下午在市中心的咖啡馆方便吗？' : 'Does Saturday afternoon at a café downtown work?', go: zh ? '方便' : 'Yes' },
    ], zh),
    flow(zh ? '爱狗人士' : 'Dog lovers', [
      { text: zh ? '你喜欢狗吗？' : 'Do you like dogs?', go: zh ? '喜欢' : 'Yes' },
      { text: zh ? '周末在狗狗公园一起遛狗吗？' : 'Walk our dogs together at the dog park this weekend?', go: zh ? '好' : 'Sounds good' },
    ], zh),
    dating(zh),
    deal(zh ? '买一张二手餐桌' : 'Buying a used dining table', {
      mine: zh ? '买' : 'buy', theirs: zh ? '卖' : 'sell', item: zh ? '餐桌' : 'Dining table', priceMin: 100, priceMax: 300,
    }, zh),
    deal(zh ? '卖一辆二手自行车' : 'Selling a used bike', {
      mine: zh ? '卖' : 'sell', theirs: zh ? '买' : 'buy', item: zh ? '自行车' : 'Bike', priceMin: 80, priceMax: 150,
    }, zh),
    jobSeeker(zh),
    survey(zh ? '餐馆调查' : 'Restaurant survey', [
      { text: zh ? '哪家的汉堡最好吃？' : 'Which restaurant has the best burger?', choices: zh ? ['麦当劳', '肯德基', '汉堡王', '其他'] : ["McDonald's", 'KFC', 'In-N-Out', 'Others'] },
      { text: zh ? '哪家的薯条最好吃？' : 'Which restaurant has the best fries?', choices: zh ? ['麦当劳', '肯德基', '汉堡王', '其他'] : ["McDonald's", 'KFC', 'In-N-Out', 'Others'] },
      { text: zh ? '哪家的披萨最好吃？' : 'Which restaurant has the best pizza?', choices: zh ? ['必胜客', '达美乐', '其他'] : ['Pizza Hut', "Domino's", 'Others'] },
    ], zh),
    survey(zh ? '顾客满意度：本店' : 'Customer satisfaction: our café', [
      { text: zh ? '你多久来一次？' : 'How often do you visit?', choices: zh ? ['每天', '每周', '每月', '很少'] : ['Daily', 'Weekly', 'Monthly', 'Rarely'] },
      { text: zh ? '你对我们的服务满意吗？（1–5）' : 'How satisfied are you with our service? (1–5)', choices: ['1', '2', '3', '4', '5'] },
      { text: zh ? '你会推荐给朋友吗？' : 'Would you recommend us to a friend?', choices: zh ? ['会', '不会', '不确定'] : ['Yes', 'No', 'Not sure'] },
    ], zh),
  ];
  return talks.map((talk) => TalkAutofix.fix({
    isAdult: false, tags: [], isTemplate: false, ...talk, language: zh ? 'zh' : 'en',
  }).talk);
}
