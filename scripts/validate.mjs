import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXPECTED_VERSION = "1.4.1";
const DEFAULT_SNAPSHOT_PATH = path.join(ROOT, "contract.snapshot.json");
const SUPPORTED_SCHEMA_MAJOR = 1;
const FETCH_TIMEOUT_MS = 15_000;

const REQUIRED_SKILLS = [
  "skills/gather-resourcing/SKILL.md",
  "skills/gather-weekly-hygiene/SKILL.md",
];

// Internal gated Pipeline MCP tools excluded from the public /api/mcp/contract.
// Skills may reference these only when explicitly documented as internal gated tools.
const INTERNAL_GATED_TOOLS = new Set([
  "gather_list_leads",
  "gather_get_lead",
  "gather_get_pipeline_summary",
  "gather_create_lead",
  "gather_update_lead",
  "gather_log_lead_activity",
  "gather_convert_lead_to_project",
  "gather_update_client_followup",
]);

const BANNED_STALE_KEYS = [
  { key: "weeklyCapacity", replacement: "weekly_capacity_hours" },
  { key: "workDays", replacement: "work_days" },
  { key: "countryCode", replacement: "country_code" },
  { key: "upcoming_allocations", replacement: "upcoming_allocation_count" },
];

const errors = [];

function assert(cond, message) {
  if (!cond) {
    errors.push(message);
  }
}

