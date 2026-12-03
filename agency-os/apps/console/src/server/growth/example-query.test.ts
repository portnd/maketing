import { describe, expect, it } from 'vitest';
import { exampleBriefFrom, MAX_EXAMPLE_TOPIC_CHARS } from './example-query';

describe('exampleBriefFrom', () => {
  it('reads the topic with optional format and goal', () => {
    expect(
      exampleBriefFrom({
        exampleTopic: '  นอน   ไม่หลับ ',
        exampleFormat: 'reel_script',
        exampleGoal: 'line_add',
      }),
    ).toEqual({ topic: 'นอน ไม่หลับ', format: 'reel_script', goal: 'line_add' });
    expect(exampleBriefFrom({ exampleTopic: ['ซาวด์บาธ', 'อื่น'] })).toEqual({ topic: 'ซาวด์บาธ' });
  });

  it('drops unknown choices and asks nothing without a usable topic', () => {
    expect(
      exampleBriefFrom({ exampleTopic: 'x', exampleFormat: 'poster', exampleGoal: 'likes' }),
    ).toEqual({ topic: 'x' });
    expect(exampleBriefFrom({})).toBeUndefined();
    expect(exampleBriefFrom({ exampleTopic: '   ' })).toBeUndefined();
    expect(
      exampleBriefFrom({ exampleTopic: 'ก'.repeat(MAX_EXAMPLE_TOPIC_CHARS + 1) }),
    ).toBeUndefined();
  });
});
