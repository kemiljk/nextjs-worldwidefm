import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { parseSync } from 'oxc-parser';
import { UPLOAD_ROUTE_MAX_DURATION_SEC } from '@/lib/upload-config';

const UPLOAD_ROUTES = [
  'app/api/upload-drive/route.ts',
  'app/api/upload-media/route.ts',
  'app/api/upload-mixcloud/route.ts',
];

function maxDurationInitializer(source: string) {
  const { program, errors } = parseSync('route.ts', source);
  expect(errors).toEqual([]);
  for (const statement of program.body) {
    if (statement.type !== 'ExportNamedDeclaration') continue;
    if (statement.declaration?.type !== 'VariableDeclaration') continue;
    for (const { id, init } of statement.declaration.declarations) {
      if (id.type === 'Identifier' && id.name === 'maxDuration') return init;
    }
  }
}

describe('upload route maxDuration', () => {
  for (const route of UPLOAD_ROUTES) {
    it(`${route} exports the upload budget as a number literal`, () => {
      const initializer = maxDurationInitializer(readFileSync(route, 'utf8'));
      expect(initializer).toMatchObject({ type: 'Literal', value: UPLOAD_ROUTE_MAX_DURATION_SEC });
    });
  }
});
