import type { Rule } from "@oxlint/plugins";

import enforceContractInControllers from "./lib/rules/enforce-contract-in-controllers";
import enforceTsRestInControllers from "./lib/rules/enforce-ts-rest-in-controllers";
import enforceZodImports from "./lib/rules/enforce-zod-imports";
import noCrossContractImports from "./lib/rules/no-cross-contract-imports";
import noTestsInContractPackages from "./lib/rules/no-tests-in-contract-packages";
import requireContractFixtureConstruction from "./lib/rules/require-contract-fixture-construction";
import requireContractResponseParse from "./lib/rules/require-contract-response-parse";
import requireHttpModuleFactory from "./lib/rules/require-http-module-factory";
import requireRunValidatorsWithUpsert from "./lib/rules/require-run-validators-with-upsert";
import requireZodImportInContracts from "./lib/rules/require-zod-import-in-contracts";

export const rules = {
  "enforce-contract-in-controllers": enforceContractInControllers,
  "enforce-ts-rest-in-controllers": enforceTsRestInControllers,
  "enforce-zod-imports": enforceZodImports,
  "no-cross-contract-imports": noCrossContractImports,
  "no-tests-in-contract-packages": noTestsInContractPackages,
  "require-contract-fixture-construction": requireContractFixtureConstruction,
  "require-contract-response-parse": requireContractResponseParse,
  "require-http-module-factory": requireHttpModuleFactory,
  "require-run-validators-with-upsert": requireRunValidatorsWithUpsert,
  "require-zod-import-in-contracts": requireZodImportInContracts,
} satisfies Record<string, Rule>;
