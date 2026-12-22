import type { DocIssue, SetupGuideData, SetupStep } from "../types";
import { isEnvTemplate, isSensitiveFile } from "../security";
import { safeJsonParse } from "../utils";

export interface SetupFileInput {
  path: string;
  name: string;
  language: string;
  content: string;
  envVars: string[];
  externalServices: string[];
}

export function buildSetupGuide(files: SetupFileInput[]): SetupGuideData {
  const runtimes: SetupGuideData["runtimes"] = [];
  const packageManagers: SetupGuideData["packageManagers"] = [];
  const scripts: SetupGuideData["scripts"] = [];
  const envVarMap = new Map<string, SetupGuideData["envVars"][number]>();
  const externalServiceMap = new Map<string, SetupGuideData["externalServices"][number]>();
  const missingOrWarnings: string[] = [];

  let hasDockerCompose = false;
  let hasDockerfile = false;
  let hasPrismaSchema = false;
  let hasRootPackageJson = false;
  let hasRequirementsTxt = false;
  let hasPyproject = false;
  let hasPomXml = false;
  let hasEnvExample = false;
  let envExamplePath: string | null = null;
  let detectedPkgManager = "npm";
  let devScript: string | null = null;
  let migrateScript: string | null = null;
  let testScript: string | null = null;

  for (const file of files) {
    const lowerName = file.name.toLowerCase();

    // Package.json inspection
    if (lowerName === "package.json") {
      const isRoot = !file.path.includes("/");
      if (isRoot) hasRootPackageJson = true;
      const pkg = safeJsonParse<Record<string, unknown>>(file.content, {});

      if (typeof pkg.packageManager === "string") {
        const [pmName, pmVer] = pkg.packageManager.split("@");
        packageManagers.push({ name: pmName, version: pmVer, sourceFile: file.path });
        if (isRoot) detectedPkgManager = pmName;
      } else if (isRoot) {
        packageManagers.push({ name: "npm", sourceFile: file.path });
      }

      const engines = pkg.engines as Record<string, string> | undefined;
      if (engines?.node) {
        runtimes.push({ name: "Node.js", version: engines.node, sourceFile: file.path });
      } else if (isRoot) {
        runtimes.push({ name: "Node.js", version: "See package.json (unspecified)", sourceFile: file.path });
      }

      const pkgScripts = pkg.scripts as Record<string, string> | undefined;
      if (pkgScripts && typeof pkgScripts === "object") {
        for (const [k, v] of Object.entries(pkgScripts)) {
          if (typeof v !== "string") continue;
          scripts.push({ name: k, command: v, sourceFile: file.path });
          if (isRoot && !devScript && (k === "dev" || k === "start")) devScript = k;
          if (isRoot && !migrateScript && /migrate|db:push/i.test(k)) migrateScript = k;
          if (isRoot && !testScript && k === "test") testScript = k;
        }
      }
    }

    // Python manifests
    if (lowerName === "requirements.txt") {
      hasRequirementsTxt = true;
      if (!runtimes.some((r) => r.name === "Python")) {
        runtimes.push({ name: "Python", version: "3.x (version not pinned)", sourceFile: file.path });
      }
      packageManagers.push({ name: "pip", sourceFile: file.path });
    }
    if (lowerName === "pyproject.toml") {
      hasPyproject = true;
      const pyMatch = file.content.match(/requires-python\s*=\s*"([^"]+)"/);
      runtimes.push({
        name: "Python",
        version: pyMatch?.[1] ?? "3.x",
        sourceFile: file.path,
      });
    }

    // Java manifests
    if (lowerName === "pom.xml") {
      hasPomXml = true;
      const jvMatch = file.content.match(/<java\.version>([^<]+)<\/java\.version>/);
      runtimes.push({ name: "Java JDK", version: jvMatch?.[1] ?? "17+ (verify pom.xml)", sourceFile: file.path });
      packageManagers.push({ name: "Maven", sourceFile: file.path });
    }

    // Docker files
    if (lowerName === "dockerfile") {
      hasDockerfile = true;
      const fromMatch = file.content.match(/^FROM\s+([^\s]+)/m);
      if (fromMatch) {
        externalServiceMap.set("Docker Base Image", {
          name: "Docker",
          evidence: `FROM ${fromMatch[1]}`,
          sourceFile: file.path,
        });
      }
    }
    if (lowerName.startsWith("docker-compose")) {
      hasDockerCompose = true;
    }

    // Prisma schema
    if (lowerName === "schema.prisma") {
      hasPrismaSchema = true;
    }

    // Env templates & real .env files (NEVER expose secret values!)
    if (isEnvTemplate(file.path)) {
      hasEnvExample = true;
      if (!envExamplePath || !file.path.includes("/")) envExamplePath = file.path;
      for (const line of file.content.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const eqIdx = trimmed.indexOf("=");
        if (eqIdx === -1) continue;
        const name = trimmed.slice(0, eqIdx).trim();
        const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, "");
        if (!/^[A-Z][A-Z0-9_]*$/.test(name)) continue;
        envVarMap.set(name, {
          name,
          sourceFile: file.path,
          requiredHint: !val || /replace|your|secret|key|url/i.test(val),
          hasPlaceholderValue: Boolean(val),
          isRedacted: false,
        });
      }
    } else if (isSensitiveFile(file.path) && /^\.env/i.test(file.name)) {
      missingOrWarnings.push(
        `A sensitive environment file (${file.path}) was found in the repository. RepoLens redacted all values and kept only variable names.`
      );
      for (const v of file.envVars) {
        if (!envVarMap.has(v)) {
          envVarMap.set(v, {
            name: v,
            sourceFile: file.path,
            requiredHint: true,
            hasPlaceholderValue: false,
            isRedacted: true,
          });
        }
      }
    }

    // Env vars referenced in source code
    for (const v of file.envVars) {
      if (!envVarMap.has(v)) {
        envVarMap.set(v, {
          name: v,
          sourceFile: file.path,
          requiredHint: true,
          hasPlaceholderValue: false,
          isRedacted: false,
        });
      }
    }

    // External services
    for (const svc of file.externalServices) {
      if (!externalServiceMap.has(svc)) {
        externalServiceMap.set(svc, {
          name: svc,
          evidence: `Detected in ${file.path}`,
          sourceFile: file.path,
        });
      }
    }
  }

  const envVars = Array.from(envVarMap.values()).sort((a, b) => a.name.localeCompare(b.name));
  if (envVars.length > 0 && !hasEnvExample) {
    missingOrWarnings.push(
      `Source code references ${envVars.length} environment variable(s), but no .env.example template was detected.`
    );
  }

  // Construct evidence-backed steps
  const steps: SetupStep[] = [];
  let order = 1;

  if (runtimes.length > 0) {
    const rtDesc = runtimes
      .map((r) => (r.version ? `${r.name} (${r.version})` : r.name))
      .join(", ");
    steps.push({
      order: order++,
      title: "Install required runtimes & prerequisites",
      description: `Detected runtime requirements: ${rtDesc}.`,
      commands: [],
      sourceFiles: Array.from(new Set(runtimes.map((r) => r.sourceFile))),
      confidence: "verified",
      needsManualVerification: runtimes.some((r) => r.version?.includes("unspecified")),
    });
  } else {
    steps.push({
      order: order++,
      title: "Verify runtime prerequisites",
      description:
        "No package.json, pyproject.toml, requirements.txt, or pom.xml was detected to confirm the required runtime version.",
      commands: [],
      sourceFiles: [],
      confidence: "inferred",
      needsManualVerification: true,
    });
  }

  // Install dependencies
  const installCommands: string[] = [];
  const installSources: string[] = [];
  if (hasRootPackageJson) {
    installCommands.push(
      detectedPkgManager === "pnpm"
        ? "pnpm install"
        : detectedPkgManager === "yarn"
          ? "yarn install"
          : "npm install"
    );
    installSources.push("package.json");
  }
  if (hasRequirementsTxt) {
    installCommands.push("python -m venv .venv && pip install -r requirements.txt");
    installSources.push("requirements.txt");
  } else if (hasPyproject) {
    installCommands.push("pip install -e .");
    installSources.push("pyproject.toml");
  }
  if (hasPomXml) {
    installCommands.push("mvn dependency:resolve");
    installSources.push("pom.xml");
  }
  if (installCommands.length > 0) {
    steps.push({
      order: order++,
      title: "Install project dependencies",
      description:
        "Install packages declared in the repository manifests. RepoLens never executes these scripts automatically.",
      commands: installCommands,
      sourceFiles: installSources,
      confidence: "verified",
    });
  }

  // Configure env vars
  if (envVars.length > 0 || hasEnvExample) {
    steps.push({
      order: order++,
      title: "Configure environment variables",
      description: hasEnvExample
        ? `Copy ${envExamplePath} to .env and fill in real values locally. Never commit real secrets.`
        : `Create a local .env file defining the ${envVars.length} environment variable(s) referenced in code.`,
      commands: hasEnvExample ? [`cp ${envExamplePath} .env`] : [],
      sourceFiles: hasEnvExample ? [envExamplePath!] : Array.from(new Set(envVars.map((e) => e.sourceFile))).slice(0, 5),
      confidence: hasEnvExample ? "verified" : "inferred",
      needsManualVerification: true,
      notes: "RepoLens never invents or prints secret environment variable values.",
    });
  }

  // External services via Docker Compose
  if (hasDockerCompose) {
    const composeFile = files.find((f) => f.name.toLowerCase().startsWith("docker-compose"))!.path;
    steps.push({
      order: order++,
      title: "Start required infrastructure services",
      description: `Start backing services defined in ${composeFile}.`,
      commands: ["docker compose up -d"],
      sourceFiles: [composeFile],
      confidence: "verified",
    });
  }

  // Database migrations
  if (migrateScript || hasPrismaSchema) {
    const dbSources: string[] = [];
    if (migrateScript) dbSources.push("package.json");
    const prismaFile = files.find((f) => f.name.toLowerCase() === "schema.prisma");
    if (prismaFile) dbSources.push(prismaFile.path);
    steps.push({
      order: order++,
      title: "Run database migrations",
      description: "Apply the database schema before starting the application server.",
      commands: migrateScript
        ? [`${detectedPkgManager} run ${migrateScript}`]
        : [`npx prisma migrate dev --schema=${prismaFile!.path}`],
      sourceFiles: dbSources,
      confidence: migrateScript ? "verified" : "inferred",
      needsManualVerification: !migrateScript,
    });
  }

  // Start server
  if (devScript) {
    steps.push({
      order: order++,
      title: "Start the development server",
      description: `Runs the "${devScript}" script defined in package.json.`,
      commands: [`${detectedPkgManager} run ${devScript}`],
      sourceFiles: ["package.json"],
      confidence: "verified",
    });
  } else if (hasDockerfile) {
    steps.push({
      order: order++,
      title: "Build and run via Docker",
      description: "No root dev script was found; inspect the Dockerfile for startup commands.",
      commands: ["docker build -t app ."],
      sourceFiles: ["Dockerfile"],
      confidence: "inferred",
      needsManualVerification: true,
    });
  } else {
    steps.push({
      order: order++,
      title: "Start the application",
      description: "Could not automatically confirm the startup command. Inspect the README and entry-point files.",
      commands: [],
      sourceFiles: [],
      confidence: "inferred",
      needsManualVerification: true,
    });
  }

  // Tests
  if (testScript) {
    steps.push({
      order: order++,
      title: "Verify setup with automated tests",
      description: `Runs the "${testScript}" script from package.json.`,
      commands: [`${detectedPkgManager} run ${testScript}`],
      sourceFiles: ["package.json"],
      confidence: "verified",
    });
  }

  return {
    runtimes,
    packageManagers,
    scripts,
    envVars,
    externalServices: Array.from(externalServiceMap.values()),
    missingOrWarnings,
    steps,
  };
}

