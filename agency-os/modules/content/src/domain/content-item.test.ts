import type { TenantId, UserId } from '@agency-os/kernel';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  allowedActions,
  BODY_LIMITS,
  checkGoalFits,
  CLIENT_VISIBLE_STATUSES,
  CONTENT_ACTIONS,
  CONTENT_GOALS,
  CONTENT_FORMATS,
  CONTENT_STATUSES,
  createContentItem,
  editContentItem,
  FORMAT_CHANNELS,
  httpsUrl,
  isEditable,
  isReady,
  isVisibleTo,
  MAX_HASHTAGS,
  MAX_MEDIA_LINKS,
  recordGuardrailCheck,
  transition,
  TRANSITIONS,
  validateContentFields,
  type BrandId,
  type ContentCommand,
  type ContentFieldsInput,
  type ContentItem,
  type ContentItemId,
  type ContentStatus,
} from './content-item.js';
import type { GuardrailCheck } from './guardrails.js';

const NOW = new Date('2026-12-02T03:00:00.000Z');
const LATER = new Date('2026-12-03T03:00:00.000Z');
const REVIEWER = '01938f3e-0000-7000-8000-0000000000a1' as UserId;
const WRITER = { type: 'agent' as const, id: 'claude-chat' };
const CHECK: GuardrailCheck = {
  profileVersion: 2,
  checkedAt: NOW,
  findings: [],
  missingDisclaimers: [],
  truncated: false,
};

const input = (overrides: ContentFieldsInput = {}): ContentFieldsInput => ({
  format: 'caption',
  channel: 'instagram',
  audience: 'b2c',
  language: 'th',
  title: 'Sound bath วันอาทิตย์',
  body: 'มาพักกับเสียงชามร้อง 60 นาที',
  ...overrides,
});

function newItem(status: 'idea' | 'draft' = 'draft', overrides: ContentFieldsInput = {}) {
  const created = createContentItem(input(overrides), {
    id: '01938f3e-0000-7000-8000-0000000000c1' as ContentItemId,
    tenantId: '01938f3e-0000-7000-8000-000000000001' as TenantId,
    brandId: '01938f3e-0000-7000-8000-000000000003' as BrandId,
    createdBy: WRITER,
    now: NOW,
    status,
  });
  if (!created.ok) throw created.error;
  return created.value;
}

const failure = (result: { ok: boolean; error?: unknown }) =>
  result.ok ? undefined : result.error;

