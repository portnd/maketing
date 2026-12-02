import { uuidV7Generator, type TenantId } from '@agency-os/kernel';
import { describe, expect, it } from 'vitest';
import type { BrandId } from '../domain/question.js';
import { createFeedbackService } from './feedback-service.js';
import type { FeedbackUnitOfWork } from './ports.js';

const ref = {
  tenantId: '01938f3e-0000-7000-8000-0000000000a1' as TenantId,
  brandId: '01938f3e-0000-7000-8000-0000000000b1' as BrandId,
};

describe('feedback service failures', () => {
  it('lets a database failure through as an exception instead of turning it into a refusal', async () => {
    const broken: FeedbackUnitOfWork = {
      run: () => Promise.reject(new Error('connection reset')),
    };
    const service = createFeedbackService({
      uow: broken,
      brands: { brandExists: () => Promise.resolve(true) },
      ids: uuidV7Generator,
      clock: { now: () => new Date('2026-12-02T03:00:00.000Z') },
    });
    await expect(
      service.recordQuestion({
        ...ref,
        actor: { type: 'user', id: 'u-1' },
        input: { channel: 'line', text: 'มีที่จอดรถไหม' },
      }),
    ).rejects.toThrow('connection reset');
  });
});