/**
 * Compares explicit file paths and npm script commands mentioned in Markdown documentation
 * against the actual repository index to flag potentially outdated documentation.
 */
export function detectOutdatedDocReferences(
  docFiles: Array<{ path: string; content: string }>,
  allFilePaths: Set<string>,
  knownScripts: Set<string>
): DocIssue[] {
  const issues: DocIssue[] = [];
  const seen = new Set<string>();
  const allFolders = new Set<string>();
  for (const p of allFilePaths) {
    const parts = p.split("/");
    for (let i = 1; i < parts.length; i++) {
      allFolders.add(parts.slice(0, i).join("/"));
    }
  }

  const CODE_EXTENSIONS = /\.(ts|tsx|js|jsx|mjs|cjs|py|java|go|rs|prisma|sql|json|yml|yaml|toml)$/i;

  for (const doc of docFiles) {
    const lines = doc.content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const lineNum = i + 1;

      // 1. Check inline backtick file paths like `backend/src/legacy/sessionStore.ts`
      const pathMatches = line.matchAll(/`([A-Za-z0-9_.\-]+\/[A-Za-z0-9_.\-/]+)`/g);
      for (const m of pathMatches) {
        const ref = m[1].replace(/^\.\//, "").replace(/\/+$/, "");
        if (
          ref.startsWith("api/") ||
          ref.startsWith("http") ||
          ref.includes("*") ||
          ref.includes(":") ||
          ref.startsWith("usr/") ||
          ref.startsWith("etc/") ||
          ref.startsWith("var/") ||
          ref.startsWith("app/")
        ) {
          continue;
        }
        // Only check references that look like real repo paths with a known extension
        if (!CODE_EXTENSIONS.test(ref)) continue;
        // Skip env files that are intentionally untracked examples like .env
        if (ref.endsWith(".env")) continue;

        const existsExact = allFilePaths.has(ref) || allFolders.has(ref);
        const existsSuffix = Array.from(allFilePaths).some((p) => p.endsWith(`/${ref}`));
        if (!existsExact && !existsSuffix) {
          const key = `${doc.path}:path:${ref}`;
          if (seen.has(key)) continue;
          seen.add(key);
          issues.push({
            id: `doc-issue-${issues.length + 1}`,
            docPath: doc.path,
            line: lineNum,
            severity: "warning",
            kind: "missing_path",
            referencedValue: ref,
            message: `Referenced path "${ref}" was not found in the indexed repository.`,
            excerpt: line.trim().slice(0, 140),
          });
        }
      }

      // 2. Check `npm run <script>` commands against detected package.json scripts
      if (knownScripts.size > 0) {
        const scriptMatches = line.matchAll(/\bnpm\s+run\s+([A-Za-z0-9_:\-]+)/g);
        for (const m of scriptMatches) {
          const scriptName = m[1];
          if (!knownScripts.has(scriptName)) {
            const key = `${doc.path}:script:${scriptName}`;
            if (seen.has(key)) continue;
            seen.add(key);
            issues.push({
              id: `doc-issue-${issues.length + 1}`,
              docPath: doc.path,
              line: lineNum,
              severity: "warning",
              kind: "missing_script",
              referencedValue: `npm run ${scriptName}`,
              message: `Documented script "${scriptName}" was not found in any indexed package.json.`,
              excerpt: line.trim().slice(0, 140),
            });
          }
        }
      }
    }
  }

  return issues;
}