describe('validateContentFields', () => {
  it('normalises a draft: one-line title, LF body, hashtags without # and unique, https links', () => {
    const fields = validateContentFields(
      input({
        title: '  Sound \n bath  ',
        body: '  บรรทัด 1\r\nบรรทัด 2  ',
        hashtags: ['#SoundBath', 'soundbath', ' ##ผ่อนคลาย ', 'sound_bath_2026'],
        mediaNotes: '   ',
        mediaLinks: ['https://drive.example.com/a ', 'https://drive.example.com/a'],
        plannedAt: LATER,
      }),
    );
    expect(fields).toEqual({
      ok: true,
      value: {
        format: 'caption',
        channel: 'instagram',
        audience: 'b2c',
        language: 'th',
        title: 'Sound bath',
        body: 'บรรทัด 1\nบรรทัด 2',
        hashtags: ['SoundBath', 'ผ่อนคลาย', 'sound_bath_2026'],
        mediaNotes: null,
        mediaLinks: ['https://drive.example.com/a'],
        plannedAt: LATER,
        goal: null,
        hook: null,
        hookType: null,
        trendSignalIds: [],
        variantGroup: null,
        variantLabel: null,
        personaId: null,
      },
    });
  });

  it.each([
    [{ format: 'tweet' }, 'format'],
    [{ channel: 'myspace' }, 'channel'],
    [{ format: 'gbp_post', channel: 'instagram' }, 'channel'],
    [{ format: 'blog_post', channel: 'facebook' }, 'channel'],
    [{ audience: 'everyone' }, 'audience'],
    [{ language: 'fr' }, 'language'],
    [{ title: '   ' }, 'title'],
    [{ title: 'ก'.repeat(201) }, 'title'],
    [{ body: 'ก'.repeat(BODY_LIMITS.caption + 1) }, 'body'],
    [{ format: 'gbp_post', channel: 'google_business', body: 'a'.repeat(1_501) }, 'body'],
    [{ hashtags: ['two words'] }, 'hashtags'],
    [{ hashtags: ['#'] }, 'hashtags'],
    [{ hashtags: ['emoji🙂'] }, 'hashtags'],
    [{ hashtags: ['a'.repeat(101)] }, 'hashtags'],
    [
      { hashtags: Array.from({ length: MAX_HASHTAGS + 1 }, (_, i) => `tag${String(i)}`) },
      'hashtags',
    ],
    [{ mediaNotes: 'ก'.repeat(2_001) }, 'mediaNotes'],
    [{ mediaLinks: ['http://drive.example.com/a'] }, 'mediaLinks'],
    [{ mediaLinks: ['javascript:alert(1)'] }, 'mediaLinks'],
    [{ mediaLinks: ['https://exa mple.com'] }, 'mediaLinks'],
    [{ mediaLinks: [`https://example.com/${'a'.repeat(2_048)}`] }, 'mediaLinks'],
    [
      {
        mediaLinks: Array.from(
          { length: MAX_MEDIA_LINKS + 1 },
          (_, i) => `https://example.com/${String(i)}`,
        ),
      },
      'mediaLinks',
    ],
    [{ plannedAt: new Date('nope') }, 'plannedAt'],
  ] as const)('rejects %o, naming %s and never the value', (overrides, field) => {
    const result = validateContentFields(input(overrides));
    expect(failure(result)).toMatchObject({ code: 'VALIDATION_FAILED', details: { field } });
  });

  it('counts body characters as code points, like PostgreSQL', () => {
    const astral = '𝄞'.repeat(BODY_LIMITS.story);
    const result = validateContentFields(input({ format: 'story', body: astral }));
    expect(result.ok).toBe(true);
  });

  it('accepts every format on each channel it is made for, and an empty body', () => {
    for (const format of CONTENT_FORMATS) {
      for (const channel of FORMAT_CHANNELS[format]) {
        expect(validateContentFields(input({ format, channel, body: '' })).ok).toBe(true);
      }
    }
  });

  it('fills left-out fields from the base and lets null clear notes and the plan', () => {
    const base = newItem('draft', { mediaNotes: 'ใช้คลิป session', plannedAt: LATER });
    const fields = validateContentFields({ title: 'ใหม่', mediaNotes: null, plannedAt: null }, base);
    expect(fields).toMatchObject({
      ok: true,
      value: { title: 'ใหม่', body: base.body, mediaNotes: null, plannedAt: null },
    });
    expect(validateContentFields({}, base)).toMatchObject({
      ok: true,
      value: { mediaNotes: 'ใช้คลิป session', plannedAt: LATER },
    });
  });
});

describe('httpsUrl', () => {
  it('returns the canonical https URL or nothing', () => {
    expect(httpsUrl(' https://Example.com/a b')).toBeUndefined();
    expect(httpsUrl('https://Example.com/path')).toBe('https://example.com/path');
    expect(httpsUrl('ftp://example.com')).toBeUndefined();
    expect(httpsUrl('not a url')).toBeUndefined();
    expect(httpsUrl('')).toBeUndefined();
  });
});

