import enforceContractInControllers from "./lib/rules/enforce-contract-in-controllers";
import enforceTsRestInControllers from "./lib/rules/enforce-ts-rest-in-controllers";
import enforceZodImports from "./lib/rules/enforce-zod-imports";
import noAmbiguousPositionalParameters from "./lib/rules/no-ambiguous-positional-parameters";
import noCrossContractImports from "./lib/rules/no-cross-contract-imports";
import noEmptyBooleanCall from "./lib/rules/no-empty-boolean-call";
import noParallelMongoSessionOps from "./lib/rules/no-parallel-mongo-session-ops";
import noRawColor from "./lib/rules/no-raw-color";
import noRawTypography from "./lib/rules/no-raw-typography";
import noTestsInContractPackages from "./lib/rules/no-tests-in-contract-packages";
import noUnindexableMongoRegex from "./lib/rules/no-unindexable-mongo-regex";
import requireAssignInlineVarsContract from "./lib/rules/require-assign-inline-vars-contract";
import requireContractFixtureConstruction from "./lib/rules/require-contract-fixture-construction";
import requireContractResponseParse from "./lib/rules/require-contract-response-parse";
import requireHttpModuleFactory from "./lib/rules/require-http-module-factory";
import requireRunValidatorsWithUpsert from "./lib/rules/require-run-validators-with-upsert";
import requireSharedPaginationLinks from "./lib/rules/require-shared-pagination-links";
import requireToDeclaredError from "./lib/rules/require-to-declared-error";
import requireZodImportInContracts from "./lib/rules/require-zod-import-in-contracts";
import suppressionPolicy from "./lib/rules/suppression-policy";

export const rules = {
  "enforce-contract-in-controllers": enforceContractInControllers,
  "enforce-ts-rest-in-controllers": enforceTsRestInControllers,
  "enforce-zod-imports": enforceZodImports,
  "no-ambiguous-positional-parameters": noAmbiguousPositionalParameters,
  "no-empty-boolean-call": noEmptyBooleanCall,
  "no-cross-contract-imports": noCrossContractImports,
  "no-parallel-mongo-session-ops": noParallelMongoSessionOps,
  "no-raw-color": noRawColor,
  "no-raw-typography": noRawTypography,
  "no-tests-in-contract-packages": noTestsInContractPackages,
  "no-unindexable-mongo-regex": noUnindexableMongoRegex,
  "require-assign-inline-vars-contract": requireAssignInlineVarsContract,
  "require-contract-fixture-construction": requireContractFixtureConstruction,
  "require-contract-response-parse": requireContractResponseParse,
  "require-http-module-factory": requireHttpModuleFactory,
  "require-run-validators-with-upsert": requireRunValidatorsWithUpsert,
  "require-shared-pagination-links": requireSharedPaginationLinks,
  "require-to-declared-error": requireToDeclaredError,
  "require-zod-import-in-contracts": requireZodImportInContracts,
  "suppression-policy": suppressionPolicy,
};

export { checkNeverSuppressRules } from "./lib/checkNeverSuppressRules";
export { NEVER_SUPPRESS_RULES } from "./lib/internal/suppressionPolicy";
export {
  type CeilingConfig,
  type CeilingOverride,
  createLintCeilingOverrides,
} from "./lib/internal/lintCeilings/ceilingOverrides";
export type { LintCeilings } from "./lib/internal/lintCeilings/ceilingsFile";
export {
  type DeclarationFinding,
  type DeclarationReport,
  type VerifyPackageDeclarationsOptions,
  verifyPackageDeclarations,
} from "./lib/verifyPackageDeclarations";
