/**
 * Writes evals/analyst.jsonl from the fixture (evals/analyst-cases.ts). Run after changing the
 * fixture or the cases: pnpm --filter @agency-os/analytics eval:build
 */
import { writeFileSync } from 'node:fs';
import { renderDataset } from '../evals/analyst-cases.js';
import { DATASET_PATH } from '../evals/analyst.suite.js';

writeFileSync(DATASET_PATH, renderDataset());
console.log(`wrote ${DATASET_PATH.pathname}`);