export function generateMarkdownDocumentation(input: {
  projectName: string;
  revision?: string | null;
  primaryLanguage?: string | null;
  frameworks: string[];
  summary: string;
  architectureSummary: string;
  files: Array<{ path: string; category: string; lineCount: number; language: string }>;
  serverRoutes: Array<{ method: string; fullPath: string; filePath: string; handler?: string }>;
  setupGuide: SetupGuideData;
}): string {
  const revLabel = input.revision ?? "unversioned snapshot";
  const now = new Date().toISOString();

  const folders = new Map<string, number>();
  for (const f of input.files) {
    const top = f.path.includes("/") ? f.path.split("/")[0] : "(root)";
    folders.set(top, (folders.get(top) ?? 0) + 1);
  }

  const lines: string[] = [
    `# ${input.projectName} — Generated Technical Overview`,
    "",
    `> **Generated Content Notice:** This documentation was automatically generated by RepoLens from static analysis of revision \`${revLabel}\` on ${now}. Always verify dynamic runtime behavior against the source code.`,
    "",
    "## Project Summary",
    "",
    input.summary,
    "",
    `- **Primary Language:** ${input.primaryLanguage ?? "Unknown"}`,
    `- **Detected Frameworks / Stack:** ${input.frameworks.length ? input.frameworks.join(", ") : "None confirmed"}`,
    `- **Indexed Files:** ${input.files.length}`,
    "",
    "## Architecture Overview",
    "",
    input.architectureSummary,
    "",
    "## Folder Structure",
    "",
    ...Array.from(folders.entries()).map(([folder, count]) => `- \`${folder}\` — ${count} indexed file(s)`),
    "",
  ];

  if (input.serverRoutes.length > 0) {
    lines.push("## API Inventory", "", "| Method | Path | Source File | Handler |", "| --- | --- | --- | --- |");
    for (const r of input.serverRoutes) {
      lines.push(`| \`${r.method}\` | \`${r.fullPath}\` | \`${r.filePath}\` | \`${r.handler ?? "—"}\` |`);
    }
    lines.push("");
  }

  lines.push("## Setup Instructions", "");
  for (const step of input.setupGuide.steps) {
    lines.push(`### ${step.order}. ${step.title}`, "", step.description);
    if (step.commands.length > 0) {
      lines.push("", "```bash", ...step.commands, "```");
    }
    if (step.needsManualVerification) {
      lines.push("", "_Requires manual verification against your local environment._");
    }
    lines.push("");
  }

  return lines.join("\n");
}