function parseArgs(argv) {
  const opts = { contractFile: null, contractUrl: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--contract-file") {
      if (!argv[i + 1]) {
        throw new Error("Missing value for --contract-file");
      }
      opts.contractFile = argv[++i];
    } else if (arg === "--contract-url") {
      if (!argv[i + 1]) {
        throw new Error("Missing value for --contract-url");
      }
      opts.contractUrl = argv[++i];
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: node scripts/validate.mjs [--contract-file <path>] [--contract-url <https://...>]",
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  if (opts.contractFile && opts.contractUrl) {
    throw new Error("Pass either --contract-file or --contract-url, not both.");
  }
  return opts;
}

function readJson(relPath) {
  const fullPath = path.join(ROOT, relPath);
  if (!existsSync(fullPath)) {
    errors.push(`Missing JSON file: ${relPath}`);
    return null;
  }
  try {
    return JSON.parse(readFileSync(fullPath, "utf8"));
  } catch (err) {
    errors.push(`Invalid JSON in ${relPath}: ${err.message}`);
    return null;
  }
}

async function loadContract(opts) {
  if (opts.contractUrl) {
    if (opts.contractUrl.startsWith("file://")) {
      return {
        loaded: true,
        source: opts.contractUrl,
        data: JSON.parse(readFileSync(new URL(opts.contractUrl), "utf8")),
      };
    }
    if (!/^https?:\/\//.test(opts.contractUrl)) {
      throw new Error(
        `Unsupported --contract-url scheme "${opts.contractUrl}" (expected https://, http://, or file://).`,
      );
    }
    const response = await fetch(opts.contractUrl, {
      headers: { Accept: "application/json", "User-Agent": "gather-plugin-validator" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`Failed to fetch contract from ${opts.contractUrl}: HTTP ${response.status}`);
    }
    return { loaded: true, source: opts.contractUrl, data: await response.json() };
  }

  const resolvedPath = opts.contractFile
    ? path.resolve(process.cwd(), opts.contractFile)
    : DEFAULT_SNAPSHOT_PATH;
  const label = opts.contractFile ? opts.contractFile : "contract.snapshot.json";

  if (!existsSync(resolvedPath)) {
    errors.push(`Missing contract file: ${label}`);
    return { loaded: false, source: label, data: null };
  }
  try {
    return { loaded: true, source: label, data: JSON.parse(readFileSync(resolvedPath, "utf8")) };
  } catch (err) {
    errors.push(`Invalid JSON in ${label}: ${err.message}`);
    return { loaded: false, source: label, data: null };
  }
}

function checkRelativeTarget(sourceFile, targetPath, expectDir = false) {
  if (typeof targetPath !== "string" || targetPath.length === 0) {
    errors.push(`${sourceFile}: empty or non-string path reference`);
    return;
  }
  if (/^https?:\/\//.test(targetPath)) return;
  if (path.isAbsolute(targetPath)) {
    errors.push(`${sourceFile}: absolute path reference not allowed: ${targetPath}`);
    return;
  }
  const resolved = path.resolve(ROOT, targetPath);
  if (resolved !== ROOT && !resolved.startsWith(`${ROOT}${path.sep}`)) {
    errors.push(`${sourceFile}: path escapes repository root: ${targetPath}`);
    return;
  }
  if (!existsSync(resolved)) {
    errors.push(`${sourceFile}: referenced path does not exist: ${targetPath}`);
    return;
  }
  if (expectDir && !statSync(resolved).isDirectory()) {
    errors.push(`${sourceFile}: expected directory for ${targetPath}`);
  }
}

function extractManagedBlock(content, marker, filePath) {
  const beginTag = `<!-- BEGIN:${marker} -->`;
  const endTag = `<!-- END:${marker} -->`;
  const startIdx = content.indexOf(beginTag);
  const endIdx = content.indexOf(endTag);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    errors.push(`${filePath}: missing managed block ${beginTag} ... ${endTag}`);
    return null;
  }
  return content.slice(startIdx + beginTag.length, endIdx).trim();
}

function discoverSkillFiles() {
  const found = new Set(REQUIRED_SKILLS);
  const skillsDir = path.join(ROOT, "skills");
  if (existsSync(skillsDir) && statSync(skillsDir).isDirectory()) {
    for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        const relPath = path.posix.join("skills", entry.name, "SKILL.md");
        if (existsSync(path.join(ROOT, relPath))) {
          found.add(relPath);
        }
      }
    }
  }
  return [...found].sort();
}

function validateContractMetadata(contract, source) {
  if (!contract || typeof contract !== "object" || Array.isArray(contract)) {
    errors.push(`${source}: contract must be a JSON object`);
    return null;
  }

  const schemaVersion = contract.schema_version;
  assert(
    typeof schemaVersion === "string" && /^\d+\.\d+\.\d+$/.test(schemaVersion),
    `${source}: invalid schema_version "${String(schemaVersion)}"`,
  );
  if (typeof schemaVersion === "string" && /^\d+\.\d+\.\d+$/.test(schemaVersion)) {
    const major = Number(schemaVersion.split(".")[0]);
    assert(
      major === SUPPORTED_SCHEMA_MAJOR,
      `${source}: unsupported schema_version "${schemaVersion}" (expected ${SUPPORTED_SCHEMA_MAJOR}.x)`,
    );
  }

  assert(
    contract.server?.version === EXPECTED_VERSION,
    `${source}: expected server.version ${EXPECTED_VERSION}, got ${String(contract.server?.version)}`,
  );
  assert(
    typeof contract.server?.endpoint === "string" && /^https?:\/\//.test(contract.server.endpoint),
    `${source}: invalid server.endpoint "${String(contract.server?.endpoint)}"`,
  );

  const scopes = Array.isArray(contract.scopes) ? contract.scopes : [];
  assert(scopes.length > 0, `${source}: scopes array is missing or empty`);
  const scopeIds = [];
  const scopeSet = new Set();
  for (const s of scopes) {
    const id = typeof s === "string" ? s : s?.id;
    if (typeof id !== "string" || id.trim().length === 0) {
      errors.push(`${source}: invalid scope entry "${String(id)}"`);
      continue;
    }
    if (scopeSet.has(id)) {
      errors.push(`${source}: duplicate scope "${id}"`);
      continue;
    }
    scopeSet.add(id);
    scopeIds.push(id);
  }

  const tools = Array.isArray(contract.tools) ? contract.tools : [];
  assert(tools.length > 0, `${source}: tools array is missing or empty`);
  assert(
    contract.tool_count === tools.length,
    `${source}: tool_count (${String(contract.tool_count)}) does not match tools.length (${tools.length})`,
  );

  const publicToolNames = new Set();
  for (const tool of tools) {
    const name = typeof tool === "string" ? tool : tool?.name;
    if (typeof name !== "string" || !/^gather_[a-z0-9_]+$/.test(name)) {
      errors.push(`${source}: invalid tool entry "${String(name)}"`);
      continue;
    }
    if (publicToolNames.has(name)) {
      errors.push(`${source}: duplicate tool "${name}"`);
    }
    publicToolNames.add(name);

    if (tool && typeof tool === "object" && Array.isArray(tool.required_scopes)) {
      for (const reqScope of tool.required_scopes) {
        assert(
          scopeSet.has(reqScope),
          `${source}: tool "${name}" requires undeclared scope "${String(reqScope)}"`,
        );
      }
    }
  }

  const toolGroups = Array.isArray(contract.tool_groups) ? contract.tool_groups : [];
  assert(toolGroups.length > 0, `${source}: tool_groups array is missing or empty`);
  for (const group of toolGroups) {
    if (
      !group ||
      typeof group.id !== "string" ||
      group.id.trim().length === 0 ||
      typeof group.title !== "string" ||
      group.title.trim().length === 0 ||
      !Array.isArray(group.tools) ||
      group.tools.length === 0
    ) {
      errors.push(`${source}: invalid tool_group entry: ${JSON.stringify(group)}`);
      continue;
    }
    for (const toolName of group.tools) {
      assert(
        publicToolNames.has(toolName),
        `${source}: tool_group "${group.id}" references unknown tool "${String(toolName)}"`,
      );
    }
  }

  const prompts = Array.isArray(contract.prompts) ? contract.prompts : [];
  assert(prompts.length > 0, `${source}: prompts array is missing or empty`);
  for (const prompt of prompts) {
    assert(
      typeof prompt === "string" && prompt.trim().length > 0,
      `${source}: invalid prompt entry "${String(prompt)}"`,
    );
  }

  return {
    version: contract.server?.version ?? EXPECTED_VERSION,
    endpoint: contract.server?.endpoint ?? "https://gatherplan.app/api/mcp",
    toolCount: contract.tool_count ?? tools.length,
    publicToolNames,
    scopeIds,
    prompts,
    toolGroups,
  };
}

function validateReadme(meta) {
  const readmePath = path.join(ROOT, "README.md");
  if (!existsSync(readmePath)) {
    errors.push("Missing README.md");
    return;
  }
  const readme = readFileSync(readmePath, "utf8");
  const expectedScopeSet = new Set(meta.scopeIds);
  const hasPublicPipelineGroup = meta.toolGroups.some((g) => g.id === "pipeline");

  const featuresBlock = extractManagedBlock(readme, "CONTRACT_FEATURES", "README.md");
  if (featuresBlock !== null) {
    const countMatch = featuresBlock.match(/\*\*(\d+)\s+Studio Planning Tools\s+\(`v([^`]+)`\)\*\*/);
    assert(
      Boolean(countMatch),
      "README.md (CONTRACT_FEATURES): missing tool count / version heading",
    );
    if (countMatch) {
      const readmeToolCount = Number(countMatch[1]);
      const readmeVersion = countMatch[2];
      assert(
        readmeToolCount === meta.toolCount,
        `README.md (CONTRACT_FEATURES): expected ${meta.toolCount} tools, found ${readmeToolCount}`,
      );
      assert(
        readmeVersion === meta.version,
        `README.md (CONTRACT_FEATURES): expected version v${meta.version}, found v${readmeVersion}`,
      );
    }

    for (const group of meta.toolGroups) {
      if (typeof group.title === "string" && group.title.trim().length > 0) {
        assert(
          featuresBlock.includes(group.title.trim()),
          `README.md (CONTRACT_FEATURES): missing tool group "${group.title.trim()}"`,
        );
      }
    }
  }

  if (!hasPublicPipelineGroup) {
    assert(
      !/\bpipeline\b/i.test(readme),
      "README.md: must not advertise internal Pipeline tools as public",
    );
  }
  if (!expectedScopeSet.has("leads:write")) {
    assert(
      !/\bleads:write\b/.test(readme),
      "README.md: must not advertise internal `leads:write` scope as public",
    );
  }

  const authBlock = extractManagedBlock(readme, "CONTRACT_AUTH", "README.md");
  if (authBlock !== null) {
    assert(
      authBlock.includes(`\`${meta.endpoint}\``),
      `README.md (CONTRACT_AUTH): missing endpoint \`${meta.endpoint}\``,
    );

    for (const scopeId of meta.scopeIds) {
      assert(
        authBlock.includes(`\`${scopeId}\``),
        `README.md (CONTRACT_AUTH): missing public scope \`${scopeId}\``,
      );
    }

    // Extract the parenthesized backtick scope list on the API keys bullet to catch stale or duplicate scopes
    const apiKeysLine = authBlock
      .split("\n")
      .find((line) => /API keys/i.test(line));
    assert(Boolean(apiKeysLine), "README.md (CONTRACT_AUTH): missing API keys line");
    if (apiKeysLine) {
      const scopeParens = apiKeysLine.match(/\((`[^)]+`)\)\s*\.?\s*$/);
      assert(
        Boolean(scopeParens),
        "README.md (CONTRACT_AUTH): API keys line missing parenthesized scope list",
      );
      if (scopeParens) {
        const listedScopes = [...scopeParens[1].matchAll(/`([^`]+)`/g)].map((m) => m[1]);
        const uniqueListedScopes = new Set(listedScopes);
        assert(
          uniqueListedScopes.size === listedScopes.length,
          `README.md (CONTRACT_AUTH): duplicate scope listed (${listedScopes.join(", ")})`,
        );
        for (const listed of uniqueListedScopes) {
          assert(
            expectedScopeSet.has(listed),
            `README.md (CONTRACT_AUTH): unexpected scope \`${listed}\` (allowed: ${meta.scopeIds.join(", ")})`,
          );
        }
        assert(
          uniqueListedScopes.size === expectedScopeSet.size,
          `README.md (CONTRACT_AUTH): expected ${expectedScopeSet.size} public scopes (${meta.scopeIds.join(", ")}), found ${uniqueListedScopes.size} (${[...uniqueListedScopes].join(", ")})`,
        );
      }
    }
  }

  for (const prompt of meta.prompts) {
    assert(
      readme.includes(`\`${prompt}\``),
      `README.md: missing MCP prompt \`${prompt}\``,
    );
  }

  for (const match of readme.matchAll(/\bgather_[a-z0-9_]+\b/g)) {
    const toolName = match[0];
    assert(
      meta.publicToolNames.has(toolName),
      `README.md: unknown or non-public MCP tool "${toolName}"`,
    );
  }
}

