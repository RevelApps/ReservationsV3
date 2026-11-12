// Writes openapi/openapi.json from the Zod registry. Run: npm run contracts:build
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildOpenApiDocument } from './registry.ts';

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const { version } = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')) as { version: string };
const outDir = join(packageRoot, 'openapi');
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'openapi.json'), JSON.stringify(buildOpenApiDocument(version), null, 2) + '\n');
console.log('openapi/openapi.json written');
