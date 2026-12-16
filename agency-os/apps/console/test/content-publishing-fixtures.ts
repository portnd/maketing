import type {
  ChannelAccount,
  ItemPublishing,
  PostingProblem,
} from '../src/server/api/content-publishing-client';
import { ITEM } from './content-media-fixtures';

export const account = (overrides: Partial<ChannelAccount> = {}): ChannelAccount => ({
  channel: 'facebook',
  externalId: '100',
  displayName: 'ร้านหลังคา',
  status: 'active',
  autoPost: false,
  ...overrides,
});

export const problem = (overrides: Partial<PostingProblem> = {}): PostingProblem => ({
  itemId: ITEM,
  title: 'ราคาหลังคาเมทัลชีท',
  channel: 'facebook',
  status: 'needs_check',
  error: 'unknown_outcome',
  plannedAt: '2026-12-17T04:00:00.000Z',
  ...overrides,
});

export const publication = (
  overrides: Partial<NonNullable<ItemPublishing['publication']>> = {},
): NonNullable<ItemPublishing['publication']> => ({
  status: 'published',
  plannedAt: '2026-12-17T04:00:00.000Z',
  ...overrides,
});
