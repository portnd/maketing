import {
  AppError,
  err,
  expectOk,
  ok,
  type Clock,
  type IdGenerator,
  type Result,
} from '@agency-os/kernel';
import { createHash } from 'node:crypto';
import type { Actor } from '../domain/content-item.js';
import type { MediaAssetId } from '../domain/media.js';
import {
  checkWorkshopPath,
  MAX_WORKSHOP_BYTES,
  MAX_WORKSHOP_FILE_BYTES,
  MAX_WORKSHOP_FILES,
  type WorkshopFile,
} from '../domain/workshop.js';
import type { AssetRef, MediaArchiver, MediaStore } from './media-ports.js';
import type { BrandRef, BrandSource, ContentUnitOfWork } from './ports.js';

/** A file of the house studio, the same for every brand. */
export interface HouseFile {
  readonly path: string;
  readonly byteSize: number;
  readonly sha256: string;
  open(): AsyncIterable<Uint8Array>;
}

export interface Workshop {
  /** Changes with any file, the house's included: the same version is the same folder. */
  readonly version: string;
  readonly byteSize: number;
  /** The brand's own files, by path; the house's are not listed. */
  readonly files: readonly Pick<WorkshopFile, 'path' | 'byteSize' | 'sha256'>[];
}

export interface WorkshopArchive {
  readonly version: string;
  readonly byteSize: number;
  readonly body: AsyncIterable<Uint8Array>;
}

/** A brand's workshop: what every order for a piece brings along (ADR 0059). */
export interface WorkshopService {
  describe(ref: BrandRef): Promise<Result<Workshop, AppError>>;
  /**
   * Puts a file in its place, over the one that was there. `CONFLICT` `workshop_full` or
   * `storage_quota_reached` when there is no room.
   */
  save(
    command: BrandRef & {
      readonly actor: Actor;
      readonly path: string;
      readonly body: AsyncIterable<Uint8Array>;
      /** Lower-case hex; any other bytes are refused. */
      readonly expectedSha256: string;
    },
  ): Promise<Result<WorkshopFile, AppError>>;
  /** The house studio and the brand's files as one folder in a ZIP. */
  open(ref: BrandRef & { readonly actor: Actor }): Promise<Result<WorkshopArchive, AppError>>;
}

const full = (reason: string, message: string) =>
  err(new AppError('CONFLICT', message, { details: { reason } }));

