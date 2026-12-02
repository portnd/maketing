import type { Id } from '@agency-os/kernel';

export type BrandId = Id<'BrandId'>;
export type BudgetProposalId = Id<'BudgetProposalId'>;

export type ActorType = 'user' | 'agent' | 'system';
export const ACTOR_TYPES: readonly ActorType[] = ['user', 'agent', 'system'];

/** Who did something: a person, an agent or the system (audit actor shape). */
export interface Actor {
  readonly type: ActorType;
  readonly id: string;
}
