import { rules } from "./index";

describe("oxlint plugin", () => {
  it("exports every Clipboard lint rule", () => {
    expect(Object.keys(rules)).toStrictEqual([
      "enforce-contract-in-controllers",
      "enforce-ts-rest-in-controllers",
      "enforce-zod-imports",
      "no-ambiguous-positional-parameters",
      "no-empty-boolean-call",
      "no-cross-contract-imports",
      "no-parallel-mongo-session-ops",
      "no-raw-color",
      "no-raw-typography",
      "no-tests-in-contract-packages",
      "no-unindexable-mongo-regex",
      "require-assign-inline-vars-contract",
      "require-contract-fixture-construction",
      "require-contract-response-parse",
      "require-http-module-factory",
      "require-run-validators-with-upsert",
      "require-shared-pagination-links",
      "require-to-declared-error",
      "require-zod-import-in-contracts",
      "suppression-policy",
    ]);
  });
});
