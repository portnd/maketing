import { describe, expect, it } from 'vitest';
import { workflowBundlerOptions, workflowsPath } from './bundler.js';

type Configuration = Parameters<typeof workflowBundlerOptions.webpackConfigHook>[0];

describe('workflowsPath', () => {
  it('points at the workflow entry point next to the module', () => {
    expect(workflowsPath('.ts')).toMatch(/\/src\/workflows\/index\.ts$/);
    expect(workflowsPath('.js')).toMatch(/\/src\/workflows\/index\.js$/);
  });
});

describe('workflowBundlerOptions', () => {
  it('maps .js specifiers to .ts sources and keeps the rest of the configuration', () => {
    const config: Configuration = {
      mode: 'development',
      resolve: { extensionAlias: { '.mjs': ['.mts'] } },
    };
    expect(workflowBundlerOptions.webpackConfigHook(config)).toEqual({
      mode: 'development',
      resolve: { extensionAlias: { '.mjs': ['.mts'], '.js': ['.ts', '.js'] } },
    });
  });

  it('works when the configuration has no resolve section', () => {
    expect(workflowBundlerOptions.webpackConfigHook({})).toEqual({
      resolve: { extensionAlias: { '.js': ['.ts', '.js'] } },
    });
  });
});
