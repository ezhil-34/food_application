import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { it } from 'node:test';
import { ROOT_DIR, schema, SERVER_DIR } from '../src/config.js';

const example = fs.readFileSync(path.join(SERVER_DIR, '.env.example'), 'utf8');

it('documents only settings that exist', () => {
  const documented = [...example.matchAll(/^(?:# )?([A-Z][A-Z_]+)=/gm)].map(([, name]) => name!);
  assert.ok(documented.length > 20);
  for (const name of documented) assert.ok(name in schema.shape, `${name} is in .env.example but not in config.ts`);
});

it('ships no credentials in the example file', () => {
  for (const [, name, value] of example.matchAll(/^([A-Z_]*(?:KEY|SECRET|EMAIL|JSON)[A-Z_]*)=(.*)$/gm)) {
    assert.equal(value, '', `${name} should be empty`);
  }
  assert.ok(!example.includes('BEGIN PRIVATE KEY'));
});

it('keeps local secrets and data out of git', () => {
  const ignored = fs.readFileSync(path.join(ROOT_DIR, '.gitignore'), 'utf8').split(/\r?\n/);
  for (const rule of ['.env', '*.db', 'serviceAccountKey.json']) assert.ok(ignored.includes(rule), rule);
  assert.ok(ignored.includes('!.env.example'));
});