describe('creating and editing', () => {
  it('creates an idea or a draft with nothing reviewed yet', () => {
    expect(newItem('idea')).toMatchObject({
      status: 'idea',
      guardrailCheck: null,
      review: null,
      decision: null,
      liveUrl: null,
      createdBy: WRITER,
      createdAt: NOW,
    });
    expect(
      failure(
        createContentItem(input({ title: '' }), {
          id: 'x' as ContentItemId,
          tenantId: 't' as TenantId,
          brandId: 'b' as BrandId,
          createdBy: WRITER,
          now: NOW,
          status: 'draft',
        }),
      ),
    ).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('edits the words while the item is being written and drops the stale check', () => {
    const checked = recordGuardrailCheck(newItem(), CHECK, NOW);
    if (!checked.ok) throw checked.error;
    const edited = editContentItem(checked.value, { body: 'ใหม่' }, LATER);
    expect(edited).toMatchObject({
      ok: true,
      value: { body: 'ใหม่', guardrailCheck: null, updatedAt: LATER },
    });
    expect(failure(editContentItem(newItem(), { title: '' }, LATER))).toMatchObject({
      code: 'VALIDATION_FAILED',
    });
  });

  it.each(['in_review', 'approved', 'scheduled', 'published', 'archived'] as const)(
    'refuses to edit or check a %s item',
    (status) => {
      const item: ContentItem = { ...newItem(), status };
      expect(failure(editContentItem(item, { body: 'x' }, LATER))).toMatchObject({
        code: 'CONFLICT',
        details: { status, action: 'edit' },
      });
      expect(failure(recordGuardrailCheck(item, CHECK, LATER))).toMatchObject({
        code: 'CONFLICT',
        details: { status, action: 'check' },
      });
    },
  );
});

describe('transition', () => {
  const submit: ContentCommand = {
    action: 'submit',
    check: CHECK,
    approvalId: '01938f3e-0000-7000-8000-0000000000e1',
    by: WRITER,
  };

  function walk(item: ContentItem, ...commands: ContentCommand[]): ContentItem {
    let current = item;
    for (const command of commands) {
      const moved = transition(current, command, NOW);
      if (!moved.ok) throw moved.error;
      current = moved.value;
    }
    return current;
  }

  it('runs the happy path from idea to archived', () => {
    const item = walk(
      newItem('idea'),
      { action: 'start_draft' },
      submit,
      { action: 'approve', by: REVIEWER, side: 'team' },
      { action: 'schedule', plannedAt: LATER },
      { action: 'publish', liveUrl: 'https://www.instagram.com/p/abc/', publishedAt: NOW },
      { action: 'archive' },
    );
    expect(item).toMatchObject({
      status: 'archived',
      plannedAt: LATER,
      liveUrl: 'https://www.instagram.com/p/abc/',
      publishedAt: NOW,
      decision: { outcome: 'approved', by: REVIEWER, side: 'team', at: NOW, comment: null },
      teamPass: null,
      review: { approvalId: submit.approvalId, submittedBy: WRITER, submittedAt: NOW },
      guardrailCheck: CHECK,
    });
  });

  it('sends work back with a comment, then takes it again and clears the old decision', () => {
    const back = walk(newItem(), submit, {
      action: 'request_changes',
      by: REVIEWER,
      side: 'team',
      comment: '  ตัดคำว่า "รักษา" ออก  ',
    });
    expect(back).toMatchObject({
      status: 'changes_requested',
      decision: { outcome: 'changes_requested', comment: 'ตัดคำว่า "รักษา" ออก' },
    });
    expect(walk(back, submit)).toMatchObject({ status: 'in_review', decision: null });
  });

  it('revises approved words back to a draft without the approval', () => {
    const approved = walk(newItem(), submit, {
      action: 'approve',
      by: REVIEWER,
      side: 'team',
      comment: 'ดี',
    });
    expect(approved.decision?.comment).toBe('ดี');
    expect(walk(approved, { action: 'revise' })).toMatchObject({
      status: 'draft',
      review: null,
      decision: null,
    });
    const scheduled = walk(approved, { action: 'schedule', plannedAt: LATER });
    expect(walk(scheduled, { action: 'unschedule' })).toMatchObject({
      status: 'approved',
      plannedAt: LATER,
    });
  });

  it.each([
    ['an empty body', newItem('draft', { body: '' }), submit, 'body'],
    [
      'changes without a comment',
      walk(newItem(), submit),
      { action: 'request_changes', by: REVIEWER, side: 'team', comment: '   ' },
      'comment',
    ],
    [
      'a comment over 2,000 characters',
      walk(newItem(), submit),
      { action: 'approve', by: REVIEWER, side: 'team', comment: 'ก'.repeat(2_001) },
      'comment',
    ],
    [
      'a schedule in the past',
      walk(newItem(), submit, { action: 'approve', by: REVIEWER, side: 'team' }),
      { action: 'schedule', plannedAt: NOW },
      'plannedAt',
    ],
    [
      'an invalid schedule time',
      walk(newItem(), submit, { action: 'approve', by: REVIEWER, side: 'team' }),
      { action: 'schedule', plannedAt: new Date('x') },
      'plannedAt',
    ],
    [
      'a live URL that is not https',
      walk(newItem(), submit, { action: 'approve', by: REVIEWER, side: 'team' }),
      { action: 'publish', liveUrl: 'http://instagram.com/p/1', publishedAt: NOW },
      'liveUrl',
    ],
    [
      'a publish time in the future',
      walk(newItem(), submit, { action: 'approve', by: REVIEWER, side: 'team' }),
      { action: 'publish', liveUrl: 'https://instagram.com/p/1', publishedAt: LATER },
      'publishedAt',
    ],
  ] as const)('refuses %s', (_name, item, command, field) => {
    expect(failure(transition(item, command, NOW))).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { field },
    });
  });

  it('refuses an action that does not leave from the status, naming both', () => {
    expect(failure(transition(newItem('idea'), submit, NOW))).toMatchObject({
      code: 'CONFLICT',
      details: { status: 'idea', action: 'submit' },
    });
    expect(failure(transition(walk(newItem(), submit), { action: 'archive' }, NOW))).toMatchObject({
      code: 'CONFLICT',
      details: { status: 'in_review', action: 'archive' },
    });
  });

  it('lists what can happen next from each status, and nothing after archived', () => {
    expect(allowedActions('in_review')).toEqual(['pass_to_client', 'approve', 'request_changes']);
    expect(allowedActions('client_review')).toEqual(['approve', 'request_changes']);
    expect(allowedActions('published')).toEqual(['archive']);
    expect(allowedActions('archived')).toEqual([]);
    expect(CONTENT_ACTIONS).toHaveLength(10);
  });

  it('lets the team look first, then the client decide', () => {
    const pass: ContentCommand = { action: 'pass_to_client', by: REVIEWER };
    const waiting = walk(newItem(), submit, pass);
    expect(waiting).toMatchObject({
      status: 'client_review',
      teamPass: { by: REVIEWER, at: NOW },
      decision: null,
    });
    expect(failure(transition(waiting, { action: 'archive' }, NOW))).toMatchObject({
      code: 'CONFLICT',
    });
    const client = { by: REVIEWER, side: 'client' } as const;
    const approved = walk(waiting, { action: 'approve', ...client });
    expect(approved).toMatchObject({
      status: 'approved',
      teamPass: { by: REVIEWER },
      decision: { outcome: 'approved', side: 'client' },
    });
    expect(walk(approved, { action: 'revise' }).teamPass).toBeNull();

    // Sent back by the client, the next round starts with the team again.
    const back = walk(waiting, { action: 'request_changes', ...client, comment: 'เปลี่ยนรูปแรก' });
    expect(back.decision).toMatchObject({ outcome: 'changes_requested', side: 'client' });
    expect(walk(back, submit)).toMatchObject({ status: 'in_review', teamPass: null });
  });

  it("refuses the client's decision before the team has passed the item", () => {
    const inReview = walk(newItem(), submit);
    for (const command of [
      { action: 'approve', by: REVIEWER, side: 'client' },
      { action: 'request_changes', by: REVIEWER, side: 'client', comment: 'x' },
    ] as const) {
      expect(failure(transition(inReview, command, NOW))).toMatchObject({
        code: 'CONFLICT',
        details: { status: 'in_review', action: command.action },
      });
    }
  });

  it('shows and offers the client only what is its own', () => {
    expect(CONTENT_STATUSES.filter((status) => isVisibleTo('client', status))).toEqual([
      ...CLIENT_VISIBLE_STATUSES,
    ]);
    expect(CONTENT_STATUSES.every((status) => isVisibleTo('team', status))).toBe(true);
    for (const status of CONTENT_STATUSES) {
      expect(allowedActions(status, 'client')).toEqual(
        status === 'client_review' ? ['approve', 'request_changes'] : [],
      );
    }
    expect(CONTENT_STATUSES.filter(isReady)).toEqual(['approved', 'scheduled', 'published']);
  });

  // A command generator that only builds valid payloads, so the table alone decides.
  const command = fc.oneof(
    fc.constant<ContentCommand>({ action: 'start_draft' }),
    fc.constant<ContentCommand>(submit),
    fc.constant<ContentCommand>({ action: 'approve', by: REVIEWER, side: 'team' }),
    fc.constant<ContentCommand>({
      action: 'request_changes',
      by: REVIEWER,
      side: 'team',
      comment: 'แก้',
    }),
    fc.constant<ContentCommand>({ action: 'pass_to_client', by: REVIEWER }),
    fc.constant<ContentCommand>({ action: 'approve', by: REVIEWER, side: 'client' }),
    fc.constant<ContentCommand>({ action: 'schedule', plannedAt: LATER }),
    fc.constant<ContentCommand>({ action: 'unschedule' }),
    fc.constant<ContentCommand>({
      action: 'publish',
      liveUrl: 'https://example.com/p',
      publishedAt: NOW,
    }),
    fc.constant<ContentCommand>({ action: 'archive' }),
    fc.constant<ContentCommand>({ action: 'revise' }),
  );

  /** What every stored item must satisfy; the database CHECKs say the same. */
  function expectInvariants(item: ContentItem): void {
    if (item.status === 'scheduled') expect(item.plannedAt).not.toBeNull();
    if (item.status === 'published') expect(item.liveUrl).not.toBeNull();
    expect(item.liveUrl === null).toBe(item.publishedAt === null);
    if (item.decision?.side === 'client') expect(item.teamPass).not.toBeNull();
    if (item.status === 'in_review' || item.status === 'client_review') {
      expect(item.teamPass === null).toBe(item.status === 'in_review');
      expect(item.review).not.toBeNull();
      expect(item.guardrailCheck).not.toBeNull();
      expect(item.decision).toBeNull();
    }
    if (['approved', 'scheduled', 'published'].includes(item.status)) {
      expect(item.decision?.outcome).toBe('approved');
      expect(item.review).not.toBeNull();
    }
    if (item.status === 'changes_requested') {
      expect(item.decision).toMatchObject({ outcome: 'changes_requested' });
      expect(item.decision?.comment).not.toBeNull();
    }
  }

  it('follows the table and keeps every invariant for any sequence of commands (property)', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('idea' as const, 'draft' as const),
        fc.array(command, { maxLength: 30 }),
        (start, commands) => {
          let item = newItem(start);
          for (const next of commands) {
            const moved = transition(item, next, NOW);
            const tooEarly =
              'side' in next && next.side === 'client' && item.status !== 'client_review';
            const legal = !tooEarly && TRANSITIONS[next.action].from.includes(item.status);
            expect(moved.ok ? moved.value.status : 'refused').toBe(
              legal ? TRANSITIONS[next.action].to : 'refused',
            );
            item = moved.ok ? moved.value : item;
            expectInvariants(item);
          }
          expect(item.status !== 'archived' || allowedActions(item.status).length === 0).toBe(true);
        },
      ),
    );
  });

  it('reaches every status from an idea, and archived is the only dead end', () => {
    const reached = new Set<ContentStatus>(['idea']);
    const queue: ContentStatus[] = ['idea'];
    for (let status = queue.shift(); status !== undefined; status = queue.shift()) {
      for (const action of allowedActions(status)) {
        const next = TRANSITIONS[action].to;
        if (!reached.has(next)) {
          reached.add(next);
          queue.push(next);
        }
      }
    }
    expect([...reached].sort()).toEqual([...CONTENT_STATUSES].sort());
    expect(CONTENT_STATUSES.filter((status) => allowedActions(status).length === 0)).toEqual([
      'archived',
    ]);
  });

  it('allows editing exactly where no review is pending or given', () => {
    expect(CONTENT_STATUSES.filter(isEditable)).toEqual(['idea', 'draft', 'changes_requested']);
  });
});

