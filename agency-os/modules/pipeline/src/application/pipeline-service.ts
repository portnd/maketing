import {
  createRecordsService,
  type PipelineServiceDependencies,
  type RecordsService,
} from './records-service.js';
import { createReviewService, type ReviewService } from './review-service.js';

/** The pipeline's use cases: records (ICP, accounts, contacts, deals, forecast) and reviews. */
export type PipelineService = RecordsService & ReviewService;

export function createPipelineService(deps: PipelineServiceDependencies): PipelineService {
  return { ...createRecordsService(deps), ...createReviewService(deps) };
}
