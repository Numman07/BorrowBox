#!/usr/bin/env node
/**
 * Generate the Postman collection from the running API's
 * OpenAPI document (Phase 13). Usage:
 *   node scripts/generate-postman.mjs [baseUrl]
 * Writes docs/postman/BorrowBox.postman_collection.json and
 * docs/postman/BorrowBox-Local.postman_environment.json.
 * No credentials are embedded; log in through Postman so the
 * session + CSRF cookies are captured by its cookie jar.
 */
import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const baseUrl = process.argv[2] ?? 'http://127.0.0.1:3000';

const response = await fetch(`${baseUrl}/api/docs-json`);
if (!response.ok) {
  console.error(`Could not fetch OpenAPI from ${baseUrl}/api/docs-json (${response.status})`);
  process.exit(1);
}
const openapi = await response.json();

function exampleFromSchema(schema, seen = new Set()) {
  if (schema === undefined || schema === null) return undefined;
  if (schema.$ref !== undefined) {
    const name = schema.$ref.split('/').pop();
    if (seen.has(name)) return {};
    seen.add(name);
    return exampleFromSchema(openapi.components?.schemas?.[name], seen);
  }
  if (schema.example !== undefined) return schema.example;
  if (schema.enum !== undefined) return schema.enum[0];
  if (schema.type === 'object' || schema.properties !== undefined) {
    const out = {};
    for (const [key, value] of Object.entries(schema.properties ?? {})) {
      const example = exampleFromSchema(value, new Set(seen));
      if (example !== undefined) out[key] = example;
    }
    return out;
  }
  if (schema.type === 'array') return [exampleFromSchema(schema.items, seen)];
  if (schema.type === 'string') {
    if (schema.format === 'date-time') return '2026-12-20T10:00:00.000Z';
    if (schema.format === 'uuid') return '{{exampleUuid}}';
    if (schema.format === 'email') return 'ayesha.demo@borrowbox.local';
    return 'example';
  }
  if (schema.type === 'number' || schema.type === 'integer') return 1;
  if (schema.type === 'boolean') return true;
  return undefined;
}

const folders = new Map();
let operationCount = 0;
for (const [path, operations] of Object.entries(openapi.paths ?? {})) {
  for (const [method, operation] of Object.entries(operations)) {
    if (typeof operation !== 'object') continue;
    operationCount += 1;
    const tag = operation.tags?.[0] ?? 'API';
    if (!folders.has(tag)) folders.set(tag, []);
    const urlPath = path.replace(/\{(\w+)\}/g, ':$1');
    const query = (operation.parameters ?? [])
      .filter((parameter) => parameter.in === 'query')
      .map((parameter) => ({
        key: parameter.name,
        value: String(exampleFromSchema(parameter.schema) ?? ''),
        disabled: parameter.required !== true,
      }));
    const headers = [{ key: 'X-CSRF-Token', value: '{{csrfToken}}' }];
    const item = {
      name: operation.summary ?? `${method.toUpperCase()} ${path}`,
      request: {
        method: method.toUpperCase(),
        header: headers,
        url: {
          raw: `{{baseUrl}}${urlPath}`,
          host: ['{{baseUrl}}'],
          path: urlPath.split('/').filter(Boolean),
          query,
          variable: (operation.parameters ?? [])
            .filter((parameter) => parameter.in === 'path')
            .map((parameter) => ({ key: parameter.name, value: '{{exampleUuid}}' })),
        },
        description:
          'Session + CSRF cookies come from logging in first (Postman cookie jar). ' +
          'Copy the borrowbox_csrf cookie value into the csrfToken environment variable.',
      },
    };
    const jsonBody = operation.requestBody?.content?.['application/json']?.schema;
    if (jsonBody !== undefined) {
      item.request.body = {
        mode: 'raw',
        raw: JSON.stringify(exampleFromSchema(jsonBody) ?? {}, null, 2),
        options: { raw: { language: 'json' } },
      };
      headers.push({ key: 'Content-Type', value: 'application/json' });
    } else if (operation.requestBody?.content?.['multipart/form-data'] !== undefined) {
      item.request.body = { mode: 'formdata', formdata: [{ key: 'image', type: 'file', src: [] }] };
    }
    folders.get(tag).push(item);
  }
}

const collection = {
  info: {
    name: 'BorrowBox API (local)',
    description:
      'Generated from the live OpenAPI document by scripts/generate-postman.mjs. ' +
      'Start the API locally, import the BorrowBox-Local environment, log in, ' +
      'then copy the borrowbox_csrf cookie into csrfToken. Sensitive steps ' +
      '(MFA codes, email-change tokens) are manual: read them from your ' +
      'authenticator app / local mail outbox, never from this file.',
    schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
  },
  item: [...folders.entries()].map(([name, items]) => ({ name, item: items })),
};

const environment = {
  name: 'BorrowBox-Local',
  values: [
    { key: 'baseUrl', value: 'http://127.0.0.1:3000', enabled: true },
    { key: 'csrfToken', value: '', enabled: true },
    { key: 'exampleUuid', value: '00000000-0000-4000-8000-000000000000', enabled: true },
  ],
};

writeFileSync(
  join(ROOT, 'docs/postman/BorrowBox.postman_collection.json'),
  `${JSON.stringify(collection, null, 2)}\n`,
);
writeFileSync(
  join(ROOT, 'docs/postman/BorrowBox-Local.postman_environment.json'),
  `${JSON.stringify(environment, null, 2)}\n`,
);
console.log(`Postman collection written: ${operationCount} operations in ${folders.size} folders.`);
