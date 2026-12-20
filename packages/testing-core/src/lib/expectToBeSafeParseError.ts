import { ok } from "node:assert/strict";

import type { SafeParseReturnTypeLike } from "@clipboard-health/util-ts";
import type { SafeParseError, SafeParseReturnType } from "zod/v3";

import { expectToBeDefined } from "./expectToBeDefined";

/** Narrows a Zod safeParse result to its original error branch. */
export function expectToBeSafeParseError<Result extends SafeParseReturnTypeLike<unknown>>(
  value: Result,
): asserts value is Extract<Result, { success: false }>;
export function expectToBeSafeParseError<Input, Output>(
  value: Readonly<SafeParseReturnType<Input, Output>>,
): asserts value is SafeParseError<Input>;
export function expectToBeSafeParseError(value: SafeParseReturnTypeLike<unknown>): void {
  expectToBeDefined(value);
  ok(!value.success, "Expected SafeParseError, got SafeParseSuccess");
}
