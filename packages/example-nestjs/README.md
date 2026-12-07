# @clipboard-health/example-nestjs <!-- omit from toc -->

A NestJS application using our libraries, primarily for end-to-end testing.

## Table of contents <!-- omit from toc -->

- [Usage](#usage)
  - [Send requests](#send-requests)
- [Local development commands](#local-development-commands)

## Usage

```bash
# Start NestJS application
npx nx serve example-nestjs
```

### Send requests

Install the [REST Client](https://marketplace.visualstudio.com/items?itemName=humao.rest-client) VSCode extension and open [`requests.http`](./requests.http) to send requests.

`GET /users` is a ts-rest route and `GET /orpc/users` is its oRPC twin; both use the same query schema.

## Local development commands

See [`package.json`](./package.json) `scripts` for a list of commands.
