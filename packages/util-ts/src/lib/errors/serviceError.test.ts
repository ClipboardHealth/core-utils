import { ok } from "node:assert/strict";

import { ZodError } from "zod/v3";

import { ERROR_CODES, fromZodIssue, ServiceError, type ServiceErrorParams } from "./serviceError";

class TestServiceError extends ServiceError {}

describe(fromZodIssue, () => {
  it("accepts inline v3 issues with code-specific fields", () => {
    const issue = fromZodIssue({
      code: "invalid_type",
      expected: "string",
      received: "number",
      path: ["items", 0],
      message: "Expected a string",
    });

    expect(issue).toStrictEqual({
      code: ERROR_CODES.badRequest,
      path: ["items", 0],
      message: "Expected a string",
    });
  });
});

describe(ServiceError, () => {
  describe("fromZodLike", () => {
    it("converts ZodLike to ServiceError", () => {
      const input = new ZodError([
        {
          code: "invalid_type",
          message: "Invalid email format",
          path: ["email"],
          expected: "string",
          received: "number",
        },
        {
          code: "invalid_type",
          message: "Invalid phone number",
          path: ["phoneNumber"],
          expected: "string",
          received: "number",
        },
      ]);

      const actual = ServiceError.fromZodError(input);

      expect(actual).toBeInstanceOf(ServiceError);
      expect(actual.issues).toStrictEqual([
        {
          code: ERROR_CODES.badRequest,
          message: "Invalid email format",
          path: ["email"],
          title: "Invalid or malformed request",
        },
        {
          code: ERROR_CODES.badRequest,
          message: "Invalid phone number",
          path: ["phoneNumber"],
          title: "Invalid or malformed request",
        },
      ]);
      expect(actual.cause).toBe(input);
      expect(actual.status).toBe(400);
    });
  });

  describe("fromError", () => {
    it("converts Error to ServiceError", () => {
      const input = new Error("Something went wrong");

      const actual = ServiceError.fromUnknown(input);

      expect(actual).toBeInstanceOf(ServiceError);
      expect(actual.issues).toStrictEqual([
        {
          code: ERROR_CODES.internal,
          message: "Something went wrong",
          title: "Internal server error",
        },
      ]);
      expect(actual.cause).toBe(input);
      expect(actual.status).toBe(500);
    });

    it("converts non-Error to ServiceError", () => {
      const input = "Something went wrong";

      const actual = ServiceError.fromUnknown(input);

      expect(actual).toBeInstanceOf(ServiceError);
      expect(actual.issues).toStrictEqual([
        {
          code: ERROR_CODES.internal,
          message: "Something went wrong",
          title: "Internal server error",
        },
      ]);
      expect(actual.cause).toBeInstanceOf(Error);
      expect(actual.status).toBe(500);
    });

    it("preserves existing ServiceError", () => {
      const input = new ServiceError({
        issues: [
          {
            code: ERROR_CODES.notFound,
            message: "Resource not found",
          },
        ],
      });

      const actual = ServiceError.fromUnknown(input);

      expect(actual).toBe(input);
      expect(actual.status).toBe(404);
    });

    it("preserves the type of an existing ServiceError subtype", () => {
      const input = new TestServiceError("test error");

      const actual = ServiceError.fromUnknown(input);

      expectTypeOf(actual).toEqualTypeOf<TestServiceError>();
      expect(actual).toBe(input);
    });
  });

  it("creates error with single issue", () => {
    const input: ServiceErrorParams = {
      issues: [
        {
          code: ERROR_CODES.notFound,
          message: "User not found",
        },
      ],
    };

    const actual = new ServiceError(input);

    expect(actual.id).toMatch(/^[\da-f-]+$/);
    expect(actual.message).toBe("[notFound]: User not found");
    expect(actual.issues).toHaveLength(1);
    expect(actual.issues[0]).toMatchObject({
      code: ERROR_CODES.notFound,
      message: "User not found",
      title: "Resource not found",
    });
    expect(actual.status).toBe(404);
  });

  it("creates error with multiple issues", () => {
    const input: ServiceErrorParams = {
      issues: [
        {
          code: ERROR_CODES.badRequest,
          message: "Invalid email",
          path: ["data", "attributes", "email"],
        },
        {
          code: ERROR_CODES.badRequest,
          message: "Invalid phone",
          path: ["data", "attributes", "phoneNumber"],
        },
      ],
    };

    const actual = new ServiceError(input);

    expect(actual.message).toBe(
      '[badRequest]: Invalid email at "data.attributes.email"; [badRequest]: Invalid phone at "data.attributes.phoneNumber"',
    );
    expect(actual.issues).toHaveLength(2);
    expect(actual.issues).toStrictEqual([
      {
        code: ERROR_CODES.badRequest,
        message: "Invalid email",
        path: ["data", "attributes", "email"],
        title: "Invalid or malformed request",
      },
      {
        code: ERROR_CODES.badRequest,
        message: "Invalid phone",
        path: ["data", "attributes", "phoneNumber"],
        title: "Invalid or malformed request",
      },
    ]);
    expect(actual.status).toBe(400);
  });

  it("converts to string", () => {
    const input = {
      issues: [{ code: ERROR_CODES.notFound }],
      cause: new Error("Not in database"),
    };

    const actual = new ServiceError(input);

    expect(actual.toString()).toMatch(/^ServiceError\[[\da-f-]+]: \[notFound]$/);
    expect(actual.status).toBe(404);
  });

  it("converts to JSON:API format with all fields", () => {
    const input = {
      issues: [
        {
          code: ERROR_CODES.badRequest,
          message: "Invalid email format",
          path: ["data", "attributes", "email"],
        },
      ],
    };

    const actual = new ServiceError(input);
    const jsonApi = actual.toJsonApi();

    expect(jsonApi.errors[0]).toStrictEqual({
      id: actual.id,
      status: "400",
      code: ERROR_CODES.badRequest,
      title: "Invalid or malformed request",
      detail: "Invalid email format",
      source: {
        pointer: "/data/attributes/email",
      },
    });
  });

  it("converts to JSON:API format with minimal fields", () => {
    const input = {
      issues: [
        {
          code: ERROR_CODES.notFound,
        },
      ],
    };

    const actual = new ServiceError(input);
    const jsonApi = actual.toJsonApi();

    expect(jsonApi.errors[0]).toStrictEqual({
      id: actual.id,
      status: "404",
      code: ERROR_CODES.notFound,
      title: "Resource not found",
    });
  });

  it("converts multiple issues to JSON:API format", () => {
    const input = {
      issues: [
        {
          code: ERROR_CODES.badRequest,
          detail: "Invalid email",
          path: ["data", "attributes", "email"],
        },
        {
          code: ERROR_CODES.unprocessableEntity,
          detail: "Invalid phone",
          path: ["data", "attributes", "phone"],
        },
      ],
    };

    const actual = new ServiceError(input);

    const jsonApi = actual.toJsonApi();
    expect(jsonApi.errors).toHaveLength(2);
    expect(jsonApi.errors).toStrictEqual(
      expect.arrayContaining([
        expect.objectContaining({
          status: "422",
          source: expect.objectContaining({
            pointer: expect.stringMatching(/^\//),
          }),
        }),
      ]),
    );
    expect(actual.status).toBe(422);
  });

  it("uses the default message and internal status when issues are empty", () => {
    const input = {
      issues: [],
    };

    const actual = new ServiceError(input);

    expect(actual.message).toBe("[unknown]");
    expect(actual.status).toBe(500);
    expect(actual.issues).toHaveLength(0);
  });

  it("creates error from string message", () => {
    const actual = new ServiceError("Something went wrong");

    expect(actual.message).toBe("[internal]: Something went wrong");
    expect(actual.issues).toHaveLength(1);
    expect(actual.issues[0]).toMatchObject({
      code: ERROR_CODES.internal,
      message: "Something went wrong",
      title: "Internal server error",
    });
    expect(actual.status).toBe(500);
  });

  it("creates with custom code", () => {
    const input = {
      issues: [
        {
          code: "licenseNotFound",
        },
      ],
    };

    const actual = new ServiceError(input);
    const jsonApi = actual.toJsonApi();

    expect(jsonApi.errors[0]).toStrictEqual({
      id: actual.id,
      status: "500",
      code: "licenseNotFound",
    });
  });

  it("creates with custom code, status, and message", () => {
    const input = {
      issues: [
        {
          code: "licenseNotFound",
          status: 422,
          message: "CNA license is required to book a shift",
        } as const,
      ],
    };

    const actual = new ServiceError(input);
    const jsonApi = actual.toJsonApi();

    expect(jsonApi.errors[0]).toStrictEqual({
      id: actual.id,
      status: "422",
      code: "licenseNotFound",
      detail: "CNA license is required to book a shift",
    });
  });

  describe("source handling", () => {
    it("uses pointer as default source", () => {
      const input = {
        issues: [
          {
            code: ERROR_CODES.badRequest,
            message: "Invalid value",
            path: ["data", "attributes", "email"],
          },
        ],
      };

      const actual = new ServiceError(input);
      const jsonApi = actual.toJsonApi();

      ok(jsonApi.errors[0]);
      expect(jsonApi.errors[0].source).toStrictEqual({
        pointer: "/data/attributes/email",
      });
    });

    it("escapes only symbol segments in Zod pointers", () => {
      const error = ServiceError.fromZodError({
        issues: [{ message: "Invalid key", path: ["a/b~c", 0, Symbol("a/b~1")] }],
      });

      expect(error.toJsonApi().errors[0]?.source).toStrictEqual({
        pointer: "/a/b~c/0/Symbol(a~1b~01)",
      });
    });

    it("keeps symbol descriptions literal for non-pointer sources", () => {
      const error = ServiceError.fromZodError(
        { issues: [{ message: "Invalid key", path: [Symbol("a/b~1")] }] },
        { source: "parameter" },
      );

      expect(error.toJsonApi().errors[0]?.source).toStrictEqual({ parameter: "/Symbol(a/b~1)" });
    });

    it("uses specified source in constructor", () => {
      const input = {
        issues: [
          {
            code: ERROR_CODES.badRequest,
            message: "Invalid header",
            path: ["authorization"],
          },
        ],
        source: "header" as const,
      };

      const actual = new ServiceError(input);
      const jsonApi = actual.toJsonApi();

      ok(jsonApi.errors[0]);
      expect(jsonApi.errors[0].source).toStrictEqual({
        header: "/authorization",
      });
    });

    it("uses specified source in fromZodError", () => {
      const zodError = new ZodError([
        {
          code: "invalid_type",
          message: "Invalid parameter",
          path: ["page"],
          expected: "number",
          received: "string",
        },
      ]);

      const actual = ServiceError.fromZodError(zodError, { source: "header" });
      const jsonApi = actual.toJsonApi();

      ok(jsonApi.errors[0]);
      expect(jsonApi.errors[0].source).toStrictEqual({
        header: "/page",
      });
    });
  });

  describe("status code handling", () => {
    it("uses highest status code when multiple issues exist", () => {
      const input = {
        issues: [
          { code: ERROR_CODES.badRequest }, // 400
          { code: ERROR_CODES.unprocessableEntity }, // 422
          { code: ERROR_CODES.notFound }, // 404
        ],
      };

      const actual = new ServiceError(input);

      expect(actual.status).toBe(422);
    });
  });

  describe("fromJsonApi", () => {
    it("converts JSON:API error with all fields", () => {
      const input = {
        errors: [
          {
            id: "123",
            status: "400",
            code: ERROR_CODES.badRequest,
            title: "Invalid request",
            detail: "Invalid email format",
            source: {
              pointer: "/data/attributes/email",
            },
          } as const,
        ],
      };

      const actual = ServiceError.fromJsonApi(input);

      expect(actual).toBeInstanceOf(ServiceError);
      expect(actual.id).toBe("123");
      expect(actual.issues).toStrictEqual([
        {
          code: ERROR_CODES.badRequest,
          message: "Invalid email format",
          path: ["data", "attributes", "email"],
          status: 400,
          title: "Invalid request",
        },
      ]);
      expect(actual.status).toBe(400);
    });

    it("converts JSON:API error with minimal fields", () => {
      const input = {
        errors: [
          {
            code: ERROR_CODES.notFound,
          },
        ],
      };

      const actual = ServiceError.fromJsonApi(input);

      expect(actual).toBeInstanceOf(ServiceError);
      expect(actual.issues).toStrictEqual([
        {
          code: ERROR_CODES.notFound,
          title: "Resource not found",
        },
      ]);
      expect(actual.status).toBe(404);
    });

    it("converts multiple JSON:API errors", () => {
      const input = {
        errors: [
          {
            code: ERROR_CODES.badRequest,
            detail: "Invalid email",
            source: {
              pointer: "/data/attributes/email",
            },
          },
          {
            code: ERROR_CODES.unprocessableEntity,
            detail: "Invalid phone",
            source: {
              pointer: "/data/attributes/phone",
            },
          },
        ],
      };

      const actual = ServiceError.fromJsonApi(input);

      expect(actual).toBeInstanceOf(ServiceError);
      expect(actual.issues).toStrictEqual([
        {
          code: ERROR_CODES.badRequest,
          message: "Invalid email",
          path: ["data", "attributes", "email"],
          title: "Invalid or malformed request",
        },
        {
          code: ERROR_CODES.unprocessableEntity,
          message: "Invalid phone",
          path: ["data", "attributes", "phone"],
          title: "Request failed validation",
        },
      ]);
      expect(actual.status).toBe(422);
    });

    it("handles different source types", () => {
      const input = {
        errors: [
          {
            code: ERROR_CODES.badRequest,
            detail: "Invalid header",
            source: {
              header: "/authorization",
            },
          },
        ],
      };

      const actual = ServiceError.fromJsonApi(input);

      expect(actual).toBeInstanceOf(ServiceError);
      expect(actual.issues).toStrictEqual([
        {
          code: ERROR_CODES.badRequest,
          message: "Invalid header",
          path: ["authorization"],
          title: "Invalid or malformed request",
        },
      ]);
    });

    it("handles empty source object", () => {
      const input = {
        errors: [
          {
            code: ERROR_CODES.badRequest,
            detail: "Invalid request",
            source: {},
          },
        ],
      };

      const actual = ServiceError.fromJsonApi(input);

      expect(actual).toBeInstanceOf(ServiceError);
      expect(actual.issues).toStrictEqual([
        {
          code: ERROR_CODES.badRequest,
          message: "Invalid request",
          title: "Invalid or malformed request",
        },
      ]);
    });

    it("handles missing source field", () => {
      const input = {
        errors: [
          {
            code: ERROR_CODES.badRequest,
            detail: "Invalid request",
          },
        ],
      };

      const actual = ServiceError.fromJsonApi(input);

      expect(actual).toBeInstanceOf(ServiceError);
      expect(actual.issues).toStrictEqual([
        {
          code: ERROR_CODES.badRequest,
          message: "Invalid request",
          title: "Invalid or malformed request",
        },
      ]);
    });

    it("handles empty path in source", () => {
      const input = {
        errors: [
          {
            code: ERROR_CODES.badRequest,
            detail: "Invalid request",
            source: {
              pointer: "/",
            },
          },
        ],
      };

      const actual = ServiceError.fromJsonApi(input);

      expect(actual).toBeInstanceOf(ServiceError);
      expect(actual.issues).toStrictEqual([
        {
          code: ERROR_CODES.badRequest,
          message: "Invalid request",
          title: "Invalid or malformed request",
        },
      ]);
    });

    it("uses default error code when none provided", () => {
      const input = {
        errors: [
          {
            detail: "Something went wrong",
          },
        ],
      };

      const actual = ServiceError.fromJsonApi(input);

      expect(actual).toBeInstanceOf(ServiceError);
      expect(actual.issues).toStrictEqual([
        {
          code: ERROR_CODES.internal,
          message: "Something went wrong",
          title: "Internal server error",
        },
      ]);
      expect(actual.status).toBe(500);
    });

    it("converts to JSON:API error with custom code", () => {
      const input = {
        errors: [
          {
            code: "licenseNotFound",
          },
        ],
      };

      const actual = ServiceError.fromJsonApi(input);

      expect(actual).toBeInstanceOf(ServiceError);
      expect(actual.issues).toStrictEqual([
        {
          code: "licenseNotFound",
        },
      ]);
      expect(actual.status).toBe(500);
    });

    it("converts to JSON:API error with custom code, status, title, and detail", () => {
      const input = {
        errors: [
          {
            code: "licenseNotFound",
            status: "422",
            title: "The license is not found",
            detail: "CNA license is required when booking a placement",
          } as const,
        ],
      };

      const actual = ServiceError.fromJsonApi(input);

      expect(actual).toBeInstanceOf(ServiceError);
      expect(actual.issues).toStrictEqual([
        {
          code: "licenseNotFound",
          status: 422,
          title: "The license is not found",
          message: "CNA license is required when booking a placement",
        },
      ]);
      expect(actual.status).toBe(422);
    });
  });

  describe("merge", () => {
    it("preserves the error subtype when merging a single error", () => {
      const error = new TestServiceError({
        issues: [{ code: ERROR_CODES.notFound, message: "Not found" }],
      });

      const result = ServiceError.merge(error);

      expectTypeOf(result).toEqualTypeOf<TestServiceError>();
      expect(result).toBe(error);
    });

    it("merges two errors", () => {
      const error1 = new ServiceError({
        issues: [{ code: ERROR_CODES.badRequest, message: "Invalid input" }],
      });
      const error2 = new ServiceError({
        issues: [{ code: ERROR_CODES.notFound, message: "Resource not found" }],
      });

      const result = ServiceError.merge(error1, error2);

      expect(result.issues).toHaveLength(2);
      expect(result.issues).toStrictEqual([
        {
          code: ERROR_CODES.badRequest,
          message: "Invalid input",
          title: "Invalid or malformed request",
        },
        {
          code: ERROR_CODES.notFound,
          message: "Resource not found",
          title: "Resource not found",
        },
      ]);
      expect(result.cause).toBe(error1);
    });

    it("uses highest status code when merging multiple errors", () => {
      const error1 = new ServiceError({
        issues: [{ code: ERROR_CODES.badRequest }], // 400
      });
      const error2 = new ServiceError({
        issues: [{ code: ERROR_CODES.unprocessableEntity }], // 422
      });
      const error3 = new ServiceError({
        issues: [{ code: ERROR_CODES.notFound }], // 404
      });

      const result = ServiceError.merge(error1, error2, error3);

      expect(result.status).toBe(422);
    });

    it("preserves the status of empty errors without adding or changing issues", () => {
      const empty = new ServiceError({ issues: [] });
      const invalid = new ServiceError({ issues: [{ code: ERROR_CODES.badRequest }] });

      const merged = ServiceError.merge(invalid, empty);

      expect(merged.status).toBe(500);
      expect(merged.issues).toStrictEqual(invalid.issues);
      expect(merged.toJsonApi().errors[0]?.status).toBe("400");
      expect(ServiceError.merge(empty, invalid).status).toBe(500);
      expect(ServiceError.merge(merged, invalid).status).toBe(500);
    });

    it("generates new ID for merged error", () => {
      const error1 = new ServiceError({
        issues: [{ code: ERROR_CODES.badRequest }],
      });
      const error2 = new ServiceError({
        issues: [{ code: ERROR_CODES.notFound }],
      });

      const result = ServiceError.merge(error1, error2);

      expect(result.id).not.toBe(error1.id);
      expect(result.id).not.toBe(error2.id);
      expect(result.id).toMatch(/^[\da-f-]+$/);
    });
  });
});
