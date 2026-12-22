import { prisma } from "../db";
import { isSensitiveFile, LIMITS, redactSecretsInContent } from "../security";
import {
  RepoLensError,
  type AnalysisProgressEvent,
  type ExcludedFileEntry,
  type LanguageStat,
  type ParsedSymbol,
  type RawRepoFile,
} from "../types";
import { normalizePosixPath } from "../utils";
import {
  classifyFileCategory,
  detectLanguage,
  getExtension,
  getLanguageColor,
  isBinaryBuffer,
  isImportantFile,
  parseGitignore,
  shouldExcludePath,
} from "./exclusions";
import { parseTypeScriptFile, type ParseResult } from "./parsers/tsParser";
import { parsePythonFile } from "./parsers/pythonParser";
import { parseJavaFile } from "./parsers/javaParser";
import { parseGenericFile } from "./parsers/genericParser";
import { detectFrameworksAndMetadata } from "./frameworkDetector";
import { resolveAllDependencies, type ResolvableFile } from "./dependencyResolver";
import { detectCodeFlows } from "./flowTracer";
import { buildProjectSummary } from "./architectureBuilder";
import { buildSetupGuide, detectOutdatedDocReferences } from "./setupAndDocs";

export interface RunPipelineInput {
  projectId: string;
  projectName: string;
  runId: string;
  revision?: string | null;
  repoDescription?: string | null;
  rawFiles: RawRepoFile[];
  preExcluded?: ExcludedFileEntry[];
  onProgress?: (event: AnalysisProgressEvent) => Promise<void> | void;
}

const TOTAL_STAGES = 8;

async function updateStage(
  runId: string,
  stage: string,
  stageIndex: number,
  message: string,
  onProgress?: RunPipelineInput["onProgress"]
) {
  await prisma.analysisRun.update({
    where: { id: runId },
    data: {
      status: "running",
      stage,
      stageIndex,
      totalStages: TOTAL_STAGES,
      progressMessage: message,
    },
  });
  await onProgress?.({ stage, stageIndex, totalStages: TOTAL_STAGES, message });
}

function buildKeywords(text: string): string {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9_./:-]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && w.length <= 40);
  return Array.from(new Set(words)).slice(0, 120).join(" ");
}

/**
 * Core deterministic repository analysis pipeline.
 * Never executes repository code. Always records exclusions, parse limitations, and evidence.
 */
