declare const brandTag: unique symbol;

/**
 * Nominal typing on top of a structural type system: a `Brand<string, 'TenantId'>`
 * cannot be passed where a `Brand<string, 'UserId'>` is expected.
 */
export type Brand<T, B extends string> = T & { readonly [brandTag]: B };