describe('the creator brief (ADR 0040)', () => {
  const TREND = '01938f3e-0000-7000-8000-0000000000f1';
  const briefOf = (item: ContentItem) => ({
    goal: item.goal,
    hook: item.hook,
    hookType: item.hookType,
    trendSignalIds: item.trendSignalIds,
    variantGroup: item.variantGroup,
    variantLabel: item.variantLabel,
    personaId: item.personaId,
  });
  const EMPTY = {
    goal: null,
    hook: null,
    hookType: null,
    trendSignalIds: [],
    variantGroup: null,
    variantLabel: null,
    personaId: null,
  };

  it('is empty by default and normalises what it is given', () => {
    expect(briefOf(newItem())).toEqual(EMPTY);
    const item = newItem('draft', {
      goal: 'line_add',
      hook: '  นอนดึก\n ทุกคืน?  ',
      hookType: 'question',
      trendSignalIds: [TREND.toUpperCase(), ` ${TREND} `],
      variantGroup: ' Dec-Sleep ',
      variantLabel: 'B',
      personaId: ` ${TREND.toUpperCase()} `,
    });
    expect(briefOf(item)).toEqual({
      goal: 'line_add',
      hook: 'นอนดึก ทุกคืน?',
      hookType: 'question',
      trendSignalIds: [TREND],
      variantGroup: 'dec-sleep',
      variantLabel: 'b',
      personaId: TREND,
    });
  });

  it('keeps fields an edit leaves out, clears them with null and drops the label with the group', () => {
    const item = newItem('draft', {
      goal: 'b2b_quote',
      hook: 'HR ต้องรู้',
      hookType: 'how_to',
      variantGroup: 'g1',
      variantLabel: 'a',
      personaId: TREND,
    });
    const kept = editContentItem(item, { title: 'ใหม่' }, LATER);
    expect(kept.ok && briefOf(kept.value)).toMatchObject({
      goal: 'b2b_quote',
      variantLabel: 'a',
      personaId: TREND,
    });
    const cleared = editContentItem(
      item,
      { goal: null, hook: null, hookType: null, variantGroup: null, personaId: null },
      LATER,
    );
    expect(cleared.ok && briefOf(cleared.value)).toEqual(EMPTY);
    const blankHook = editContentItem(item, { hook: '   ' }, LATER);
    expect(blankHook.ok && blankHook.value.hook).toBeNull();
  });

  it.each([
    [{ goal: 'fame' }, 'goal'],
    [{ hookType: 'pun' }, 'hookType'],
    [{ hook: 'ก'.repeat(301) }, 'hook'],
    [{ trendSignalIds: ['not-a-uuid'] }, 'trendSignalIds'],
    [
      {
        trendSignalIds: Array.from(
          { length: 6 },
          (_, i) => `01938f3e-0000-7000-8000-00000000000${String(i)}`,
        ),
      },
      'trendSignalIds',
    ],
    [{ variantGroup: '-starts-with-dash' }, 'variantGroup'],
    [{ variantGroup: 'x'.repeat(61) }, 'variantGroup'],
    [{ variantLabel: 'a' }, 'variantLabel'],
    [{ variantGroup: 'g1', variantLabel: 'a-b' }, 'variantLabel'],
    [{ personaId: 'not-a-uuid' }, 'personaId'],
  ] as const)('refuses %o (%s)', (overrides, field) => {
    const result = validateContentFields(input(overrides));
    expect(result).toMatchObject({ ok: false, error: { details: { field } } });
  });

  it('accepts at most five distinct trend signals and a hook of exactly 300 characters', () => {
    const five = Array.from(
      { length: 5 },
      (_, i) => `01938f3e-0000-7000-8000-00000000000${String(i)}`,
    );
    const result = validateContentFields(input({ trendSignalIds: five, hook: 'ก'.repeat(300) }));
    expect(result.ok && result.value.trendSignalIds).toHaveLength(5);
  });
});

