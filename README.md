# spec-mcp

Generate a working MCP server from an OpenAPI 3.x spec in one command.

## Quick start — demo (no spec needed)

```bash
npx spec-mcp --demo
```

This generates `mcp-server.ts` wired to the public Petstore API with 3 tools:
- `findPetsByStatus` — query pets by status
- `getPetById` — fetch a single pet by ID
- `getInventory` — get store inventory counts

## Usage with your own API

```bash
# JSON spec
npx spec-mcp --spec path/to/openapi.json

# YAML spec
npx spec-mcp --spec path/to/openapi.yaml

# Custom output path
npx spec-mcp --spec openapi.json --out my-api-server.ts
```

## Running the generated server

The generated `mcp-server.ts` requires `@modelcontextprotocol/sdk` and `zod` in the output directory.

```bash
# Install runtime deps once
npm install @modelcontextprotocol/sdk zod

# Run (zero-build, recommended)
npx tsx mcp-server.ts

# Or compile first
tsc --module NodeNext --moduleResolution NodeNext --target ES2022 mcp-server.ts
node mcp-server.js
```

## Environment variables

| Variable | Default | Description |
|----------|---------|-------------|
| `API_BASE_URL` | Value from `servers[0].url` | Base URL to relay requests to |
| `API_KEY` | _(empty)_ | Sent as `Authorization: Bearer <token>` |

## Adding to Claude Desktop

After running `spec-mcp`, the tool prints a config snippet. Paste it into:

**macOS:** `~/Library/Application Support/Claude/claude_desktop_config.json`  
**Windows:** `%APPDATA%\Claude\claude_desktop_config.json`

Example:
```json
{
  "mcpServers": {
    "petstore": {
      "command": "npx",
      "args": ["--yes", "tsx", "/absolute/path/to/mcp-server.ts"],
      "env": {
        "API_BASE_URL": "https://petstore3.swagger.io/api/v3",
        "API_KEY": ""
      }
    }
  }
}
```

## What gets generated

For each OpenAPI operation, spec-mcp creates an MCP tool:

- **name** = `operationId` (fallback: `method_path`)
- **description** = `summary`
- **inputSchema** = Zod shape from `parameters` + `requestBody.content['application/json'].schema`
- **handler** = `fetch` call to `BASE_URL + path`, query params set on URL, body JSON-encoded, `Authorization` header from `API_KEY`

## Local development

```bash
git clone <repo>
cd spec-mcp
npm install

# Run demo
npm run demo

# Run on your spec
npm run dev -- --spec path/to/openapi.json
```
