import { Secret } from '@agency-os/config';
import type {
  AssetRef,
  BrandId,
  ChannelAccount,
  ContentItemId,
  MediaStore,
  Publication,
  PublishingService,
} from '@agency-os/content';
import { map } from '@agency-os/kernel';
import type {
  ChannelAccountDto,
  ContentPublishingPort,
  PublicationDto,
  TenantAccessScope,
} from '../ports.js';

const toAccountDto = (account: ChannelAccount): ChannelAccountDto => ({
  channel: account.channel,
  externalId: account.externalId,
  displayName: account.displayName,
  status: account.status,
  ...(account.lastError !== null && { lastError: account.lastError }),
  autoPost: account.autoPostSince !== null,
  ...(account.autoPostSince !== null && { autoPostSince: account.autoPostSince.toISOString() }),
});

const toPublicationDto = (publication: Publication): PublicationDto => ({
  status: publication.status,
  plannedAt: publication.plannedAt.toISOString(),
  ...(publication.sentAt !== null && { sentAt: publication.sentAt.toISOString() }),
  ...(publication.retryAt !== null && { retryAt: publication.retryAt.toISOString() }),
  ...(publication.liveUrl !== null && { liveUrl: publication.liveUrl }),
  ...(publication.error !== null && { error: publication.error }),
});

/** Posting in the composition root (ADR 0053 §4). Without a key or a media folder no link opens. */
export function createContentPublishingAdapter(
  service: PublishingService,
  files: {
    readonly links: { open(token: string): AssetRef | undefined } | undefined;
    readonly store: Pick<MediaStore, 'open'> | undefined;
  },
): ContentPublishingPort {
  const brand = (scope: TenantAccessScope, brandId: string) => ({
    tenantId: scope.tenantId,
    brandId: brandId as BrandId,
  });
  const acting = (scope: TenantAccessScope, brandId: string) => ({
    ...brand(scope, brandId),
    actor: { type: 'user' as const, id: scope.userId },
  });

  return {
    async listChannels(scope, brandId) {
      return map(await service.listChannels(brand(scope, brandId)), (channels) => ({
        accounts: channels.accounts.map(toAccountDto),
        problems: channels.problems.map(({ plannedAt, ...problem }) => ({
          ...problem,
          plannedAt: plannedAt.toISOString(),
        })),
      }));
    },

    async connect(scope, brandId, { token, pageId }) {
      const command = { ...acting(scope, brandId), token: new Secret(token), pageId };
      return map(await service.connect(command), (outcome) =>
        outcome.kind === 'connected'
          ? { outcome: outcome.kind, accounts: outcome.accounts.map(toAccountDto) }
          : { outcome: outcome.kind, pages: outcome.pages.map((page) => ({ ...page })) },
      );
    },

    async setAutoPost(scope, brandId, channel, on) {
      return map(
        await service.setAutoPost({ ...acting(scope, brandId), channel, on }),
        toAccountDto,
      );
    },

    async itemPublishing(scope, brandId, itemId) {
      const ref = { ...brand(scope, brandId), itemId: itemId as ContentItemId };
      return map(await service.itemPublishing(ref), (item) => ({
        text: item.text,
        ...(item.problem !== null && { problem: item.problem }),
        ...(item.account !== null && { account: toAccountDto(item.account) }),
        willPost: item.willPost,
        ...(item.publication !== null && { publication: toPublicationDto(item.publication) }),
      }));
    },

    async markNotPosted(scope, brandId, itemId) {
      const command = { ...acting(scope, brandId), itemId: itemId as ContentItemId };
      return map(await service.markNotPosted(command), toPublicationDto);
    },

    async openLink(token) {
      const ref = files.links?.open(token);
      return ref === undefined ? undefined : files.store?.open(ref);
    },
  };
}
