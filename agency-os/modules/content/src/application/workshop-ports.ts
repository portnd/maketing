import type { BrandId } from '../domain/content-item.js';
import type { WorkshopFile } from '../domain/workshop.js';

/** Rows of the brands' workshops (RLS); at most MAX_WORKSHOP_FILES per brand. */
export interface WorkshopFileStore {
  /** Every file of the brand, by path. */
  list(brandId: BrandId): Promise<WorkshopFile[]>;
  insert(file: WorkshopFile): Promise<void>;
  remove(file: WorkshopFile): Promise<void>;
}
