import { describe, expect, it } from 'vitest';
import { checkAgentSql, MAX_AGENT_SQL_LENGTH } from './agent-sql.js';

describe('checkAgentSql', () => {
  it.each([
    [
      'select clicks from analytics_read.search_console_daily',
      'select clicks from analytics_read.search_console_daily',
    ],
    ['  SELECT 1;  ', 'SELECT 1'],
    ['WITH t AS (SELECT 1 AS x) SELECT x FROM t', 'WITH t AS (SELECT 1 AS x) SELECT x FROM t'],
  ])('accepts %j', (input, expected) => {
    expect(checkAgentSql(input)).toEqual({ ok: true, value: expected });
  });

  it.each([
    ['', 'empty'],
    ['   ;  ', 'empty'],
    ['DELETE FROM analytics.search_console_daily', 'only SELECT or WITH'],
    ['update x set y = 1', 'only SELECT or WITH'],
    ['selectx from t', 'only SELECT or WITH'],
    ['SELECT 1; DROP TABLE x', 'one statement'],
    ['SELECT 1 -- ; DROP TABLE x', 'comments'],
    ['SELECT /* hidden */ 1', 'comments'],
    [`SELECT '${'x'.repeat(MAX_AGENT_SQL_LENGTH)}'`, 'longer than'],
  ])('rejects %j', (input, message) => {
    expect(checkAgentSql(input)).toMatchObject({
      ok: false,
      error: { code: 'VALIDATION_FAILED', message: expect.stringContaining(message) as string },
    });
  });
});
