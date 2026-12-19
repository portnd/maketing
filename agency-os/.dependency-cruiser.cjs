/**
 * Architectural rules (ENGINEERING_STANDARDS.md §2). Violations fail CI.
 * @type {import('dependency-cruiser').IConfiguration}
 */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment:
        'Circular dependencies make modules impossible to reason about and test in isolation.',
      from: {},
      to: { circular: true },
    },
    {
      name: 'no-orphans',
      severity: 'error',
      comment: 'Dead source files rot. Delete them or wire them in.',
      from: {
        orphan: true,
        pathNot: [
          '\\.d\\.ts$',
          '(^|/)vitest(\\.mutation)?\\.config\\.ts$',
          '(^|/)test/',
          '\\.test\\.ts$',
          '(^|/)scripts/',
          // Plain scripts drawn into a browser page by kit/engine/film.mjs (stage.html loads them, and
          // house.js names each house world's file), or an example to read (ADR 0063). The engine's
          // node code is .mjs, so every engine/*.js is such a script.
          '^modules/studio/kit/(engine/[^/]+|guide/example-world)\\.js$',
          // Rules the kit's engine/rules.mjs loads by file name from engine/rules/ and a workshop's rules/.
          '^modules/studio/kit/engine/rules/[^/]+\\.mjs$',
          // Next.js entry points (apps/console): the framework loads them by file name.
          '^apps/console/src/app/',
          '^apps/console/src/proxy\\.ts$',
          '^apps/console/(next|postcss)\\.config\\.(ts|mjs)$',
          '\\.test\\.tsx$',
        ],
      },
      to: {},
    },
    {
      name: 'domain-is-pure',
      severity: 'error',
      comment: 'Domain code must not depend on application, infrastructure or interface layers.',
      from: { path: '^(modules/[^/]+|platform/[^/]+)/src/domain/' },
      to: { path: '^(modules/[^/]+|platform/[^/]+)/src/(application|infrastructure|interface)/' },
    },
    {
      name: 'application-not-infrastructure',
      severity: 'error',
      comment: 'Use cases depend on ports, never on concrete adapters.',
      from: { path: '^(modules/[^/]+|platform/[^/]+)/src/application/' },
      to: { path: '^(modules/[^/]+|platform/[^/]+)/src/(infrastructure|interface)/' },
    },
    {
      name: 'platform-not-modules-or-apps',
      severity: 'error',
      comment: 'The platform layer is business-agnostic.',
      from: { path: '^platform/' },
      to: { path: '^(modules|apps)/' },
    },
    {
      name: 'modules-not-apps',
      severity: 'error',
      from: { path: '^modules/' },
      to: { path: '^apps/' },
    },
    {
      name: 'only-public-api-across-packages',
      severity: 'error',
      comment:
        'Import other packages through their package name (public index), never their internals.',
      from: { path: '^(modules|platform|apps)/([^/]+)/' },
      to: {
        path: '^(modules|platform|apps)/([^/]+)/src/',
        pathNot: [
          '^$1/$2/',
          // Public entry points: the package index and its `./testing` test-support subpath.
          '^(modules|platform)/[^/]+/src/(testing/)?index\\.ts$',
          // Brand Brain's dependency-free contract subpath for AI clients (ADR 0030).
          '^modules/brand-brain/src/contract\\.ts$',
          // The pipeline's dependency-free contract subpath: closed lists and limits (ADR 0036).
          '^modules/pipeline/src/contract\\.ts$',
          // The Content Engine's dependency-free contract subpath for AI clients (ADR 0037).
          '^modules/content/src/contract\\.ts$',
          // The Feedback Loop's dependency-free contract subpath for AI clients (ADR 0038).
          '^modules/feedback/src/contract\\.ts$',
          // The Growth Content Loop's dependency-free contract subpath for AI clients (ADR 0040).
          '^modules/growth/src/contract\\.ts$',
          // The insight module's dependency-free contract subpath for AI clients (ADR 0035).
          '^modules/insight/src/contract\\.ts$',
          // The Media Engine's dependency-free contract subpath for AI clients (ADR 0042).
          '^modules/media/src/contract\\.ts$',
          // The Web Engine's dependency-free launch contract subpath for AI clients (ADR 0044).
          '^modules/web/src/contract\\.ts$',
          // Onboarding's dependency-free playbook contract for every engine (ADR 0049).
          '^modules/onboarding/src/contract\\.ts$',
          // Local Search's dependency-free contract: closed lists, limits, reply rules (ADR 0050).
          '^modules/local-search/src/contract\\.ts$',
          // Progress reporting's dependency-free contract: the metric catalogue and limits (ADR 0052).
          '^modules/reporting/src/contract\\.ts$',
          '^platform/testing/src/',
        ],
      },
    },
    {
      name: 'testing-only-from-tests',
      severity: 'error',
      comment: '@agency-os/testing is a dev dependency; production code must not import it.',
      from: {
        path: '^(apps|modules|platform)/[^/]+/src/',
        // src/testing/ holds test-support entry points (exported as `<pkg>/testing`).
        pathNot: [
          '\\.test\\.tsx?$',
          '^platform/testing/',
          '^(apps|modules|platform)/[^/]+/src/testing/',
        ],
      },
      to: { path: '^platform/testing/' },
    },
    {
      name: 'not-to-dev-dep',
      severity: 'error',
      comment: 'Production code must not import devDependencies.',
      from: {
        path: '^(apps|modules|platform)/[^/]+/src/',
        pathNot: [
          '\\.test\\.tsx?$',
          '^platform/testing/',
          '^(apps|modules|platform)/[^/]+/src/testing/',
        ],
      },
      to: { dependencyTypes: ['npm-dev'], dependencyTypesNot: ['type-only'] },
    },
    {
      name: 'no-unresolvable',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: 'no-deprecated-core',
      severity: 'error',
      from: {},
      to: {
        dependencyTypes: ['core'],
        path: '^(punycode|domain|constants|sys|_linklist|_stream_wrap)$',
      },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(^|/)(dist|coverage|node_modules|\\.next)/|(^|/)next-env\\.d\\.ts$' },
    tsPreCompilationDeps: true,
    combinedDependencies: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['@agency-os/source', 'import', 'types', 'default'],
      mainFields: ['module', 'main', 'types'],
      extensions: ['.ts', '.tsx', '.js', '.json'],
    },
    tsConfig: { fileName: 'tsconfig.base.json' },
  },
};
