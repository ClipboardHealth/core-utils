import { execFileSync } from "node:child_process";
import path from "node:path";

describe("published v4 wire formats", () => {
  it("shares wire markers across CommonJS and ESM schema clones", () => {
    // Resolve the built package's conditional exports in Node, outside Vitest's source aliases.
    const packageRoot = path.resolve(import.meta.dirname, "../../../dist/packages/contract-core");
    const script = `
      import assert from "node:assert/strict";
      import { createRequire } from "node:module";
      import * as esm from "@clipboard-health/contract-core/v4";

      const commonjs = createRequire(import.meta.url)("@clipboard-health/contract-core/v4");
      assert.notEqual(commonjs.dateTimeSchema, esm.dateTimeSchema);
      const marker = Symbol.for("@clipboard-health/contract-core/wire/v1");
      for (const [producer, consumer] of [[commonjs, esm], [esm, commonjs]]) {
        const date = producer.dateTimeSchema().refine(() => true).describe("start");
        const dates = consumer.commaSeparatedArray(date).refine(() => true).describe("starts");
        assert.equal(dates._zod.def[marker], "comma-separated-array");
        assert.equal(dates.out.element._zod.def[marker], "date-time");
        assert.deepEqual(dates.parse("2026-12-10T11:00:00+0100"), [new Date("2026-12-10T10:00:00Z")]);
      }
    `;

    expect(() =>
      execFileSync(process.execPath, ["--input-type=module", "--eval", script], {
        cwd: packageRoot,
        stdio: "pipe",
      }),
    ).not.toThrow();
  });
});
