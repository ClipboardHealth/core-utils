import { ok } from "node:assert/strict";

import type { input as Zod3Input, output as Zod3Output, ZodType, ZodTypeDef } from "zod/v3";
import { type $ZodType, type input, type output, safeParse } from "zod/v4/core";

type ContractFixtureSchema = ZodType<unknown> | $ZodType;
type SchemaInput<Schema extends ContractFixtureSchema> =
  Schema extends ZodType<unknown> ? Zod3Input<Schema> : input<Schema>;
type SchemaOutput<Schema extends ContractFixtureSchema> =
  Schema extends ZodType<unknown> ? Zod3Output<Schema> : output<Schema>;

type FixtureBuilder<Input, Output> = (overrides?: Partial<Input>) => Output;

interface BuildContractFixtureRequest<Schema extends ContractFixtureSchema> {
  fixture: SchemaInput<Schema>;
  schema: Schema;
}

interface CreateContractFixtureBuilderRequest<Schema extends ContractFixtureSchema> {
  defaults: SchemaInput<Schema> & object;
  schema: Schema;
}

export function buildContractFixture<Schema extends ContractFixtureSchema>(
  request: BuildContractFixtureRequest<Schema>,
): SchemaOutput<Schema>;
export function buildContractFixture<Input, Output>(
  request: BuildContractFixtureRequest<ZodType<Output, ZodTypeDef, Input>>,
): Output;
export function buildContractFixture(
  request: BuildContractFixtureRequest<ContractFixtureSchema>,
): unknown {
  const { fixture, schema } = request;
  ok(typeof schema === "object" && schema !== null, "Expected a Zod schema");
  if ("_zod" in schema) {
    const result = safeParse(schema, fixture);
    if (!result.success) {
      throw result.error;
    }
    return result.data;
  }

  return schema.parse(fixture);
}

export function createContractFixtureBuilder<Schema extends ContractFixtureSchema>(
  request: CreateContractFixtureBuilderRequest<Schema>,
): FixtureBuilder<SchemaInput<Schema>, SchemaOutput<Schema>>;
export function createContractFixtureBuilder<Input extends object, Output>(
  request: CreateContractFixtureBuilderRequest<ZodType<Output, ZodTypeDef, Input>>,
): FixtureBuilder<Input, Output>;
export function createContractFixtureBuilder<Schema extends ContractFixtureSchema>(
  request: CreateContractFixtureBuilderRequest<Schema>,
): FixtureBuilder<SchemaInput<Schema>, SchemaOutput<Schema>> {
  const { defaults, schema } = request;
  return (overrides) => buildContractFixture({ fixture: { ...defaults, ...overrides }, schema });
}
