import { ok } from "node:assert/strict";

import { isDefined } from "@clipboard-health/util-ts";

/**
 * Asserts and narrows the type for defined values.
 *
 * @throws {AssertionError} for null or undefined values.
 */
export function expectToBeDefined<T>(value: T | null | undefined): asserts value is T {
  ok(isDefined(value), "Expected value to be defined, got null or undefined");
}
