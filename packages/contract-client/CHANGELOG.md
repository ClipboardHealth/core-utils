# Changelog

## Unreleased

### Breaking changes

- `ContractClientError<TErrorMap>` now accepts a procedure error map instead of a body type.
  Declared HTTP errors relate status literals to their parsed bodies. No unconditional
  `apiErrors` or `undefined` member is added to a declared body's type. Procedures without
  declared errors have no `http` member. Preserve explicit status literals to enable narrowing.
- Undeclared 4xx/5xx statuses now return `ContractClientUndeclaredStatusError`
  (`_tag: "undeclaredStatus"`) with status and headers only, even for valid JSON:API bodies
  or unparseable bodies. Exhaustive error handlers must handle this new member.
- Logger adapters must implement `warn` as well as `error`. Undeclared statuses emit
  `orpc.client.undeclared_error_status` and a warn log.
- Declared 4xx/5xx body mismatches retain `downstreamStatus` and `headers`, with no body
  property. Their telemetry moves to `orpc.client.error_response_validation.failure`
  and the corresponding error log; both include status. Success-validation failures
  retain the existing telemetry and have undefined `downstreamStatus`.
- Received 3xx responses now pass through success decoding and validation. Valid bodies
  return `success(output)`; mismatches return response-validation failures. Redirect
  bodies are no longer cancelled without validation.
- HTTP and response-validation failures no longer retain internal response causes, including
  raw decoded bodies, validation inputs and parser diagnostics. Matched HTTP errors expose
  only their schema-parsed body. Caller interceptor errors retain their class and context;
  internal response errors are removed from their `cause` chain, own data properties, arrays
  and plain objects. Accessor properties, other class instances, prototype-held data and
  closures are not inspected, so interceptors that store the original error there must not
  expose it. Transport failures retain their original cause.
- Optional error-map `status` and `data` fields include their runtime fallback possibilities
  in the HTTP error type: the code's default status and `apiErrors`, respectively.

The repository's independent Nx release workflow derives the next package version from
conventional commits. This change uses a breaking conventional commit; no version is
manually assigned here.
