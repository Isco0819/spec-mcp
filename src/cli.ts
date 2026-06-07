import { readFileSync, writeFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import yaml from 'js-yaml';
import { generate } from './generator.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);

const isDemo = argv.includes('--demo');
const specIdx = argv.indexOf('--spec');
const outIdx = argv.indexOf('--out');
const specArg = specIdx !== -1 ? argv[specIdx + 1] : undefined;
const outPath = outIdx !== -1 ? argv[outIdx + 1] : 'mcp-server.ts';

if (!isDemo && !specArg) {
  console.error('Usage:');
  console.error('  spec-mcp --spec path/to/openapi.json [--out mcp-server.ts]');
  console.error('  spec-mcp --spec path/to/openapi.yaml [--out mcp-server.ts]');
  console.error('  spec-mcp --demo');
  process.exit(1);
}

let rawSpec: unknown;

if (isDemo) {
  rawSpec = JSON.parse(readFileSync(resolve(__dirname, 'petstore3.json'), 'utf-8'));
} else {
  const content = readFileSync(resolve(specArg!), 'utf-8');
  rawSpec = (specArg!.endsWith('.yaml') || specArg!.endsWith('.yml'))
    ? yaml.load(content)
    : JSON.parse(content);
}

const { code, serverName, baseUrl } = generate(rawSpec);
const absOut = resolve(outPath);
writeFileSync(absOut, code, 'utf-8');

const configSnippet = JSON.stringify(
  {
    mcpServers: {
      [serverName]: {
        command: 'npx',
        args: ['--yes', 'tsx', absOut],
        env: {
          API_BASE_URL: baseUrl,
          API_KEY: '<your-api-key>',
        },
      },
    },
  },
  null,
  2
);

console.log(`Generated: ${absOut}`);
console.log(`\nTo run the server:\n  npx tsx ${outPath}`);
console.log('\n--- Claude Desktop config (paste into claude_desktop_config.json) ---');
console.log(configSnippet);