function validateManifestDescriptions(meta, manifests) {
  const hasPublicPipelineGroup = meta.toolGroups.some((g) => g.id === "pipeline");
  if (hasPublicPipelineGroup) return;

  for (const [file, text] of manifests) {
    if (typeof text === "string") {
      assert(
        !/\bpipeline\b/i.test(text),
        `${file}: description must not advertise internal Pipeline tools as public`,
      );
    }
  }
}

function validateSkills(meta) {
  const skillFiles = discoverSkillFiles();
  for (const skillRel of skillFiles) {
    const skillPath = path.join(ROOT, skillRel);
    if (!existsSync(skillPath)) {
      errors.push(`Missing skill file: ${skillRel}`);
      continue;
    }
    const content = readFileSync(skillPath, "utf8");
    const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    assert(Boolean(match), `${skillRel}: missing YAML frontmatter`);
    if (match) {
      assert(/^name:\s*\S+/m.test(match[1]), `${skillRel}: frontmatter missing name`);
      assert(/^description:\s*\S+/m.test(match[1]), `${skillRel}: frontmatter missing description`);
    }

    if (!meta) continue;

    // Validate all gather_* tool identifiers against contract.tools + INTERNAL_GATED_TOOLS
    const referencedTools = new Set(
      [...content.matchAll(/\bgather_[a-z0-9_]+\b/g)].map((m) => m[0]),
    );
    let referencesInternalTool = false;
    for (const toolName of referencedTools) {
      if (meta.publicToolNames.has(toolName)) continue;
      if (INTERNAL_GATED_TOOLS.has(toolName)) {
        referencesInternalTool = true;
        continue;
      }
      errors.push(
        `${skillRel}: unknown MCP tool "${toolName}" (not in public contract or INTERNAL_GATED_TOOLS)`,
      );
    }

    if (referencesInternalTool) {
      assert(
        /internal\s+gated/i.test(content),
        `${skillRel}: references internal Pipeline tools without labeling them as "internal gated"`,
      );
    }

    // Reject banned stale response keys
    for (const { key, replacement } of BANNED_STALE_KEYS) {
      const pattern = new RegExp(`\\b${key}\\b`);
      if (pattern.test(content)) {
        errors.push(
          `${skillRel}: contains banned stale response key "${key}" (use "${replacement}")`,
        );
      }
    }
  }
  return skillFiles.length;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { loaded: contractLoaded, source: contractSource, data: contractData } =
    await loadContract(opts);
  const meta = contractLoaded ? validateContractMetadata(contractData, contractSource) : null;
  const expectedEndpoint = meta?.endpoint ?? "https://gatherplan.app/api/mcp";

  // 1. Validate all JSON manifests
  const agyManifest = readJson("plugin.json");
  const agyMcp = readJson("mcp_config.json");
  const rootMcp = readJson(".mcp.json");
  const claudeManifest = readJson(".claude-plugin/plugin.json");
  const claudeMarketplace = readJson(".claude-plugin/marketplace.json");
  const codexOfficial = readJson(".codex-plugin/plugin.json");
  const codexCompat = readJson("codex/plugin.json");

  // 2. Version parity across manifests
  for (const [file, obj] of [
    ["plugin.json", agyManifest],
    [".claude-plugin/plugin.json", claudeManifest],
    [".codex-plugin/plugin.json", codexOfficial],
    ["codex/plugin.json", codexCompat],
  ]) {
    if (obj) {
      assert(
        obj.version === EXPECTED_VERSION,
        `${file}: expected version ${EXPECTED_VERSION}, got ${obj.version}`,
      );
    }
  }
  if (claudeMarketplace?.plugins?.[0]) {
    assert(
      claudeMarketplace.plugins[0].version === EXPECTED_VERSION,
      `.claude-plugin/marketplace.json: expected plugin version ${EXPECTED_VERSION}, got ${claudeMarketplace.plugins[0].version}`,
    );
  }

  // 3. Relative path integrity
  if (agyManifest) {
    checkRelativeTarget("plugin.json", agyManifest.logo);
    checkRelativeTarget("plugin.json", agyManifest.mcpServers);
  }
  if (claudeManifest) {
    checkRelativeTarget(".claude-plugin/plugin.json", claudeManifest.icon);
    checkRelativeTarget(".claude-plugin/plugin.json", claudeManifest.mcpServers);
    checkRelativeTarget(".claude-plugin/plugin.json", claudeManifest.skills, true);
  }
  if (codexOfficial) {
    checkRelativeTarget(".codex-plugin/plugin.json", codexOfficial.skills, true);
    checkRelativeTarget(".codex-plugin/plugin.json", codexOfficial.mcpServers);
    checkRelativeTarget(".codex-plugin/plugin.json", codexOfficial.interface?.logo);
    checkRelativeTarget(".codex-plugin/plugin.json", codexOfficial.interface?.composerIcon);
  }
  if (codexCompat) {
    checkRelativeTarget("codex/plugin.json", codexCompat.logo);
    for (const s of codexCompat.skills ?? []) {
      checkRelativeTarget("codex/plugin.json", s);
    }
  }
  if (claudeMarketplace?.plugins?.[0]?.source) {
    checkRelativeTarget(".claude-plugin/marketplace.json", claudeMarketplace.plugins[0].source, true);
  }

  // 4. Endpoint consistency
  assert(
    agyMcp?.mcpServers?.gather?.serverUrl === expectedEndpoint,
    `mcp_config.json: expected serverUrl ${expectedEndpoint}, got ${String(agyMcp?.mcpServers?.gather?.serverUrl)}`,
  );
  assert(
    rootMcp?.mcpServers?.gather?.url === expectedEndpoint,
    `.mcp.json: expected url ${expectedEndpoint}, got ${String(rootMcp?.mcpServers?.gather?.url)}`,
  );
  assert(
    codexCompat?.mcpServers?.gather?.url === expectedEndpoint,
    `codex/plugin.json: expected url ${expectedEndpoint}, got ${String(codexCompat?.mcpServers?.gather?.url)}`,
  );

  // 5. Logo SVG check (128x128 viewBox)
  const logoPath = path.join(ROOT, "assets/logo.svg");
  if (!existsSync(logoPath)) {
    errors.push("Missing assets/logo.svg");
  } else {
    const svg = readFileSync(logoPath, "utf8");
    assert(svg.includes('viewBox="0 0 128 128"'), 'assets/logo.svg missing viewBox="0 0 128 128"');
  }

  // 6. README and manifest description contract parity
  if (meta) {
    validateReadme(meta);
    validateManifestDescriptions(meta, [
      ["plugin.json", agyManifest?.description],
      [".claude-plugin/plugin.json", claudeManifest?.description],
      [".claude-plugin/marketplace.json", claudeMarketplace?.description],
      [".claude-plugin/marketplace.json", claudeMarketplace?.plugins?.[0]?.description],
      [".codex-plugin/plugin.json", codexOfficial?.description],
      [".codex-plugin/plugin.json", codexOfficial?.interface?.shortDescription],
      [".codex-plugin/plugin.json", codexOfficial?.interface?.longDescription],
      ["codex/plugin.json", codexCompat?.description],
    ]);
  }

  // 7. SKILL.md frontmatter, tool allowlist, and stale key checks
  const skillCount = validateSkills(meta);

  assert(existsSync(path.join(ROOT, "SECURITY.md")), "Missing SECURITY.md");

  if (errors.length > 0 || !meta) {
    console.error("Plugin validation failed:");
    for (const err of errors) {
      console.error(" -", err);
    }
    process.exit(1);
  }

  console.log(
    `All 7 manifests, README contract blocks, ${skillCount} skills, contract (${contractSource}: ${meta.toolCount} public tools, ${meta.scopeIds.length} scopes), SVG dimensions, and SECURITY.md validated (v${EXPECTED_VERSION}).`,
  );
}

main().catch((err) => {
  console.error("Plugin validation error:", err instanceof Error ? err.message : err);
  process.exit(1);
});
