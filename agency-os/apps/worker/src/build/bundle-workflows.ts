// Build step (`pnpm build`): pre-bundles the workflow code so production workers
// start fast and run exactly the code that was reviewed and tested.
import { bundleWorkflowCode } from '@temporalio/worker';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { workflowsPath } from '../bundler.js';

const { code } = await bundleWorkflowCode({ workflowsPath: workflowsPath('.js') });
await writeFile(fileURLToPath(new URL('../workflow-bundle.js', import.meta.url)), code);
