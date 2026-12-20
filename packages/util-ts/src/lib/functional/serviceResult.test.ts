import { ok } from "node:assert/strict";

import { z as v3 } from "zod/v3";
import { z } from "zod/v4";
import * as mini from "zod/v4-mini";

import { isZodErrorLike } from "../errors/isZodErrorLike";
import { ERROR_CODES, ServiceError } from "../errors/serviceError";
import { isLeft, isRight, type Left, type Right } from "./either";
import {
  type Failure,
  failure,
  type FailureResult,
  fromSafeParseReturnType,
  isFailure,
  isSuccess,
  mapFailure,
  type ServiceResult,
  type Success,
  success,
  tryCatch,
  tryCatchAsync,
} from "./serviceResult";

class FirstTestServiceError extends ServiceError {
  public readonly _tag = "FirstTestServiceError" as const;
}

class SecondTestServiceError extends ServiceError {
  public readonly _tag = "SecondTestServiceError" as const;
}

type TestServiceError = FirstTestServiceError | SecondTestServiceError;

function getServiceErrorMessage(error: ServiceError): string {
  return error.issues[0]?.message ?? "no message";
}

describe("ServiceResult", () => {
  describe(success, () => {
    it("creates success result", () => {
      const input = { data: "test" };

      const actual = success(input);

      expectTypeOf(actual).toEqualTypeOf<ServiceResult<{ data: string }>>();
      expect(isSuccess(actual)).toBe(true);
      expect(isFailure(actual)).toBe(false);
      expect(actual.isSuccess).toBe(true);
      expect((actual as Success<{ data: string }>).value).toStrictEqual(input);
    });

    it("creates an undefined success result with no argument", () => {
      const actual = success();

      expectTypeOf(actual).toEqualTypeOf<ServiceResult<undefined>>();
      expectTypeOf(actual).toExtend<ServiceResult<void>>();
      expectTypeOf(actual).toExtend<ServiceResult<string[] | undefined>>();
      expect(actual).toStrictEqual({
        isRight: true,
        isSuccess: true,
        right: undefined,
        value: undefined,
      });
      expect(Object.isFrozen(actual)).toBe(true);
    });

    it("can be used with a specific error channel", () => {
      const actual: ServiceResult<void, TestServiceError> = success();

      expect(isSuccess(actual)).toBe(true);
      expect((actual as Success<void>).value).toBeUndefined();
    });

    it("preserves an explicit error channel with no argument", () => {
      const actual = success<TestServiceError>();

      expectTypeOf(actual).toEqualTypeOf<ServiceResult<undefined, TestServiceError>>();
      expectTypeOf(actual).toExtend<ServiceResult<void, TestServiceError>>();
      expectTypeOf(actual).toExtend<ServiceResult<string[] | undefined, TestServiceError>>();
      expect(isSuccess(actual)).toBe(true);
    });
  });

  describe(failure, () => {
    it("creates failure result from ServiceErrorParams", () => {
      const input = {
        issues: [{ code: ERROR_CODES.notFound }],
      };

      const actual = failure(input);

      expect(isFailure(actual)).toBe(true);
      expect(isSuccess(actual)).toBe(false);
      expect(actual.isRight).toBe(false);
      expect(actual.isSuccess).toBe(false);
      const { error } = actual as Failure<ServiceError>;
      expect(error).toBeInstanceOf(ServiceError);
      expect(error.issues).toStrictEqual([
        { code: ERROR_CODES.notFound, title: "Resource not found" },
      ]);
    });

    it("creates failure result from ServiceError", () => {
      const input = new ServiceError("test error");

      const actual = failure(input);

      expect(isFailure(actual)).toBe(true);
      expect(isSuccess(actual)).toBe(false);
      expect(actual.isRight).toBe(false);
      const { error } = actual as Failure<ServiceError>;
      expect(error).toBe(input);
      expect(error.issues).toStrictEqual([
        { code: ERROR_CODES.internal, title: "Internal server error", message: "test error" },
      ]);
    });

    it("preserves a ServiceError subtype", () => {
      const input = new FirstTestServiceError("test error");

      const actual = failure(input);

      expectTypeOf(actual).toEqualTypeOf<FailureResult<FirstTestServiceError>>();
      expect(actual.error).toBe(input);
    });
  });

  describe("typed error channels", () => {
    it("preserves the existing explicit generic arguments", () => {
      const successfulResult: ServiceResult<string> = success("value");
      const failedResult: ServiceResult<string> = failure(new ServiceError("test error"));
      const getErrorMessage = mapFailure<string>((error) => getServiceErrorMessage(error));

      expect(isSuccess<string>(successfulResult)).toBe(true);
      expect(isFailure<string>(failedResult)).toBe(true);
      expect(getErrorMessage(failedResult)).toStrictEqual({
        isRight: false,
        left: "test error",
      });
    });

    it("preserves an error union through the failure guard", () => {
      const input = new FirstTestServiceError("test error");
      const result = createTypedFailure(input);

      const actual = isFailure(result);
      const error = getTypedFailureError(result);

      expect(actual).toBe(true);
      expectTypeOf(error).toEqualTypeOf<TestServiceError>();
      expect(error).toBe(input);
    });

    it("provides the typed error to mapFailure", () => {
      const input = createTypedFailure(new SecondTestServiceError("test error"));
      const transformError = mapFailure((error: TestServiceError) => error._tag);

      const actual = transformError(input);

      expect(actual).toStrictEqual({ isRight: false, left: "SecondTestServiceError" });
    });
  });

  describe(tryCatchAsync, () => {
    it("returns success result when promise resolves", async () => {
      const actual = await tryCatchAsync(
        async () => await Promise.resolve("test data"),
        (error: unknown) => new ServiceError(`Promise error: ${String(error)}`),
      );

      expect(isSuccess(actual)).toBe(true);
      expect(actual.isRight).toBe(true);
      expect((actual as Success<string>).value).toBe("test data");
    });

    it("returns failure result when promise rejects", async () => {
      const actual = await tryCatchAsync(
        async () => await Promise.reject(new Error("Promise failed")),
        (error: unknown) => new ServiceError(`Promise error: ${String(error)}`),
      );

      expect(isFailure(actual)).toBe(true);
      expect(actual.isRight).toBe(false);
      const { error } = actual as Failure<ServiceError>;
      expect(error).toBeInstanceOf(ServiceError);
      expect(error.issues[0]?.message).toBe("Promise error: Error: Promise failed");
    });

    it("uses custom error handler when promise rejects", async () => {
      const actual = await tryCatchAsync(
        async () => await Promise.reject(new Error("custom error")),
        (error: unknown) =>
          new ServiceError({
            issues: [{ code: ERROR_CODES.notFound, message: `Custom: ${String(error)}` }],
          }),
      );

      expect(isFailure(actual)).toBe(true);
      const { error } = actual as Failure<ServiceError>;
      expect(error.issues).toStrictEqual([
        {
          code: ERROR_CODES.notFound,
          title: "Resource not found",
          message: "Custom: Error: custom error",
        },
      ]);
    });
  });

  describe(tryCatch, () => {
    it("returns success result when function executes successfully", () => {
      const actual = tryCatch(
        () => "success value",
        (error: unknown) => new ServiceError(`Function error: ${String(error)}`),
      );

      expect(isSuccess(actual)).toBe(true);
      expect(actual.isRight).toBe(true);
      expect((actual as Success<string>).value).toBe("success value");
    });

    it("returns failure result when function throws", () => {
      const actual = tryCatch(
        () => {
          throw new Error("Function failed");
        },
        (error: unknown) => new ServiceError(`Function error: ${String(error)}`),
      );

      expect(isFailure(actual)).toBe(true);
      expect(actual.isRight).toBe(false);
      const { error } = actual as Failure<ServiceError>;
      expect(error).toBeInstanceOf(ServiceError);
      expect(error.issues[0]?.message).toBe("Function error: Error: Function failed");
    });

    it("uses custom error handler when function throws", () => {
      const actual = tryCatch(
        () => {
          throw new Error("string error");
        },
        (error: unknown) =>
          new ServiceError({
            issues: [{ code: ERROR_CODES.badRequest, message: `Parse error: ${String(error)}` }],
          }),
      );

      expect(isFailure(actual)).toBe(true);
      const { error } = actual as Failure<ServiceError>;
      expect(error.issues).toStrictEqual([
        {
          code: ERROR_CODES.badRequest,
          title: "Invalid or malformed request",
          message: "Parse error: Error: string error",
        },
      ]);
    });

    it("handles JSON.parse example", () => {
      const invalidJson = "{ invalid json }";
      const parseJson = tryCatch(
        () => JSON.parse(invalidJson) as unknown,
        (error) =>
          new ServiceError({
            issues: [
              { code: ERROR_CODES.badRequest, message: `JSON parse error: ${String(error)}` },
            ],
          }),
      );

      expect(isFailure(parseJson)).toBe(true);
      const { error } = parseJson as Failure<ServiceError>;
      expect(error.issues[0]?.code).toBe(ERROR_CODES.badRequest);
      expect(error.issues[0]?.message).toContain("JSON parse error");
    });
  });

  describe(mapFailure, () => {
    it("transforms error when ServiceResult is failure", () => {
      const serviceError = new ServiceError("original error");
      const failureResult = failure(serviceError);
      const transformError = mapFailure(getServiceErrorMessage);

      const actual = transformError(failureResult) as Left<string>;

      expect(isLeft(actual)).toBe(true);
      expect(actual.left).toBe("original error");
    });

    it("leaves success unchanged", () => {
      const successResult = success("success data");
      const transformError = mapFailure(getServiceErrorMessage);

      const actual = transformError(successResult) as Right<string>;

      expect(isRight(actual)).toBe(true);
      expect(actual.right).toBe("success data");
    });

    it("transforms error to different type", () => {
      const serviceError = new ServiceError({
        issues: [{ code: ERROR_CODES.notFound, message: "Resource not found" }],
      });
      const failureResult = failure(serviceError);
      const transformError = mapFailure((error: ServiceError) => ({
        errorCode: error.issues[0]?.code,
        errorMessage: error.issues[0]?.message,
      }));

      const actual = transformError(failureResult) as Left<{
        errorCode: string | undefined;
        errorMessage: string | undefined;
      }>;

      expect(isLeft(actual)).toBe(true);
      expect(actual.left).toStrictEqual({
        errorCode: ERROR_CODES.notFound,
        errorMessage: "Resource not found",
      });
    });

    it("can be chained with other operations", () => {
      const serviceError = new ServiceError("test error");
      const failureResult = failure(serviceError);

      const pipeline1 = mapFailure(
        (error: ServiceError) => `Transformed: ${error.issues[0]?.message}`,
      );
      const result1 = pipeline1(failureResult) as Left<string>;

      expect(isLeft(result1)).toBe(true);
      expect(result1.left).toBe("Transformed: test error");
    });
  });

  describe(fromSafeParseReturnType, () => {
    it("preserves inferred and explicit output types for a transforming schema", () => {
      const parsed = v3
        .string()
        .transform((value) => value.length)
        .safeParse("abc");

      const inferred = fromSafeParseReturnType(parsed);
      const explicit = fromSafeParseReturnType<number>(parsed);
      const withInput = fromSafeParseReturnType<string, number>(parsed);

      expectTypeOf(inferred).toEqualTypeOf<ServiceResult<number>>();
      expectTypeOf(explicit).toEqualTypeOf<ServiceResult<number>>();
      expectTypeOf(withInput).toEqualTypeOf<ServiceResult<number>>();
      expect(withInput).toStrictEqual(success(3));
    });

    describe.each([
      { version: "v3", schema: v3.array(v3.string()) },
      { version: "v4", schema: z.array(z.string()) },
      { version: "v4 mini", schema: mini.array(mini.string()) },
    ])("Zod $version", ({ schema }) => {
      it("returns the parsed data", () => {
        const result = fromSafeParseReturnType(schema.safeParse(["valid"]));

        expectTypeOf(result).toEqualTypeOf<ServiceResult<string[]>>();
        expect(result).toStrictEqual(success(["valid"]));
      });

      it("recognizes the error and preserves it as the cause of a bad request", () => {
        const parsed = schema.safeParse([42]);
        const result = fromSafeParseReturnType(parsed);

        ok(!parsed.success && isFailure(result));
        expect(isZodErrorLike(parsed.error)).toBe(true);
        expect(result.error.cause).toBe(parsed.error);
        expect(result.error.status).toBe(400);
        expect(result.error.issues).toMatchObject([{ code: ERROR_CODES.badRequest, path: [0] }]);
      });
    });

    it("returns success result when parse succeeds", () => {
      const schema = v3.string();
      const input = "test";

      const actual = fromSafeParseReturnType(schema.safeParse(input));

      expect(isSuccess(actual)).toBe(true);
      expect(actual.isRight).toBe(true);
      expect((actual as Success<string>).value).toBe("test");
    });

    it("returns failure result when parse fails", () => {
      const schema = v3.string();
      const input = 42;

      const actual = fromSafeParseReturnType(schema.safeParse(input));

      expect(isFailure(actual)).toBe(true);
      expect(actual.isRight).toBe(false);
      const { error } = actual as Failure<ServiceError>;
      expect(error).toBeInstanceOf(ServiceError);
      expect(error.issues).toStrictEqual([
        {
          code: ERROR_CODES.badRequest,
          title: "Invalid or malformed request",
          message: "Expected string, received number",
          path: [],
        },
      ]);
    });

    it("handles complex schema validation", () => {
      const schema = v3.object({
        name: v3.string(),
        age: v3.number().min(0),
      });
      const input = { name: 123, age: -5 };

      const actual = fromSafeParseReturnType(schema.safeParse(input));

      expect(isFailure(actual)).toBe(true);
      const { error } = actual as Failure<ServiceError>;
      expect(error).toBeInstanceOf(ServiceError);
      expect(error.issues).toHaveLength(2);
    });
  });

  describe("handleError (via tryCatch and tryCatchAsync)", () => {
    it("uses onError to convert error to ServiceError", () => {
      const customError = new Error("custom error message");

      const actual = tryCatch(
        () => {
          throw customError;
        },
        (error: unknown) => new ServiceError(`Wrapped: ${String(error)}`),
      );

      expect(isFailure(actual)).toBe(true);
      const { error } = actual as Failure<ServiceError>;
      expect(error).toBeInstanceOf(ServiceError);
      expect(error.issues[0]?.message).toBe("Wrapped: Error: custom error message");
    });

    it("falls back to ServiceError.merge when onError throws", () => {
      const originalError = new Error("original error");

      const actual = tryCatch(() => {
        throw originalError;
      }, faultyOnError);

      expect(isFailure(actual)).toBe(true);
      const { error } = actual as Failure<ServiceError>;
      expect(error).toBeInstanceOf(ServiceError);
      expect(error.issues[0]?.message).toBe("original error");
      expect(error.issues[0]?.code).toBe(ERROR_CODES.internal);
      expect(error.issues.length).toBeGreaterThan(1);
    });
  });
});

function faultyOnError(): never {
  throw new Error("onError function failed");
}

function createTypedFailure(error: TestServiceError): ServiceResult<string, TestServiceError> {
  return failure(error);
}

function getTypedFailureError(result: ServiceResult<string, TestServiceError>): TestServiceError {
  if (isSuccess(result)) {
    throw new Error("Expected failure");
  }

  return result.error;
}
