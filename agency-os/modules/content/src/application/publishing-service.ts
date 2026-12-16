import type { Secret } from '@agency-os/config';
import {
  AppError,
  err,
  expectOk,
  ok,
  type Clock,
  type IdGenerator,
  type Result,
} from '@agency-os/kernel';
import type { Actor } from '../domain/content-item.js';
import {
  composePost,
  isPostingChannel,
  postText,
  type ChannelAccount,
  type PostingChannel,
  type PostProblem,
  type Publication,
} from '../domain/publishing.js';
import { target } from './item-moves.js';
import type {
  ChannelDirectory,
  PublicationProblem,
  StoredChannelAccount,
} from './publishing-ports.js';
import type { BrandRef, BrandSource, ContentUnitOfWork, ItemRef } from './ports.js';

export const MAX_PROBLEMS = 20;

export interface ItemPublishing {
  /** The exact words that would go out. */
  readonly text: string;
  /** Why the item cannot be posted automatically; null when it can. */
  readonly problem: PostProblem | null;
  readonly account: ChannelAccount | null;
  /** The item is scheduled and will go out by itself at its planned time. */
  readonly willPost: boolean;
  readonly publication: Publication | null;
}

/** Connected, or the Pages to choose from when the token reaches several and none was named. */
export type ConnectOutcome =
  | { readonly kind: 'connected'; readonly accounts: readonly ChannelAccount[] }
  | {
      readonly kind: 'choose_page';
      readonly pages: readonly { readonly id: string; readonly name: string }[];
    };

type Acting = BrandRef & { readonly actor: Actor };

/** Connecting channels, the auto-posting switch and what happens to a post (ADR 0053 §4). */
export interface PublishingService {
  listChannels(ref: BrandRef): Promise<
    Result<
      {
        readonly accounts: readonly ChannelAccount[];
        readonly problems: readonly PublicationProblem[];
      },
      AppError
    >
  >;
  /**
   * Connects the Page a token reaches, with its Instagram account. Only the Page's own token is
   * kept, and auto-posting stays off until a person turns it on.
   */
  connect(
    command: Acting & { readonly token: Secret; readonly pageId?: string | undefined },
  ): Promise<Result<ConnectOutcome, AppError>>;
  setAutoPost(
    command: Acting & { readonly channel: PostingChannel; readonly on: boolean },
  ): Promise<Result<ChannelAccount, AppError>>;
  itemPublishing(ref: ItemRef): Promise<Result<ItemPublishing, AppError>>;
  /** A person looked and the post is not on the channel: a new time may be set. */
  markNotPosted(
    command: ItemRef & { readonly actor: Actor },
  ): Promise<Result<Publication, AppError>>;
}

const conflict = (reason: string, message: string) =>
  new AppError('CONFLICT', message, { details: { reason } });

const publicAccount = ({ credentialId: _credential, ...account }: StoredChannelAccount) => account;