export async function runAnalysisPipeline(input: RunPipelineInput): Promise<void> {
  const { projectId, projectName, runId, rawFiles, preExcluded = [], onProgress } = input;

  try {
    await prisma.project.update({
      where: { id: projectId },
      data: { analysisStatus: "running", errorMessage: null, errorCode: null },
    });

    // Stage 1: Received
    await updateStage(runId, "received", 1, "Repository received and validated.", onProgress);

    // Stage 2: Apply exclusions & redact secrets
    await updateStage(
      runId,
      "fetching",
      2,
      `Scanning ${rawFiles.length} file(s) and applying exclusion & safety rules…`,
      onProgress
    );

    const excluded: ExcludedFileEntry[] = [...preExcluded];
    const gitignoreFile = rawFiles.find(
      (f) => normalizePosixPath(f.path).toLowerCase() === ".gitignore"
    );
    const gitignorePatterns = gitignoreFile
      ? parseGitignore(gitignoreFile.content.toString("utf8"))
      : [];

    interface IndexedPrep {
      path: string;
      name: string;
      folder: string;
      extension: string;
      language: string;
      size: number;
      lineCount: number;
      content: string;
      isSensitive: boolean;
      wasRedacted: boolean;
      category: ReturnType<typeof classifyFileCategory>;
      isImportant: boolean;
    }

    const accepted: IndexedPrep[] = [];
    for (const raw of rawFiles) {
      const cleanPath = normalizePosixPath(raw.path);
      if (!cleanPath) continue;

      const reason = shouldExcludePath(cleanPath, raw.size, LIMITS.maxFileBytes, gitignorePatterns);
      if (reason) {
        excluded.push({ path: cleanPath, reason, size: raw.size });
        continue;
      }

      if (accepted.length >= LIMITS.maxFiles) {
        excluded.push({
          path: cleanPath,
          reason: `Reached max indexed file limit (${LIMITS.maxFiles})`,
          size: raw.size,
        });
        continue;
      }

      if (isBinaryBuffer(raw.content)) {
        excluded.push({ path: cleanPath, reason: "Binary content detected", size: raw.size });
        continue;
      }

      const rawText = raw.content.toString("utf8");
      const sensitive = isSensitiveFile(cleanPath);
      const { content: safeText, wasRedacted } = redactSecretsInContent(cleanPath, rawText);
      const name = cleanPath.split("/").pop() ?? cleanPath;
      const folder = cleanPath.includes("/")
        ? cleanPath.slice(0, cleanPath.lastIndexOf("/"))
        : "/";
      const language = detectLanguage(cleanPath);
      const category = classifyFileCategory(cleanPath, language);
      const important = isImportantFile(cleanPath, category);
      const lineCount = safeText.length === 0 ? 0 : safeText.split(/\r?\n/).length;

      accepted.push({
        path: cleanPath,
        name,
        folder,
        extension: getExtension(name),
        language,
        size: raw.size,
        lineCount,
        content: safeText,
        isSensitive: sensitive,
        wasRedacted,
        category,
        isImportant: important,
      });
    }

    if (accepted.length === 0) {
      throw new RepoLensError({
        code: "NO_ANALYSABLE_FILES",
        message: "No analysable source or documentation files remained after exclusions.",
        reason: `Excluded ${excluded.length} file(s) (binary, oversized, lockfiles, or ignored paths).`,
        recoveryAction:
          "Ensure the repository contains source files outside node_modules/dist/build.",
        retryable: false,
      });
    }

    // Stage 3: Languages & folder inventory
    await updateStage(
      runId,
      "languages",
      3,
      `Identifying programming languages across ${accepted.length} indexed file(s)…`,
      onProgress
    );

    const langBuckets = new Map<string, { files: number; lines: number }>();
    const folders = new Set<string>();
    const testDirs = new Set<string>();
    const configFiles: string[] = [];
    const docFilesList: string[] = [];
    let totalLines = 0;

    for (const f of accepted) {
      totalLines += f.lineCount;
      if (f.folder !== "/") {
        const parts = f.folder.split("/");
        for (let i = 1; i <= parts.length; i++) {
          folders.add(parts.slice(0, i).join("/"));
        }
      }
      if (f.category === "test") testDirs.add(f.folder);
      if (f.category === "config") configFiles.push(f.path);
      if (f.category === "docs") docFilesList.push(f.path);

      if (!["Text", "Config", "Environment"].includes(f.language)) {
        const b = langBuckets.get(f.language) ?? { files: 0, lines: 0 };
        b.files += 1;
        b.lines += f.lineCount;
        langBuckets.set(f.language, b);
      }
    }

    const totalCodeLines = Array.from(langBuckets.values()).reduce((sum, b) => sum + Math.max(b.lines, 1), 0) || 1;
    const languages: LanguageStat[] = Array.from(langBuckets.entries())
      .map(([language, stats]) => ({
        language,
        files: stats.files,
        lines: stats.lines,
        percentage: Math.round((Math.max(stats.lines, 1) / totalCodeLines) * 1000) / 10,
        color: getLanguageColor(language),
      }))
      .sort((a, b) => b.lines - a.lines);

    const primaryLanguage =
      languages.find((l) => !["JSON", "YAML", "Markdown", "TOML", "Dockerfile"].includes(l.language))
        ?.language ??
      languages[0]?.language ??
      "Unknown";

    // Stage 4: Parse files & extract symbols
    await updateStage(
      runId,
      "indexing",
      4,
      `Parsing source files and indexing symbols, imports, and API endpoints…`,
      onProgress
    );

    const parsedMap = new Map<string, ParseResult>();
    const allExternalServices = new Set<string>();
    let totalDbModels = 0;

    for (const f of accepted) {
      let result: ParseResult;
      if (f.isSensitive) {
        const envVars =
          f.language === "Environment"
            ? f.content
                .split(/\r?\n/)
                .map((l) => l.match(/^\s*([A-Z][A-Z0-9_]*)\s*=/)?.[1])
                .filter((x): x is string => !!x)
            : [];
        result = {
          imports: [],
          exports: [],
          symbols: [],
          apiEndpoints: [],
          envVars,
          dbModels: [],
          externalServices: [],
          analysisStatus: "basic",
          parseNotes: "Sensitive file values were redacted by RepoLens security controls.",
        };
      } else if (f.language === "TypeScript" || f.language === "JavaScript") {
        result = parseTypeScriptFile(f.path, f.content);
      } else if (f.language === "Python") {
        result = parsePythonFile(f.path, f.content);
      } else if (f.language === "Java") {
        result = parseJavaFile(f.path, f.content);
      } else {
        result = parseGenericFile(f.path, f.language, f.content);
      }

      parsedMap.set(f.path, result);
      result.externalServices.forEach((s) => allExternalServices.add(s));
      if (f.language === "Prisma" || f.language === "SQL") {
        totalDbModels += result.dbModels.length;
      }
    }

    // Stage 5: Detect frameworks & resolve dependency graph
    await updateStage(
      runId,
      "dependencies",
      5,
      "Detecting frameworks and resolving imports, API connections, and dependencies…",
      onProgress
    );

    const frameworkInfo = detectFrameworksAndMetadata(
      accepted.map((f) => ({
        path: f.path,
        name: f.name,
        language: f.language,
        category: f.category,
        content: f.content,
        apiEndpointsCount: parsedMap.get(f.path)?.apiEndpoints.length ?? 0,
      }))
    );

    const resolvables: ResolvableFile[] = accepted.map((f) => {
      const parsed = parsedMap.get(f.path)!;
      return {
        path: f.path,
        language: f.language,
        category: f.category,
        imports: parsed.imports,
        exports: parsed.exports,
        apiEndpoints: parsed.apiEndpoints,
        dbModels: parsed.dbModels,
        externalServices: parsed.externalServices,
      };
    });

    const tsconfigs = accepted
      .filter((f) => f.name.toLowerCase() === "tsconfig.json")
      .map((f) => ({ path: f.path, content: f.content }));

    const { dependencies, resolvedServerRoutes } = resolveAllDependencies(resolvables, tsconfigs);

    // Stage 6: Trace code flows & build architecture summary
    await updateStage(
      runId,
      "architecture",
      6,
      "Tracing verified code flows and building architecture metadata…",
      onProgress
    );

    const flows = detectCodeFlows(
      accepted.map((f) => {
        const parsed = parsedMap.get(f.path)!;
        return {
          path: f.path,
          name: f.name,
          category: f.category,
          language: f.language,
          content: f.content,
          imports: parsed.imports,
          symbols: parsed.symbols,
          apiEndpoints: parsed.apiEndpoints,
        };
      }),
      dependencies,
      resolvedServerRoutes
    );

    const summaries = buildProjectSummary({
      name: projectName,
      description: input.repoDescription ?? frameworkInfo.description,
      languages,
      frameworks: frameworkInfo.frameworks,
      totalFiles: accepted.length,
      totalFolders: folders.size,
      entryPoints: frameworkInfo.entryPoints,
      serverRoutesCount: resolvedServerRoutes.length,
      dbModelsCount: totalDbModels,
      testFilesCount: accepted.filter((f) => f.category === "test").length,
      externalServices: Array.from(allExternalServices),
    });

    // Stage 7: Setup guide, docs checks & search chunks
    await updateStage(
      runId,
      "documentation",
      7,
      "Generating setup guide, checking documentation consistency, and persisting search index…",
      onProgress
    );

    const setupGuide = buildSetupGuide(
      accepted.map((f) => ({
        path: f.path,
        name: f.name,
        language: f.language,
        content: f.content,
        envVars: parsedMap.get(f.path)?.envVars ?? [],
        externalServices: parsedMap.get(f.path)?.externalServices ?? [],
      }))
    );

    const allPathSet = new Set(accepted.map((f) => f.path));
    const knownScripts = new Set(setupGuide.scripts.map((s) => s.name));
    const docIssues = detectOutdatedDocReferences(
      accepted
        .filter((f) => f.language === "Markdown")
        .map((f) => ({ path: f.path, content: f.content })),
      allPathSet,
      knownScripts
    );

    // Replace the entire persisted analysis snapshot atomically. If any insert
    // fails, SQLite rolls back the deletes and the previous successful snapshot remains.
    await prisma.$transaction(
      async (tx) => {
        // Clear previous analysis artifacts for idempotent reanalysis
        await tx.codeChunk.deleteMany({ where: { projectId } });
        await tx.dependency.deleteMany({ where: { projectId } });
        await tx.symbol.deleteMany({ where: { projectId } });
        await tx.codeFlow.deleteMany({ where: { projectId } });
        await tx.repositoryFile.deleteMany({ where: { projectId } });
    
        // Persist RepositoryFiles and map path -> fileId
        const pathToFileId = new Map<string, string>();
        for (const f of accepted) {
          const parsed = parsedMap.get(f.path)!;
          const created = await tx.repositoryFile.create({
            data: {
              projectId,
              path: f.path,
              name: f.name,
              folder: f.folder,
              extension: f.extension,
              language: f.language,
              size: f.size,
              lineCount: f.lineCount,
              content: f.content,
              isBinary: false,
              isSensitive: f.isSensitive || f.wasRedacted,
              isImportant: f.isImportant,
              category: f.category,
              analysisStatus: f.wasRedacted ? "redacted" : parsed.analysisStatus,
              parseNotes: parsed.parseNotes ?? null,
              importsJson: JSON.stringify(parsed.imports),
              exportsJson: JSON.stringify(parsed.exports),
              apiEndpointsJson: JSON.stringify(parsed.apiEndpoints),
              envVarsJson: JSON.stringify(parsed.envVars),
            },
          });
          pathToFileId.set(f.path, created.id);
        }
    
        // Batch insert Symbols
        const symbolRows: Array<{
          projectId: string;
          fileId: string;
          name: string;
          kind: string;
          signature: string | null;
          startLine: number;
          endLine: number;
          exported: boolean;
          parentName: string | null;
          docComment: string | null;
        }> = [];
    
        for (const f of accepted) {
          const fileId = pathToFileId.get(f.path)!;
          const parsed = parsedMap.get(f.path)!;
          for (const s of parsed.symbols) {
            symbolRows.push({
              projectId,
              fileId,
              name: s.name,
              kind: s.kind,
              signature: s.signature ?? null,
              startLine: s.startLine,
              endLine: Math.max(s.startLine, s.endLine),
              exported: s.exported,
              parentName: s.parentName ?? null,
              docComment: s.docComment ?? null,
            });
          }
        }
        if (symbolRows.length > 0) {
          await tx.symbol.createMany({ data: symbolRows });
        }
    
        // Batch insert Dependencies
        const depRows = dependencies
          .filter((d) => pathToFileId.has(d.sourcePath))
          .map((d) => ({
            projectId,
            sourceFileId: pathToFileId.get(d.sourcePath)!,
            sourcePath: d.sourcePath,
            targetFileId: d.targetPath ? pathToFileId.get(d.targetPath) ?? null : null,
            targetPath: d.targetPath,
            targetExternal: d.targetExternal,
            kind: d.kind,
            evidence: d.evidence,
            line: d.line ?? null,
            confidence: d.confidence,
            symbolNamesJson: JSON.stringify(d.symbolNames),
          }));
        if (depRows.length > 0) {
          await tx.dependency.createMany({ data: depRows });
        }
    
        // Build CodeChunks for project-isolated retrieval (symbol-scoped + header/doc chunks)
        const chunkRows: Array<{
          projectId: string;
          fileId: string;
          path: string;
          startLine: number;
          endLine: number;
          symbolName: string | null;
          chunkType: string;
          content: string;
          keywords: string;
        }> = [];
    
        for (const f of accepted) {
          const fileId = pathToFileId.get(f.path)!;
          const parsed = parsedMap.get(f.path)!;
          const lines = f.content.split(/\r?\n/);
    
          // File header / config / docs chunk
          const headerEnd = Math.min(lines.length, f.category === "docs" ? 120 : 60);
          const headerText = lines.slice(0, headerEnd).join("\n").slice(0, 2600);
          chunkRows.push({
            projectId,
            fileId,
            path: f.path,
            startLine: 1,
            endLine: Math.max(1, headerEnd),
            symbolName: null,
            chunkType: f.category === "docs" ? "doc" : f.category === "config" ? "config" : "file_header",
            content: headerText,
            keywords: buildKeywords(
              `${f.path} ${f.category} ${parsed.exports.join(" ")} ${parsed.apiEndpoints.map((e) => e.path).join(" ")} ${headerText.slice(0, 800)}`
            ),
          });
    
          // Symbol-scoped chunks (skip tiny symbols or huge files exceeding budget)
          const topSymbols: ParsedSymbol[] = parsed.symbols
            .filter((s) => ["function", "class", "component", "hook", "model", "endpoint"].includes(s.kind))
            .slice(0, 20);
          for (const s of topSymbols) {
            const sLine = Math.max(1, s.startLine);
            const eLine = Math.min(lines.length, Math.max(sLine, Math.min(s.endLine, sLine + 80)));
            const snippet = lines.slice(sLine - 1, eLine).join("\n").slice(0, 2400);
            if (!snippet.trim()) continue;
            chunkRows.push({
              projectId,
              fileId,
              path: f.path,
              startLine: sLine,
              endLine: eLine,
              symbolName: s.name,
              chunkType: "symbol",
              content: snippet,
              keywords: buildKeywords(`${f.path} ${s.name} ${s.kind} ${s.docComment ?? ""} ${snippet.slice(0, 600)}`),
            });
          }
        }
    
        // Chunk insert in batches to stay under SQLite parameter limits
        for (let i = 0; i < chunkRows.length; i += 100) {
          await tx.codeChunk.createMany({ data: chunkRows.slice(i, i + 100) });
        }
    
        // Persist CodeFlows
        for (const flow of flows) {
          await tx.codeFlow.create({
            data: {
              projectId,
              slug: flow.slug,
              category: flow.category,
              title: flow.title,
              description: flow.description,
              entryFile: flow.entryFile,
              confidence: flow.confidence,
              stepsJson: JSON.stringify(flow.steps),
              mermaidDiagram: flow.mermaidDiagram,
            },
          });
        }
    
        // Update Project metadata
        const now = new Date();
        await tx.project.update({
          where: { id: projectId },
          data: {
            commitHash: input.revision ?? undefined,
            primaryLanguage,
            description: input.repoDescription ?? frameworkInfo.description ?? null,
            summary: summaries.summary,
            architectureSummary: summaries.architectureSummary,
            totalFiles: accepted.length,
            totalFolders: folders.size,
            totalLines,
            excludedCount: excluded.length,
            analysisStatus: "completed",
            errorMessage: null,
            errorCode: null,
            frameworksJson: JSON.stringify(frameworkInfo.frameworks),
            languagesJson: JSON.stringify(languages),
            entryPointsJson: JSON.stringify(frameworkInfo.entryPoints),
            dependenciesJson: JSON.stringify(frameworkInfo.dependencies),
            configFilesJson: JSON.stringify(configFiles),
            testDirsJson: JSON.stringify(Array.from(testDirs)),
            docFilesJson: JSON.stringify(docFilesList),
            excludedFilesJson: JSON.stringify(excluded.slice(0, 250)),
            setupGuideJson: JSON.stringify(setupGuide),
            docIssuesJson: JSON.stringify(docIssues),
            metadataJson: JSON.stringify({
              serverRoutes: resolvedServerRoutes,
              externalServices: Array.from(allExternalServices),
              symbolCount: symbolRows.length,
              dependencyCount: depRows.length,
              flowCount: flows.length,
              docIssueCount: docIssues.length,
              limits: {
                maxFiles: LIMITS.maxFiles,
                maxFileBytes: LIMITS.maxFileBytes,
              },
            }),
            lastAnalyzedAt: now,
          },
        });
    
        // Stage 8: Completed
        await tx.analysisRun.update({
          where: { id: runId },
          data: {
            status: "completed",
            stage: "completed",
            stageIndex: TOTAL_STAGES,
            totalStages: TOTAL_STAGES,
            progressMessage: `Analysis completed: ${accepted.length} files, ${symbolRows.length} symbols, ${depRows.length} relationships, ${flows.length} flows.`,
            statsJson: JSON.stringify({
              files: accepted.length,
              excluded: excluded.length,
              symbols: symbolRows.length,
              dependencies: depRows.length,
              flows: flows.length,
            }),
            completedAt: now,
          },
        });
      },
      { maxWait: 10000, timeout: 180000 }
    );
  } catch (err) {
    const repoErr =
      err instanceof RepoLensError
        ? err
        : new RepoLensError({
            code: "ANALYSIS_FAILED",
            message: "Repository analysis failed unexpectedly.",
            reason: err instanceof Error ? err.message.slice(0, 180) : "Internal error",
            recoveryAction: "Retry the analysis or check server logs for details.",
            retryable: true,
          }, 500);

    console.error("[RepoLens Pipeline Error]", repoErr.detail.code, err);

    await prisma.project.update({
      where: { id: projectId },
      data: {
        analysisStatus: "failed",
        errorCode: repoErr.detail.code,
        errorMessage: `${repoErr.detail.message} ${repoErr.detail.recoveryAction}`,
      },
    });

    await prisma.analysisRun.update({
      where: { id: runId },
      data: {
        status: "failed",
        stage: "failed",
        errorCode: repoErr.detail.code,
        errorMessage: repoErr.detail.message,
        progressMessage: repoErr.detail.recoveryAction,
        completedAt: new Date(),
      },
    });

    throw repoErr;
  }
}
