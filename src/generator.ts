interface SchemaObject {
  type?: string;
  format?: string;
  enum?: unknown[];
  items?: SchemaObject;
  properties?: Record<string, SchemaObject>;
  required?: string[];
  $ref?: string;
}

interface Parameter {
  name: string;
  in: 'path' | 'query' | 'header' | 'cookie';
  required?: boolean;
  schema?: SchemaObject;
}

interface RequestBody {
  required?: boolean;
  content?: {
    'application/json'?: { schema?: SchemaObject };
  };
}

interface Operation {
  operationId?: string;
  summary?: string;
  parameters?: Parameter[];
  requestBody?: RequestBody;
}

type PathItem = {
  parameters?: Parameter[];
  get?: Operation;
  post?: Operation;
  put?: Operation;
  patch?: Operation;
  delete?: Operation;
  head?: Operation;
  options?: Operation;
};

interface OpenAPISpec {
  info?: { title?: string };
  servers?: Array<{ url: string }>;
  paths?: Record<string, PathItem>;
}

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'] as const;

function toSafeId(s: string): string {
  return s.replace(/[^a-zA-Z0-9_$]/g, '_').replace(/^(\d)/, '_$1');
}

function schemaToZod(schema: SchemaObject | undefined | null, isRequired: boolean): string {
  if (!schema || schema.$ref) {
    return isRequired ? 'z.unknown()' : 'z.unknown().optional()';
  }

  let base: string;
  switch (schema.type) {
    case 'string':
      if (Array.isArray(schema.enum) && schema.enum.length > 0) {
        base = `z.enum([${schema.enum.map(e => JSON.stringify(e)).join(', ')}])`;
      } else {
        base = 'z.string()';
      }
      break;
    case 'integer':
      base = 'z.number().int()';
      break;
    case 'number':
      base = 'z.number()';
      break;
    case 'boolean':
      base = 'z.boolean()';
      break;
    case 'array':
      base = `z.array(${schemaToZod(schema.items, true)})`;
      break;
    case 'object':
      if (schema.properties && Object.keys(schema.properties).length > 0) {
        const req: string[] = Array.isArray(schema.required) ? schema.required : [];
        const props = Object.entries(schema.properties).map(([k, v]) =>
          `      ${JSON.stringify(k)}: ${schemaToZod(v, req.includes(k))}`
        );
        base = `z.object({\n${props.join(',\n')}\n    })`;
      } else {
        base = 'z.record(z.string(), z.unknown())';
      }
      break;
    default:
      base = 'z.unknown()';
  }

  return isRequired ? base : `${base}.optional()`;
}

function buildShape(params: Parameter[], requestBody?: RequestBody): string {
  const lines: string[] = [];

  for (const p of params) {
    if (p.in === 'cookie' || !p.name) continue;
    const req = p.required === true || p.in === 'path';
    lines.push(`    ${JSON.stringify(p.name)}: ${schemaToZod(p.schema ?? { type: 'string' }, req)}`);
  }

  const jsonSchema = requestBody?.content?.['application/json']?.schema;
  if (jsonSchema?.type === 'object' && jsonSchema.properties) {
    const req: string[] = Array.isArray(jsonSchema.required) ? jsonSchema.required : [];
    for (const [k, v] of Object.entries(jsonSchema.properties)) {
      const isReq = req.includes(k) || requestBody?.required === true;
      lines.push(`    ${JSON.stringify(k)}: ${schemaToZod(v, isReq)}`);
    }
  }

  if (lines.length === 0) return '{}';
  return `{\n${lines.join(',\n')}\n  }`;
}

