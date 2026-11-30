import type { BundleOptions } from '@temporalio/worker';
import { fileURLToPath } from 'node:url';

/**
 * Lets the workflow bundler resolve the `.js` import specifiers our ESM
 * TypeScript uses to the `.ts` sources (tests and local runs). Production
 * workers load the pre-built bundle instead (see build/bundle-workflows.ts).
 */
export const workflowBundlerOptions: Required<Pick<BundleOptions, 'webpackConfigHook'>> = {
  webpackConfigHook: (config) => ({
    ...config,
    resolve: {
      ...config.resolve,
      extensionAlias: { ...config.resolve?.extensionAlias, '.js': ['.ts', '.js'] },
    },
  }),
};

/** The workflow entry point next to this module (`.ts` from source, `.js` from dist). */
export function workflowsPath(extension: '.ts' | '.js'): string {
  return fileURLToPath(new URL(`./workflows/index${extension}`, import.meta.url));
}