describe('checkGoalFits (ADR 0049)', () => {
  const solar = [
    'quote_request',
    'line_add',
    'phone_call',
    'form_lead',
    'b2b_quote',
    'awareness',
  ] as const;

  it('takes every conversion of the closed set as a goal', () => {
    expect(CONTENT_GOALS).toEqual([
      'line_add',
      'booking_request',
      'quote_request',
      'b2b_quote',
      'phone_call',
      'form_lead',
      'purchase',
      'awareness',
    ]);
  });

  it("accepts a goal of the brand's playbook and no goal at all", () => {
    expect(checkGoalFits('quote_request', solar)).toBeUndefined();
    expect(checkGoalFits('awareness', solar)).toBeUndefined();
    expect(checkGoalFits(null, solar)).toBeUndefined();
  });

  it('refuses a goal outside the playbook with the allowed list', () => {
    const error = checkGoalFits('booking_request', solar);
    expect(error?.code).toBe('CONFLICT');
    expect(error?.details).toEqual({
      reason: 'goal_not_in_playbook',
      field: 'goal',
      goal: 'booking_request',
      allowed: [...solar],
    });
  });

  it('lets an item keep the goal it already had', () => {
    expect(checkGoalFits('booking_request', solar, 'booking_request')).toBeUndefined();
    expect(checkGoalFits('purchase', solar, 'booking_request')?.code).toBe('CONFLICT');
  });
});
