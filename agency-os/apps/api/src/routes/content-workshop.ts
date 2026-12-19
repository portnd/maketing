import { MAX_WORKSHOP_FILES, MAX_WORKSHOP_PATH_CHARS } from '@agency-os/content';
import { AppError } from '@agency-os/kernel';
import type { FastifyReply } from 'fastify';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { Readable } from 'node:stream';
import { z } from 'zod';
import { access, requireTenantScope } from '../http/access.js';
import { WORKSHOP_PATH } from '../http/upload-path.js';
import type { ContentWorkshopPort } from '../ports.js';

const brandParams = z.object({ tenantId: z.uuid(), brandId: z.uuid() });
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const path = z
  .string()
  .min(1)
  .max(MAX_WORKSHOP_PATH_CHARS)
  .describe('Where the file lies in the folder, e.g. `pictures/hand.jpg`');
const fileView = z.object({ path: z.string(), byteSize: z.number().int(), sha256: z.string() });
const ticketParams = z.object({ ticket: z.string().regex(/^[A-Za-z0-9_-]{100,400}$/) });

/**
 * A brand's workshop (ADR 0063): the folder every worker starts from. The signed-in person gets
 * short-lived addresses; the bytes go to and from those, so no credential meets a command line.
 */
export const contentWorkshopRoutes: FastifyPluginCallbackZod<{
  workshop: ContentWorkshopPort;
}> = (app, { workshop }, done) => {
  const base = '/v1/tenants/:tenantId/brands/:brandId/content/workshop';
  const unwrap = <T>(result: { ok: true; value: T } | { ok: false; error: Error }): T => {
    if (!result.ok) throw result.error;
    return result.value;
  };

  app.get(
    base,
    {
      config: { access: access.tenant('content.draft.read') },
      schema: {
        summary: "What a brand's workshop holds",
        description: "The brand's own files, without those of the house studio.",
        tags: ['content'],
        params: brandParams,
        response: {
          200: z.object({
            version: z.string(),
            byteSize: z.number().int(),
            files: z.array(fileView),
          }),
        },
      },
    },
    async (request) =>
      unwrap(
        await workshop.describe(requireTenantScope(request.principal), request.params.brandId),
      ),
  );

  app.post(
    `${base}/downloads`,
    {
      config: { access: access.tenant('content.write') },
      schema: {
        summary: "Get an address to download a brand's workshop from",
        description:
          'A ZIP with the house studio (`guide/`, `engine/`) and the files of the brand. The ' +
          'address opens for 15 minutes. The same `version` is the same folder.',
        tags: ['content'],
        params: brandParams,
        response: {
          201: z.object({
            downloadUrl: z.string(),
            expiresAt: z.iso.datetime(),
            version: z.string(),
            byteSize: z.number().int(),
            files: z.number().int().describe("The brand's own files; 0 before it has a workshop"),
          }),
        },
      },
    },
    async (request, reply) =>
      reply
        .code(201)
        .send(
          unwrap(
            await workshop.createDownload(
              requireTenantScope(request.principal),
              request.params.brandId,
            ),
          ),
        ),
  );

  app.post(
    `${base}/uploads`,
    {
      config: { access: access.tenant('content.write') },
      schema: {
        summary: "Get an address that puts one file in a brand's workshop",
        description:
          'The address takes a `PUT` of exactly the file with this SHA-256 ' +
          '(`application/octet-stream`, at most 50 MB) for 15 minutes and puts it at `path`, over ' +
          'the file that was there. With `replaces` (the SHA-256 of the file as the sender last ' +
          'read it, or `new`), 409 `workshop_file_changed` when another worker saved it ' +
          'meanwhile, here or at the PUT. 400 `path_invalid`, `path_reserved` (`engine/` and ' +
          '`guide/` belong to the house) or `type_not_allowed`.',
        tags: ['content'],
        params: brandParams,
        body: z.strictObject({
          path,
          sha256,
          replaces: z.union([sha256, z.literal('new')]).optional(),
        }),
        response: { 201: z.object({ uploadUrl: z.string(), expiresAt: z.iso.datetime() }) },
      },
    },
    async (request, reply) =>
      reply.code(201).send(
        unwrap(
          await workshop.createUpload(
            requireTenantScope(request.principal),
            request.params.brandId,
            {
              path: request.body.path,
              sha256: request.body.sha256,
              ...(request.body.replaces !== undefined && { replaces: request.body.replaces }),
            },
          ),
        ),
      ),
  );

  app.get(
    `${base}/file`,
    {
      config: { access: access.tenant('content.draft.read') },
      schema: {
        summary: "Read a text file of a brand's workshop as it is now",
        description:
          'For a worker that adds lines to a file others change too (`STANDARD.md`, ' +
          '`pictures/library.json`): read it, add, and save it with `replaces` set to this ' +
          '`sha256`. Text files (md, txt, json, js, mjs) up to 1 MB; 400 `not_text`, 404 when ' +
          'there is no such file.',
        tags: ['content'],
        params: brandParams,
        querystring: z.object({ path }),
        response: {
          200: z.object({ path: z.string(), sha256: z.string(), text: z.string() }),
        },
      },
    },
    async (request) =>
      unwrap(
        await workshop.readText(
          requireTenantScope(request.principal),
          request.params.brandId,
          request.query.path,
        ),
      ),
  );

  // The signed ticket is the authorization of the public routes: one brand, a quarter of an hour.
  const send = async (
    reply: FastifyReply,
    opened: Awaited<ReturnType<ContentWorkshopPort['open']>>,
  ) => {
    if (opened === undefined) throw new AppError('NOT_FOUND', 'No such download');
    const archive = unwrap(opened);
    return reply
      .type('application/zip')
      .header('content-length', archive.byteSize)
      .header('content-disposition', 'attachment; filename="workshop.zip"')
      .header('cache-control', 'private, no-store')
      .send(Readable.from(archive.body));
  };
  app.get(
    `${WORKSHOP_PATH}/:ticket`,
    { config: { access: access.public() }, schema: { hide: true, params: ticketParams } },
    async (request, reply) => send(reply, await workshop.open(request.params.ticket)),
  );
  // The same folder without the files a worker already keeps (engine/fetch.mjs): the ZIP's
  // `.workshop.json` lists every file, so the worker lays out the rest from its own copies.
  app.post(
    `${WORKSHOP_PATH}/:ticket`,
    {
      config: { access: access.public() },
      schema: {
        hide: true,
        params: ticketParams,
        // the house's files and the brand's, each at most once
        body: z.strictObject({ have: z.array(sha256).max(MAX_WORKSHOP_FILES * 2) }),
      },
    },
    async (request, reply) =>
      send(reply, await workshop.open(request.params.ticket, request.body.have)),
  );

  const uploads: FastifyPluginCallbackZod = (upload, _options, registered) => {
    upload.removeAllContentTypeParsers();
    upload.addContentTypeParser('application/octet-stream', (_request, payload, parsed) => {
      parsed(null, payload);
    });
    upload.put(
      `${WORKSHOP_PATH}/:ticket`,
      {
        config: { access: access.public() },
        schema: { hide: true, params: ticketParams, response: { 201: fileView } },
      },
      async (request, reply) => {
        const saved = await workshop.acceptUpload(
          request.params.ticket,
          (request.body as Readable | undefined) ?? Readable.from([]),
        );
        if (saved === undefined) throw new AppError('NOT_FOUND', 'No such upload');
        return reply.code(201).send(unwrap(saved));
      },
    );
    registered();
  };
  void app.register(uploads);

  done();
};