function buildHandler(method: string, path: string, params: Parameter[], requestBody?: RequestBody): string {
  const pathParams = params.filter(p => p.in === 'path').map(p => p.name);
  const queryParams = params.filter(p => p.in === 'query').map(p => p.name);
  const headerParams = params.filter(p => p.in === 'header').map(p => p.name);

  // Replace {param} with template literal interpolation in the path
  let urlPath = path;
  for (const name of pathParams) {
    urlPath = urlPath.replace(
      `{${name}}`,
      `\${encodeURIComponent(String(a[${JSON.stringify(name)}]))}`
    );
  }

  const bodySchema = requestBody?.content?.['application/json']?.schema;
  const bodyProps = bodySchema?.properties ? Object.keys(bodySchema.properties) : [];
  const hasBody = !!requestBody;

  const lines: string[] = [
    `async (args) => {`,
    `    const a: Record<string, unknown> = args as never;`,
    `    const url = new URL(\`\${BASE_URL}${urlPath}\`);`,
  ];

  for (const name of queryParams) {
    lines.push(`    if (a[${JSON.stringify(name)}] !== undefined) url.searchParams.set(${JSON.stringify(name)}, String(a[${JSON.stringify(name)}]));`);
  }

  lines.push(`    const headers: Record<string, string> = { Accept: "application/json" };`);
  lines.push(`    if (API_KEY) headers.Authorization = \`Bearer \${API_KEY}\`;`);

  for (const name of headerParams) {
    lines.push(`    if (a[${JSON.stringify(name)}]) headers[${JSON.stringify(name)}] = String(a[${JSON.stringify(name)}]);`);
  }

  const fetchParts: string[] = [`method: ${JSON.stringify(method.toUpperCase())}`, `headers`];

  if (hasBody) {
    lines.push(`    headers["Content-Type"] = "application/json";`);
    if (bodyProps.length > 0) {
      const obj = bodyProps.map(k => `${JSON.stringify(k)}: a[${JSON.stringify(k)}]`).join(', ');
      fetchParts.push(`body: JSON.stringify({ ${obj} })`);
    }
  }

  lines.push(`    const res = await fetch(url.toString(), { ${fetchParts.join(', ')} });`);
  lines.push(`    const text = await res.text();`);
  lines.push(`    return { content: [{ type: "text" as const, text: \`[\${res.status}] \${text}\` }] };`);
  lines.push(`  }`);

  return lines.join('\n  ');
}

export function generate(rawSpec: unknown): { code: string; serverName: string; baseUrl: string } {
  const spec = rawSpec as OpenAPISpec;
  const baseUrl = (spec.servers?.[0]?.url ?? 'http://localhost:8080').replace(/\/$/, '');
  const title = spec.info?.title ?? 'api';
  const serverName = title
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-') || 'api';

  const toolBlocks: string[] = [];

  for (const [path, pathItem] of Object.entries(spec.paths ?? {})) {
    const pathLevelParams: Parameter[] = (pathItem as PathItem).parameters ?? [];

    for (const method of HTTP_METHODS) {
      const op = (pathItem as PathItem)[method];
      if (!op) continue;

      const opId = op.operationId ?? toSafeId(`${method}${path}`);
      const allParams: Parameter[] = [...pathLevelParams, ...(op.parameters ?? [])];
      const description = op.summary ?? `${method.toUpperCase()} ${path}`;
      const shape = buildShape(allParams, op.requestBody);
      const handler = buildHandler(method, path, allParams, op.requestBody);

      toolBlocks.push(
`server.tool(
  ${JSON.stringify(opId)},
  ${JSON.stringify(description)},
  ${shape},
  ${handler}
);`
      );
    }
  }

  const code = [
    `// Generated by spec-mcp — do not edit manually`,
    `// Run:     tsx mcp-server.ts`,
    `// Compile: tsc --module NodeNext --moduleResolution NodeNext --target ES2022 mcp-server.ts`,
    ``,
    `import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";`,
    `import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";`,
    `import { z } from "zod";`,
    ``,
    `const BASE_URL = (process.env.API_BASE_URL ?? ${JSON.stringify(baseUrl)}).replace(/\\/$/, "");`,
    `const API_KEY = process.env.API_KEY ?? "";`,
    ``,
    `const server = new McpServer({ name: ${JSON.stringify(serverName)}, version: "1.0.0" });`,
    ``,
    toolBlocks.join('\n\n'),
    ``,
    `await server.connect(new StdioServerTransport());`,
    ``,
  ].join('\n');

  return { code, serverName, baseUrl };
}
