import type { IdGenerator } from '@agency-os/kernel';
import type { IncomingMessage } from 'node:http';

/** Characters and length allowed for a caller-supplied request id (no log injection). */
const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{8,128}$/;

/**
 * Propagates a well-formed upstream `x-request-id` (from the load balancer or a
 * calling service) and otherwise generates a fresh UUIDv7.
 */
export function requestIdGenerator(ids: IdGenerator): (request: IncomingMessage) => string {
  return (request) => {
    const incoming = request.headers['x-request-id'];
    return typeof incoming === 'string' && SAFE_REQUEST_ID.test(incoming)
      ? incoming
      : ids.next<'RequestId'>();
  };
}
