import { ok } from "node:assert/strict";

import type { SafeParseReturnTypeLike } from "@clipboard-health/util-ts";
import type { SafeParseReturnType, SafeParseSuccess } from "zod/v3";

import { expectToBeDefined } from "./expectToBeDefined";

/** Narrows a Zod safeParse result to its original success branch. */
export function expectToBeSafeParseSuccess<Result extends SafeParseReturnTypeLike<unknown>>(
  value: Result,
): asserts value is Extract<Result, { success: true }>;
export function expectToBeSafeParseSuccess<Input, Output>(
  value: Readonly<SafeParseReturnType<Input, Output>>,
): asserts value is SafeParseSuccess<Output>;
export function expectToBeSafeParseSuccess(value: SafeParseReturnTypeLike<unknown>): void {
  expectToBeDefined(value);
  ok(value.success, "Expected SafeParseSuccess, got SafeParseError");
}
