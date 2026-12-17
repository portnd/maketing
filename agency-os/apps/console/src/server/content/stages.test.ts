import { describe, expect, it } from 'vitest';
import { byUrgency, countStages, hasUse, inStage, parseFileUse, parseStage } from './stages';

const items = [
  { status: 'idea' },
  { status: 'draft' },
  { status: 'in_review' },
  { status: 'client_review' },
  { status: 'changes_requested' },
  { status: 'scheduled' },
  { status: 'published' },
  { status: 'archived' },
] as const;

describe('content stages', () => {
  it('counts every item once and leaves the archive out', () => {
    expect(countStages(items)).toEqual({ making: 2, team: 1, client: 1, fix: 1, ready: 2 });
    expect(inStage(items, 'ready')).toEqual([{ status: 'scheduled' }, { status: 'published' }]);
  });

  it('puts what waits for the team first, and leaves out what is finished', () => {
    expect(byUrgency(items).map(({ status }) => status)).toEqual([
      'in_review',
      'changes_requested',
      'client_review',
      'idea',
      'draft',
    ]);
  });

  it('reads the step and the file kind from the address, and ignores anything else', () => {
    expect([
      parseStage('team'),
      parseStage('ready'),
      parseStage(['team']),
      parseStage('x'),
    ]).toEqual(['team', undefined, undefined, undefined]);
    expect([parseFileUse('story'), parseFileUse('gif'), parseFileUse(undefined)]).toEqual([
      'story',
      undefined,
      undefined,
    ]);
  });

  it('knows which files a set has', () => {
    const media = { clips: 0, feed: 2, stories: 0, bytes: 1 };
    expect([hasUse({ media }, 'feed'), hasUse({ media }, 'clip'), hasUse({}, 'feed')]).toEqual([
      true,
      false,
      false,
    ]);
  });
});
