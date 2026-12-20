export default {
  semverGroups: [
    {
      dependencyTypes: ["dev", "prod", "resolutions"],
      dependencies: ["**"],
      packages: ["**"],
      range: "",
    },
  ],
  versionGroups: [
    {
      dependencies: ["@clipboard-health/**"],
      specifierTypes: ["latest"],
      isIgnored: true,
      label: "Ignore local workspace dependencies using * version.",
    },
    {
      dependencies: ["eslint", "@typescript-eslint/**"],
      isIgnored: true,
      label: "Nx isn't ready for eslint 9 upgrade yet.",
    },
    {
      dependencies: ["@swc/core", "@anthropic-ai/claude-agent-sdk"],
      isIgnored: true,
      label: "Override uses syntax unsupported by syncpack.",
    },
    {
      dependencies: ["zod"],
      dependencyTypes: ["peer"],
      packages: [
        "@clipboard-health/config",
        "@clipboard-health/contract-client",
        "@clipboard-health/contract-core",
        "@clipboard-health/json-api-nestjs",
        "@clipboard-health/testing-core",
      ],
      label: "Libraries using Zod subpaths require the ^3.25.76 peer floor.",
    },
    {
      dependencyTypes: ["peer"],
      specifierTypes: ["range", "range-complex", "range-major", "range-minor"],
      label: "Allow for flexible peer dependency versions.",
    },
    {
      dependencies: ["@types/**"],
      dependencyTypes: ["!dev"],
      isBanned: true,
      label: "@types packages should only be under devDependencies.",
    },
  ],
} satisfies import("syncpack").RcFile;
