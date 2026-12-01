import { bundleWorkflowCode, type WorkflowBundle } from '@temporalio/worker';
import { workflowBundlerOptions, workflowsPath } from '../src/bundler.js';

let bundle: Promise<WorkflowBundle> | undefined;

/**
 * The workflow code bundled once per test file, like production workers load a pre-built bundle.
 * Passing `workflowsPath` to every `Worker.create` re-runs webpack each time, which under coverage
 * on CI takes long enough to push Temporal tests past their timeouts.
 */
export function testWorkflowBundle(): Promise<WorkflowBundle> {
  bundle ??= bundleWorkflowCode({
    workflowsPath: workflowsPath('.ts'),
    ...workflowBundlerOptions,
  });
  return bundle;
}
