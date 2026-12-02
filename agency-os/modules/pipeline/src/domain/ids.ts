import type { Id } from '@agency-os/kernel';

export type BrandId = Id<'BrandId'>;
export type AccountId = Id<'AccountId'>;
export type ContactId = Id<'ContactId'>;
export type DealId = Id<'DealId'>;
export type OutreachDraftId = Id<'OutreachDraftId'>;
export type ProposalId = Id<'ProposalId'>;

/** Who did something: a person, an agent or the system. */
export interface ActorRef {
  readonly type: 'user' | 'agent' | 'system';
  readonly id: string;
}
