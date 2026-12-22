#!/usr/bin/env bash
set -euo pipefail

packages=(config contract-client contract-core json-api-nestjs testing-core util-ts)
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT

# Both consumers use the same declarations built with the pinned Zod 3 install.
node -e 'require("node:assert/strict").equal(require("zod/package.json").version, "3.25.76")'
npx nx run-many -t build -p "${packages[@]}"
npm pack --silent --pack-destination "$scratch" "${packages[@]/#/./dist/packages/}"
for version in 3.25.76 4.6.7; do
  consumer="$scratch/$version"
  mkdir "$consumer"
  echo '{}' > "$consumer/package.json"
  # oRPC declarations reference its optional OpenTelemetry peer.
  npm install --no-audit --prefix "$consumer" --ignore-scripts --no-save "$scratch"/*.tgz "zod@$version" \
    @opentelemetry/api@1.10.0 "@types/node@$(node -p "require('@types/node/package.json').version")"
  cat > "$consumer/index.ts" <<'TS'
import "@clipboard-health/config";
import "@clipboard-health/contract-client";
import "@clipboard-health/util-ts";
import { dateTimeSchema } from "@clipboard-health/contract-core";
import { dateTimeSchema as dateTimeV4 } from "@clipboard-health/contract-core/v4";
import { fieldsQuery } from "@clipboard-health/json-api-nestjs";
import { fieldsQuery as fieldsV4 } from "@clipboard-health/json-api-nestjs/v4";
import { buildContractFixture } from "@clipboard-health/testing-core";
import { z as v3 } from "zod/v3";
import { z as v4 } from "zod/v4";

const legacy = v3.object({ date: dateTimeSchema(), ...fieldsQuery({ items: ["id"] }) });
const current = v4.object({ date: dateTimeV4(), ...fieldsV4({ items: ["id"] }) });
buildContractFixture({ schema: legacy, fixture: { date: new Date() } }).date.toISOString();
buildContractFixture({ schema: current, fixture: { date: new Date() } }).date.toISOString();
TS
  (cd "$consumer" && "$OLDPWD/node_modules/.bin/tsgo" --noEmit --strict --skipLibCheck false \
    --module preserve --target es2022 index.ts)
done

# A root-only install leaves workspace-local copies of Zod 3.
npm install --no-save --ignore-scripts --workspaces --include-workspace-root zod@4.6.7
for package in "${packages[@]}"; do
  (cd "packages/$package" && node -e 'require("node:assert/strict").equal(require("zod/package.json").version, "4.6.7")')
  npx tsgo -p "packages/$package/tsconfig.lint.json"
done
npx vitest run --maxWorkers=2 "${packages[@]/#/--project=}"
