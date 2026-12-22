import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_CONTRACT_URL =
  process.env.GATHER_MCP_CONTRACT_URL || "https://gatherplan.app/api/mcp/contract";
const SUPPORTED_SCHEMA_MAJOR = 1;
const FETCH_TIMEOUT_MS = 15_000;

function parseArgs(argv) {
  const opts = { url: null, file: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--file") {
      if (!argv[i + 1]) {
        throw new Error("Missing value for --file");
      }
      opts.file = argv[++i];
    } else if (arg === "--url") {
      if (!argv[i + 1]) {
        throw new Error("Missing value for --url");
      }
      opts.url = argv[++i];
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: node scripts/sync-contract.mjs [--url <https://...>] [--file <path/to/contract.json>]",
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  if (opts.file && opts.url) {
    throw new Error("Pass either --file or --url, not both.");
  }
  if (!opts.file && !opts.url) {
    opts.url = DEFAULT_CONTRACT_URL;
  }
  return opts;
}

async function loadContract({ url, file }) {
  if (file) {
    const resolved = path.resolve(process.cwd(), file);
    return JSON.parse(readFileSync(resolved, "utf8"));
  }
  if (url.startsWith("file://")) {
    return JSON.parse(readFileSync(new URL(url), "utf8"));
  }
  if (!/^https?:\/\//.test(url)) {
    throw new Error(`Unsupported contract URL scheme "${url}" (expected https://, http://, or file://).`);
  }
  const response = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "gather-plugin-contract-sync" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Failed to fetch MCP contract from ${url}: HTTP ${response.status}`);
  }
  return response.json();
}

function validateContract(contract) {
  if (!contract || typeof contract !== "object" || Array.isArray(contract)) {
    throw new Error("Invalid contract payload: expected JSON object.");
  }

  const schemaVersion = contract.schema_version;
  if (typeof schemaVersion !== "string" || !/^\d+\.\d+\.\d+$/.test(schemaVersion)) {
    throw new Error(
      `Missing or invalid schema_version "${String(schemaVersion)}". Refusing to sync.`,
    );
  }
  const major = Number(schemaVersion.split(".")[0]);
  if (major !== SUPPORTED_SCHEMA_MAJOR) {
    throw new Error(
      `Unsupported contract schema_version "${schemaVersion}" (expected major ${SUPPORTED_SCHEMA_MAJOR}.x). Refusing to sync.`,
    );
  }

  const version = contract.server?.version;
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(`Invalid server.version "${String(version)}".`);
  }

  const endpoint = contract.server?.endpoint;
  if (typeof endpoint !== "string" || !/^https?:\/\//.test(endpoint)) {
    throw new Error(`Invalid server.endpoint "${String(endpoint)}".`);
  }

  if (!Array.isArray(contract.tools) || contract.tools.length === 0) {
    throw new Error("Contract tools array is missing or empty.");
  }
  if (typeof contract.tool_count === "number" && contract.tool_count !== contract.tools.length) {
    throw new Error(
      `Contract tool_count (${contract.tool_count}) does not match tools.length (${contract.tools.length}).`,
    );
  }
  const toolNames = new Set();
  for (const tool of contract.tools) {
    if (!tool || typeof tool.name !== "string" || !/^gather_[a-z0-9_]+$/.test(tool.name)) {
      throw new Error(`Invalid contract tool entry: ${JSON.stringify(tool)}`);
    }
    if (toolNames.has(tool.name)) {
      throw new Error(`Duplicate contract tool "${tool.name}".`);
    }
    toolNames.add(tool.name);
  }

  if (!Array.isArray(contract.tool_groups) || contract.tool_groups.length === 0) {
    throw new Error("Contract tool_groups array is missing or empty.");
  }
  for (const group of contract.tool_groups) {
    if (
      !group ||
      typeof group.id !== "string" ||
      group.id.trim().length === 0 ||
      typeof group.title !== "string" ||
      group.title.trim().length === 0 ||
      !Array.isArray(group.tools) ||
      group.tools.length === 0
    ) {
      throw new Error(`Invalid contract tool_group entry: ${JSON.stringify(group)}`);
    }
    for (const toolName of group.tools) {
      if (!toolNames.has(toolName)) {
        throw new Error(`Contract tool_group "${group.id}" references unknown tool "${String(toolName)}".`);
      }
    }
  }

  if (!Array.isArray(contract.clients) || contract.clients.length === 0) {
    throw new Error("Contract clients array is missing or empty.");
  }
  if (
    typeof contract.client_count === "number" &&
    contract.client_count !== contract.clients.length
  ) {
    throw new Error(
      `Contract client_count (${contract.client_count}) does not match clients.length (${contract.clients.length}).`,
    );
  }

  if (!Array.isArray(contract.scopes) || contract.scopes.length === 0) {
    throw new Error("Contract scopes array is missing or empty.");
  }
  const scopeIds = new Set();
  for (const scope of contract.scopes) {
    if (
      !scope ||
      typeof scope.id !== "string" ||
      scope.id.trim().length === 0 ||
      typeof scope.mode !== "string" ||
      scope.mode.trim().length === 0 ||
      typeof scope.description !== "string" ||
      scope.description.trim().length === 0
    ) {
      throw new Error(`Invalid contract scope entry: ${JSON.stringify(scope)}`);
    }
    if (scopeIds.has(scope.id)) {
      throw new Error(`Duplicate contract scope "${scope.id}".`);
    }
    scopeIds.add(scope.id);
  }

  if (!Array.isArray(contract.prompts) || contract.prompts.length === 0) {
    throw new Error("Contract prompts array is missing or empty.");
  }
  for (const prompt of contract.prompts) {
    if (typeof prompt !== "string" || prompt.trim().length === 0) {
      throw new Error(`Invalid contract prompt entry: ${JSON.stringify(prompt)}`);
    }
  }

  if (!Array.isArray(contract.plans?.required) || contract.plans.required.length === 0) {
    throw new Error("Contract plans.required array is missing or empty.");
  }

  if (
    typeof contract.settings?.connected_apps_path !== "string" ||
    typeof contract.settings?.api_keys_path !== "string"
  ) {
    throw new Error("Contract settings paths are missing.");
  }
}

function buildContractSnapshot(contract) {
  return {
    schema_version: contract.schema_version,
    server: {
      name: contract.server.name ?? "gather",
      version: contract.server.version,
      endpoint: contract.server.endpoint,
      ...(typeof contract.server.contract_url === "string"
        ? { contract_url: contract.server.contract_url }
        : {}),
    },
    tool_count: contract.tools.length,
    scopes: contract.scopes.map(({ id, mode, description }) => ({
      id,
      mode,
      description,
    })),
    tool_groups: contract.tool_groups.map(({ id, title, scopes, tools }) => ({
      id,
      title,
      scopes: Array.isArray(scopes) ? [...scopes] : [],
      tools: [...tools],
    })),
    tools: contract.tools.map(({ name, group, mode, destructive, required_scopes }) => ({
      name,
      group,
      mode,
      destructive: Boolean(destructive),
      required_scopes: Array.isArray(required_scopes) ? [...required_scopes] : [],
    })),
    prompts: [...contract.prompts],
    ...(Array.isArray(contract.app_resources)
      ? { app_resources: [...contract.app_resources] }
      : {}),
  };
}

function replaceManagedBlock(content, marker, replacement, filePath) {
  const beginTag = `<!-- BEGIN:${marker} -->`;
  const endTag = `<!-- END:${marker} -->`;
  const startIdx = content.indexOf(beginTag);
  const endIdx = content.indexOf(endTag);

  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    throw new Error(`Missing managed block ${beginTag} ... ${endTag} in ${filePath}.`);
  }

  const before = content.slice(0, startIdx + beginTag.length);
  const after = content.slice(endIdx);
  return `${before}\n${replacement}\n${after}`;
}

function formatPlanList(plans) {
  if (plans.length === 1) return plans[0];
  if (plans.length === 2) return `${plans[0]} and ${plans[1]}`;
  return `${plans.slice(0, -1).join(", ")}, and ${plans[plans.length - 1]}`;
}

function writeIfChanged(relPath, nextContent, changedFiles) {
  const fullPath = path.join(ROOT, relPath);
  const prevContent = existsSync(fullPath) ? readFileSync(fullPath, "utf8") : "";
  if (prevContent !== nextContent) {
    writeFileSync(fullPath, nextContent, "utf8");
    changedFiles.push(relPath);
  }
}

function updateJsonFile(relPath, mutator, changedFiles) {
  const fullPath = path.join(ROOT, relPath);
  const raw = readFileSync(fullPath, "utf8");
  const data = JSON.parse(raw);
  mutator(data);
  const next = `${JSON.stringify(data, null, 2)}\n`;
  writeIfChanged(relPath, next, changedFiles);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const contract = await loadContract(opts);
  validateContract(contract);

  const version = contract.server.version;
  const endpoint = contract.server.endpoint;
  const toolCount = contract.tools.length;
  const scopeList = contract.scopes.map((s) => `\`${s.id}\``).join(", ");
  const planList = formatPlanList(contract.plans.required);
  const changedFiles = [];

  // 1. Update managed template blocks in README.md only
  const readmePath = path.join(ROOT, "README.md");
  let readme = readFileSync(readmePath, "utf8");

  const groupSummary = contract.tool_groups.map((group) => group.title.trim()).join(" · ");
  const featuresBlock = `- **${toolCount} Studio Planning Tools (\`v${version}\`)**: ${groupSummary}.`;
  readme = replaceManagedBlock(readme, "CONTRACT_FEATURES", featuresBlock, "README.md");

  const workspaceAppsPath =
    typeof contract.settings?.path === "string" && contract.settings.path.length > 0
      ? contract.settings.path
      : "Settings -> Workspace -> API & Agents";

  const authBlock = [
    `- **Interactive AI Clients (Recommended)**: Use **OAuth 2.1**. Connect with only \`${endpoint}\`; Gather automatically advertises RFC 9728 / RFC 8414 discovery metadata, registers your client via RFC 7591, opens \`/oauth/authorize\` for studio & scope approval, and attributes every action to your Gather member account. Manage or revoke your connected apps anytime in **${contract.settings.connected_apps_path}** (workspace admins can also review workspace-wide connections under **${workspaceAppsPath}**).`,
    `- **Headless Automation / CI**: Workspace Admins on **${planList}** plans can still create scoped \`gth_live_…\` Workspace API keys under **${contract.settings.api_keys_path}** (${scopeList}).`,
  ].join("\n");
  readme = replaceManagedBlock(readme, "CONTRACT_AUTH", authBlock, "README.md");

  writeIfChanged("README.md", readme, changedFiles);

  // 2. Write normalized offline contract snapshot
  const snapshot = buildContractSnapshot(contract);
  writeIfChanged("contract.snapshot.json", `${JSON.stringify(snapshot, null, 2)}\n`, changedFiles);

  // 3. Update versions and endpoint URLs across all 7 plugin manifests
  updateJsonFile("plugin.json", (d) => {
    d.version = version;
  }, changedFiles);

  updateJsonFile("mcp_config.json", (d) => {
    if (d.mcpServers?.gather) d.mcpServers.gather.serverUrl = endpoint;
  }, changedFiles);

  updateJsonFile(".mcp.json", (d) => {
    if (d.mcpServers?.gather) d.mcpServers.gather.url = endpoint;
  }, changedFiles);

  updateJsonFile(".claude-plugin/plugin.json", (d) => {
    d.version = version;
  }, changedFiles);

  updateJsonFile(".claude-plugin/marketplace.json", (d) => {
    if (Array.isArray(d.plugins) && d.plugins[0]) {
      d.plugins[0].version = version;
    }
  }, changedFiles);

  updateJsonFile(".codex-plugin/plugin.json", (d) => {
    d.version = version;
  }, changedFiles);

  updateJsonFile("codex/plugin.json", (d) => {
    d.version = version;
    if (d.mcpServers?.gather) d.mcpServers.gather.url = endpoint;
  }, changedFiles);

  // 4. Update EXPECTED_VERSION in scripts/validate.mjs
  const validatePath = path.join(ROOT, "scripts/validate.mjs");
  const validateSrc = readFileSync(validatePath, "utf8");
  const nextValidateSrc = validateSrc.replace(
    /const EXPECTED_VERSION = "[^"]+";/,
    `const EXPECTED_VERSION = "${version}";`,
  );
  if (!nextValidateSrc.includes(`const EXPECTED_VERSION = "${version}";`)) {
    throw new Error("Could not locate EXPECTED_VERSION in scripts/validate.mjs.");
  }
  writeIfChanged("scripts/validate.mjs", nextValidateSrc, changedFiles);

  if (changedFiles.length === 0) {
    console.log(
      `Contract sync complete (schema v${contract.schema_version}, server v${version}, ${toolCount} tools): already up to date.`,
    );
  } else {
    console.log(
      `Contract sync updated ${changedFiles.length} file(s) (schema v${contract.schema_version}, server v${version}, ${toolCount} tools):`,
    );
    for (const file of changedFiles) {
      console.log(` - ${file}`);
    }
  }
}

main().catch((err) => {
  console.error("MCP contract sync failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
