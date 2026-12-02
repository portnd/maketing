import { configure } from '@testing-library/dom';

// Async queries (`findBy…`, `waitFor`) poll until this timeout. The default of 1 s is shorter than
// a React transition can take to commit on a loaded CI runner during the coverage run; a slow
// pass still has to pass, a missing element still fails, just later.
configure({ asyncUtilTimeout: 10_000 });
