// @ts-check
import js from '@eslint/js';
import vitest from '@vitest/eslint-plugin';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

/** Files allowed to read process.env directly (composition roots and config loading only). */
const ENV_ALLOWED = [
  'platform/config/src/**',
  'apps/*/src/main.ts',
  '**/scripts/**',
  '**/test/**',
  'apps/*/e2e/**',
];

/** Layers that must stay pure: no wall-clock or randomness — inject Clock / IdGenerator instead. */
const PURE_LAYERS = [
  'platform/kernel/src/**',
  'modules/*/src/domain/**',
  'platform/audit/src/domain/**',
];

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      '**/reports/mutation/**',
      '**/.turbo/**',
      '**/.stryker-tmp/**',
      'infra/**',
      'platform/db/src/generated/**',
      'apps/console/src/server/api/schema.ts',
      '**/.next/**',
      '**/next-env.d.ts',
      '.semgrep/**',
      // Scripts for the worker's computer, with their own tests (ADR 0063).
      'modules/studio/kit/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: ['*.mjs', '*.cjs', '*.ts'],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      eqeqeq: ['error', 'always'],
      'no-console': 'error',
      'no-param-reassign': 'error',
      'prefer-const': 'error',
      'no-restricted-properties': [
        'error',
        {
          object: 'process',
          property: 'env',
          message: 'Read configuration through @agency-os/config (validated at startup).',
        },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@anthropic-ai/*', '@aws-sdk/client-bedrock*', 'openai'],
              message:
                'Call models only through @agency-os/agent-runtime (model routing, budget guard, cost ledger, tracing, guardrails).',
            },
          ],
        },
      ],
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/consistent-type-exports': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/explicit-module-boundary-types': 'error',
      '@typescript-eslint/no-import-type-side-effects': 'error',
      '@typescript-eslint/require-array-sort-compare': 'error',
      '@typescript-eslint/strict-boolean-expressions': [
        'error',
        { allowString: false, allowNumber: false, allowNullableObject: true },
      ],
    },
  },
  {
    // React (apps/console): the rules of hooks and exhaustive dependencies.
    files: ['apps/console/**/*.tsx'],
    ...reactHooks.configs.flat['recommended-latest'],
  },
  {
    // The one place allowed to talk to model providers directly.
    files: ['platform/agent-runtime/src/**'],
    rules: { 'no-restricted-imports': 'off' },
  },
  {
    // Command-line scripts (and end-to-end test setup) report to the terminal.
    files: ['**/scripts/**', 'apps/*/e2e/**'],
    rules: { 'no-console': 'off' },
  },
  {
    files: ENV_ALLOWED,
    rules: { 'no-restricted-properties': 'off' },
  },
  {
    files: PURE_LAYERS,
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "NewExpression[callee.name='Date'][arguments.length=0]",
          message: 'Inject a Clock instead of reading the wall clock.',
        },
        {
          selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']",
          message: 'Inject a Clock instead of reading the wall clock.',
        },
        {
          selector: "CallExpression[callee.object.name='Math'][callee.property.name='random']",
          message: 'Inject an IdGenerator / random source instead.',
        },
      ],
    },
  },
  {
    files: ['**/*.test.ts', '**/*.test.tsx', '**/test/**/*.ts'],
    ...vitest.configs.recommended,
    rules: {
      ...vitest.configs.recommended.rules,
      'vitest/consistent-test-it': ['error', { fn: 'it' }],
      'vitest/no-focused-tests': 'error',
      'vitest/no-disabled-tests': 'error',
      // Shared assertion helpers are named expect*, e.g. expectUnauthenticated().
      'vitest/expect-expect': ['error', { assertFunctionNames: ['expect', 'expect*'] }],
      '@typescript-eslint/explicit-module-boundary-types': 'off',
    },
  },
  {
    files: ['**/*.mjs', '**/*.cjs'],
    ...tseslint.configs.disableTypeChecked,
  },
  {
    // The helper on the computer that has Claude (ADR 0066): plain Node, its own composition root.
    files: ['apps/production-helper/**/*.mjs'],
    languageOptions: {
      globals: {
        process: 'readonly',
        console: 'readonly',
        fetch: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
        AbortController: 'readonly',
        AbortSignal: 'readonly',
        URL: 'readonly',
      },
    },
    rules: {
      'no-restricted-properties': 'off',
      'no-restricted-syntax': 'off',
      // a service with no terminal: its console is the log launchd keeps
      'no-console': 'off',
      'no-empty': ['error', { allowEmptyCatch: true }],
      '@typescript-eslint/explicit-module-boundary-types': 'off',
    },
  },
  {
    files: ['**/*.cjs'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: { module: 'writable', require: 'readonly', __dirname: 'readonly' },
    },
  },
  prettier,
);