export function createWorkshopService(deps: {
  readonly uow: ContentUnitOfWork;
  readonly brands: Pick<BrandSource, 'brandExists'>;
  readonly store: MediaStore;
  readonly archiver: MediaArchiver;
  readonly house: readonly HouseFile[];
  readonly ids: IdGenerator;
  readonly clock: Clock;
  /** Bytes one workspace may keep, its media library included. */
  readonly quotaBytes: number;
}): WorkshopService {
  const versionOf = (files: readonly Pick<WorkshopFile, 'path' | 'sha256'>[]) => {
    const hash = createHash('sha256');
    for (const file of [...deps.house, ...files]) hash.update(`${file.path}\0${file.sha256}\n`);
    return hash.digest('hex').slice(0, 16);
  };
  const bytesOf = (files: readonly { readonly byteSize: number }[]) =>
    files.reduce((total, file) => total + file.byteSize, 0);
  const keyOf = (file: WorkshopFile): AssetRef => ({
    tenantId: file.tenantId,
    brandId: file.brandId,
    // The store knows files by id only, whatever table describes them.
    assetId: file.id as string as MediaAssetId,
  });
  const filesOf = async (ref: BrandRef): Promise<Result<readonly WorkshopFile[], AppError>> => {
    const [known, files] = await Promise.all([
      deps.brands.brandExists(ref),
      deps.uow.run({ tenantId: ref.tenantId }, (tx) => tx.workshop.list(ref.brandId)),
    ]);
    return known ? ok(files) : err(new AppError('NOT_FOUND', 'Brand not found'));
  };

  return {
    async describe(ref) {
      const found = await filesOf(ref);
      if (!found.ok) return found;
      const files = found.value;
      return ok({
        version: versionOf(files),
        byteSize: bytesOf(deps.house) + bytesOf(files),
        files: files.map(({ path, byteSize, sha256 }) => ({ path, byteSize, sha256 })),
      });
    },

    async save({ actor, path, body, expectedSha256, ...ref }) {
      const allowed = checkWorkshopPath(path);
      if (!allowed.ok) return allowed;
      if (!(await deps.brands.brandExists(ref))) {
        return err(new AppError('NOT_FOUND', 'Brand not found'));
      }
      const received = await deps.store.stage(body, MAX_WORKSHOP_FILE_BYTES);
      if (!received.ok) return received;
      const staged = received.value;
      try {
        if (staged.sha256 !== expectedSha256) {
          return err(
            new AppError('VALIDATION_FAILED', 'These are not the bytes the upload was made for', {
              details: { field: 'file' },
            }),
          );
        }
        const file: WorkshopFile = {
          id: deps.ids.next<'WorkshopFileId'>(),
          tenantId: ref.tenantId,
          brandId: ref.brandId,
          path,
          byteSize: staged.size,
          sha256: staged.sha256,
          savedBy: actor,
          savedAt: deps.clock.now(),
        };
        const saved = await saveRow(file, (target) => staged.commit(keyOf(target)));
        if (!saved.ok) return saved;
        // After the commit: a reader of the old row may still be on its way, a lost byte is worse.
        if (saved.value.replaced !== undefined)
          await deps.store.remove(keyOf(saved.value.replaced));
        return ok(saved.value.file);
      } finally {
        await staged.discard();
      }
    },

    async open({ actor, ...ref }) {
      const found = await filesOf(ref);
      if (!found.ok) return found;
      const files = found.value;
      const version = versionOf(files);
      // Before the first byte: a download that stops half way looks like a network fault.
      const lost = [];
      for (const file of files) {
        if ((await deps.store.blob(keyOf(file))) === undefined) lost.push(file.path);
      }
      if (lost.length > 0) {
        return err(
          new AppError('INTERNAL', 'Files of this workshop are missing; save them again', {
            details: { reason: 'workshop_files_missing', paths: lost.slice(0, 20) },
          }),
        );
      }
      await deps.uow.run({ tenantId: ref.tenantId }, async (tx) => {
        expectOk(
          await tx.effects.audit({
            occurredAt: deps.clock.now(),
            actor,
            action: 'content.workshop_downloaded',
            target: { type: 'brand', id: ref.brandId },
            metadata: { version, files: files.length },
          }),
        );
      });
      const archive = deps.archiver.archive([
        ...deps.house.map((file) => ({
          name: file.path,
          byteSize: file.byteSize,
          open: () => Promise.resolve(file.open()),
        })),
        ...files.map((file) => ({
          name: file.path,
          byteSize: file.byteSize,
          open: async () => {
            const body = await deps.store.open(keyOf(file));
            if (body === undefined) throw new Error(`The stored file ${file.id} is missing`);
            return body;
          },
        })),
      ]);
      return ok({ version, ...archive });
    },
  };

  async function saveRow(
    file: WorkshopFile,
    keepBytes: (target: WorkshopFile) => Promise<void>,
  ): Promise<Result<{ readonly file: WorkshopFile; readonly replaced?: WorkshopFile }, AppError>> {
    try {
      return await deps.uow.run({ tenantId: file.tenantId }, async (tx) => {
        await tx.media.lockLibrary();
        const files = await tx.workshop.list(file.brandId);
        const there = files.find(({ path }) => path === file.path);
        if (there?.sha256 === file.sha256) {
          // The same bytes again also mend a row whose stored copy was lost.
          if ((await deps.store.blob(keyOf(there))) === undefined) await keepBytes(there);
          return ok({ file: there });
        }
        const grows = file.byteSize - (there?.byteSize ?? 0);
        if (
          (there === undefined && files.length >= MAX_WORKSHOP_FILES) ||
          bytesOf(files) + grows > MAX_WORKSHOP_BYTES
        ) {
          return full('workshop_full', 'The workshop of this brand is full');
        }
        if ((await tx.media.usedBytes()) + grows > deps.quotaBytes) {
          return full('storage_quota_reached', 'The storage of this workspace is full');
        }
        if (there !== undefined) await tx.workshop.remove(there);
        await tx.workshop.insert(file);
        expectOk(
          await tx.effects.audit({
            occurredAt: file.savedAt,
            actor: file.savedBy,
            action: 'content.workshop_file_saved',
            target: { type: 'workshop_file', id: file.id },
            metadata: {
              brandId: file.brandId,
              path: file.path,
              bytes: file.byteSize,
              replaced: there !== undefined,
            },
          }),
        );
        // Last, so a refused row never leaves a file; the catch below covers a failed commit.
        await keepBytes(file);
        return ok({ file, ...(there !== undefined && { replaced: there }) });
      });
    } catch (error) {
      await deps.store.remove(keyOf(file));
      throw error;
    }
  }
}
