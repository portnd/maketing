// Rule tests for .semgrep/agency-os.yml — run with `semgrep --test .semgrep/`.
// Excluded from lint/typecheck/format: it is deliberately bad code.
declare const sql: { raw(text: string): unknown };
declare const userInput: string;
declare function decodeJwt(token: string): unknown;
declare const jose: { decodeJwt(token: string): unknown };
declare const token: string;

// ruleid: kysely-sql-raw-with-dynamic-input
sql.raw(userInput);
// ruleid: kysely-sql-raw-with-dynamic-input
sql.raw(`SELECT * FROM t WHERE id = '${userInput}'`);
// ok: kysely-sql-raw-with-dynamic-input
sql.raw('SET LOCAL statement_timeout = 1000');

// ruleid: rls-scope-must-be-transaction-local
const leaky = "SELECT set_config('app.tenant_id', $1, false)";
// ok: rls-scope-must-be-transaction-local
const scoped = "SELECT set_config('app.tenant_id', $1, true)";
// ok: rls-scope-must-be-transaction-local
const session = "SELECT set_config('lock_timeout', $1, false)";

// ruleid: jwt-decoded-without-verification
decodeJwt(token);
// ruleid: jwt-decoded-without-verification
jose.decodeJwt(token);

// ruleid: insecure-randomness
const weakId = Math.random().toString(36);

export { leaky, scoped, session, weakId };