export function createPublishingService(deps: {
  readonly uow: ContentUnitOfWork;
  readonly brands: BrandSource;
  readonly directory: ChannelDirectory;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}): PublishingService {
  const notFound = (what: string) => new AppError('NOT_FOUND', `${what} not found`);

  return {
    async listChannels(ref) {
      if (!(await deps.brands.brandExists(ref))) return err(notFound('Brand'));
      return deps.uow.run({ tenantId: ref.tenantId }, async (tx) =>
        ok({
          accounts: (await tx.publishing.accounts(ref.brandId)).map(publicAccount),
          problems: await tx.publishing.problems(ref.brandId, MAX_PROBLEMS),
        }),
      );
    },

    async connect(command) {
      if (!(await deps.brands.brandExists(command))) return err(notFound('Brand'));
      const pages = await deps.directory.pages(command.token);
      if (!pages.ok) return pages;
      const [only, ...others] = pages.value;
      if (only === undefined) return err(conflict('no_pages', 'The token reaches no Page'));
      if (command.pageId === undefined && others.length > 0) {
        const choices = pages.value.map(({ id, name }) => ({ id, name }));
        return ok({ kind: 'choose_page', pages: choices } as const);
      }
      const page =
        command.pageId === undefined ? only : pages.value.find(({ id }) => id === command.pageId);
      if (page === undefined) {
        return err(conflict('page_not_reached', 'The token does not reach that Page'));
      }
      const wanted: { channel: PostingChannel; externalId: string; displayName: string }[] = [
        { channel: 'facebook', externalId: page.id, displayName: page.name },
        ...(page.instagram === null
          ? []
          : [
              {
                channel: 'instagram' as const,
                externalId: page.instagram.id,
                displayName: page.instagram.name,
              },
            ]),
      ];
      return deps.uow.run({ tenantId: command.tenantId }, async (tx) => {
        const credential = await tx.credentials.store(
          page.token,
          `Facebook Page ${page.id}`,
          command.actor,
        );
        if (!credential.ok) return credential;
        const before = await tx.publishing.accounts(command.brandId);
        for (const { channel, externalId, displayName } of wanted) {
          const old = before.find((account) => account.channel === channel);
          const same = old?.externalId === externalId;
          if (old !== undefined && !same) await tx.publishing.cancelPreparing(old.id);
          const account: StoredChannelAccount = {
            id: old?.id ?? deps.ids.next<'ChannelAccountId'>(),
            tenantId: command.tenantId,
            brandId: command.brandId,
            channel,
            externalId,
            displayName,
            credentialId: credential.value,
            status: 'active',
            lastError: null,
            // A different account starts switched off: nobody agreed to post there yet.
            autoPostSince: same ? old.autoPostSince : null,
          };
          await tx.publishing.saveAccount(account, command.actor);
          expectOk(
            await tx.effects.audit({
              occurredAt: deps.clock.now(),
              actor: command.actor,
              action: 'content.channel_connected',
              target: { type: 'channel_account', id: account.id },
              metadata: { brandId: command.brandId, channel, externalId },
            }),
          );
        }
        const after = await tx.publishing.accounts(command.brandId);
        const inUse = new Set(after.map((account) => account.credentialId));
        const replaced = new Set(before.map((account) => account.credentialId));
        for (const old of replaced) {
          if (inUse.has(old)) continue;
          expectOk(await tx.credentials.revoke(old, 'replaced by a new connection', command.actor));
        }
        return ok({ kind: 'connected', accounts: after.map(publicAccount) } as const);
      });
    },

    setAutoPost: (command) =>
      deps.uow.run({ tenantId: command.tenantId }, async (tx) => {
        const account = await tx.publishing.account(command.brandId, command.channel);
        if (account === undefined) return err(notFound('Channel account'));
        if (command.on === (account.autoPostSince !== null)) return ok(publicAccount(account));
        const now = deps.clock.now();
        const changed = { ...account, autoPostSince: command.on ? now : null };
        if (!command.on) await tx.publishing.cancelPreparing(account.id);
        await tx.publishing.saveAccount(changed, command.actor);
        expectOk(
          await tx.effects.audit({
            occurredAt: now,
            actor: command.actor,
            action: command.on ? 'content.auto_post_on' : 'content.auto_post_off',
            target: { type: 'channel_account', id: account.id },
            metadata: { brandId: command.brandId, channel: command.channel },
          }),
        );
        return ok(publicAccount(changed));
      }),

    itemPublishing: (ref) =>
      deps.uow.run({ tenantId: ref.tenantId }, async (tx) => {
        const item = await tx.items.find(ref.brandId, ref.itemId);
        if (item === undefined) return err(notFound('Content item'));
        const assets = await tx.media.ofItem(ref.brandId, ref.itemId);
        const account = isPostingChannel(item.channel)
          ? await tx.publishing.account(ref.brandId, item.channel)
          : undefined;
        const plan = composePost(item, assets);
        const publication = await tx.publishing.latest(ref.brandId, ref.itemId);
        const tried = publication?.plannedAt.getTime() === item.plannedAt?.getTime();
        return ok({
          text: postText(item),
          problem: plan.ok ? null : plan.error,
          account: account === undefined ? null : publicAccount(account),
          willPost:
            plan.ok &&
            item.status === 'scheduled' &&
            item.plannedAt !== null &&
            account?.status === 'active' &&
            account.autoPostSince !== null &&
            account.autoPostSince <= item.plannedAt &&
            (!tried || publication?.status === 'preparing'),
          publication: publication ?? null,
        });
      }),

    markNotPosted: (command) =>
      deps.uow.run({ tenantId: command.tenantId }, async (tx) => {
        const item = await tx.items.findForUpdate(command.brandId, command.itemId);
        if (item === undefined) return err(notFound('Content item'));
        const open = await tx.publishing.openForUpdate(item.id);
        if (open?.status !== 'needs_check') {
          return err(conflict('nothing_to_check', 'No post of this item waits for a check'));
        }
        const settled: Publication = { ...open, status: 'failed', error: 'not_posted' };
        await tx.publishing.update(settled);
        expectOk(
          await tx.effects.audit({
            occurredAt: deps.clock.now(),
            actor: command.actor,
            action: 'content.post_checked',
            target: target(item),
            metadata: { brandId: command.brandId, publicationId: open.id, posted: false },
          }),
        );
        return ok(settled);
      }),
  };
}
