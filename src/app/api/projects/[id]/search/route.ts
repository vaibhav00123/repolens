import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { errorToResponse } from "@/lib/apiHelpers";
import { safeJsonParse } from "@/lib/utils";
import type { ApiEndpointRef, ImportRef } from "@/lib/types";
import { requireProjectAccess } from "@/lib/authz";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const access = await requireProjectAccess(id);
    if (!access.ok) return access.response;
    const params = new URL(req.url).searchParams;
    const q = (params.get("q") ?? "").trim();
    const qLower = q.toLowerCase();
    const langFilter = params.get("lang")?.trim() || "";
    const folderFilter = params.get("folder")?.trim() || "";
    const extFilter = params.get("ext")?.trim().replace(/^\./, "") || "";
    const symbolTypeFilter = params.get("symbolType")?.trim() || "";
    const scopeFilter = params.get("scope")?.trim() || "all"; // all | files | symbols | code | endpoints | imports

    // Fetch facets for filters
    const allMeta = await prisma.repositoryFile.findMany({
      where: { projectId: id },
      select: { language: true, folder: true, extension: true },
    });
    const facets = {
      languages: Array.from(new Set(allMeta.map((m) => m.language))).sort(),
      folders: Array.from(new Set(allMeta.map((m) => m.folder))).sort(),
      extensions: Array.from(new Set(allMeta.map((m) => m.extension).filter(Boolean))).sort(),
    };

    if (!q && !langFilter && !folderFilter && !extFilter && !symbolTypeFilter) {
      return NextResponse.json({ results: [], facets, total: 0 });
    }

    const fileWhere: {
      projectId: string;
      language?: string;
      folder?: { startsWith: string };
      extension?: string;
    } = { projectId: id };
    if (langFilter) fileWhere.language = langFilter;
    if (folderFilter) fileWhere.folder = { startsWith: folderFilter };
    if (extFilter) fileWhere.extension = extFilter;

    const files = await prisma.repositoryFile.findMany({
      where: fileWhere,
      include: { symbols: true },
    });

    interface SearchHit {
      id: string;
      type: "file" | "symbol" | "endpoint" | "import" | "code";
      filePath: string;
      language: string;
      line?: number;
      title: string;
      subtitle: string;
      snippet?: string;
      score: number;
    }

    const hits: SearchHit[] = [];

    for (const f of files) {
      const pathLower = f.path.toLowerCase();
      const nameLower = f.name.toLowerCase();

      // 1. File name / path match
      if (
        (scopeFilter === "all" || scopeFilter === "files") &&
        !symbolTypeFilter &&
        (!qLower || nameLower.includes(qLower) || pathLower.includes(qLower))
      ) {
        hits.push({
          id: `file-${f.id}`,
          type: "file",
          filePath: f.path,
          language: f.language,
          line: 1,
          title: f.name,
          subtitle: f.path,
          score: nameLower === qLower ? 100 : nameLower.includes(qLower) ? 80 : 50,
        });
      }

      // 2. Symbols
      if (scopeFilter === "all" || scopeFilter === "symbols") {
        for (const s of f.symbols) {
          if (symbolTypeFilter && s.kind !== symbolTypeFilter) continue;
          const symLower = s.name.toLowerCase();
          if (qLower && !symLower.includes(qLower) && !(s.signature ?? "").toLowerCase().includes(qLower)) {
            continue;
          }
          hits.push({
            id: `sym-${s.id}`,
            type: "symbol",
            filePath: f.path,
            language: f.language,
            line: s.startLine,
            title: s.name,
            subtitle: `${s.kind}${s.exported ? " (exported)" : ""} · ${f.path}:${s.startLine}`,
            snippet: s.signature ?? undefined,
            score: symLower === qLower ? 110 : symLower.startsWith(qLower) ? 90 : 70,
          });
        }
      }

      // 3. API Endpoints
      if ((scopeFilter === "all" || scopeFilter === "endpoints") && !symbolTypeFilter) {
        const eps = safeJsonParse<ApiEndpointRef[]>(f.apiEndpointsJson, []);
        for (let i = 0; i < eps.length; i++) {
          const ep = eps[i];
          const label = `${ep.method} ${ep.path}`;
          if (qLower && !label.toLowerCase().includes(qLower) && !(ep.handler ?? "").toLowerCase().includes(qLower)) {
            continue;
          }
          hits.push({
            id: `ep-${f.id}-${i}`,
            type: "endpoint",
            filePath: f.path,
            language: f.language,
            line: ep.line,
            title: label,
            subtitle: `${ep.kind === "client_call" ? "Client API call" : "Server route"} · ${f.path}:${ep.line}`,
            score: 85,
          });
        }
      }

      // 4. Imports / Dependencies
      if ((scopeFilter === "all" || scopeFilter === "imports") && !symbolTypeFilter && qLower) {
        const imports = safeJsonParse<ImportRef[]>(f.importsJson, []);
        for (let i = 0; i < imports.length; i++) {
          const imp = imports[i];
          if (
            imp.specifier.toLowerCase().includes(qLower) ||
            imp.names.some((n) => n.toLowerCase().includes(qLower))
          ) {
            hits.push({
              id: `imp-${f.id}-${i}`,
              type: "import",
              filePath: f.path,
              language: f.language,
              line: imp.line,
              title: `import ${imp.specifier}`,
              subtitle: `Line ${imp.line} · ${f.path}`,
              score: 60,
            });
          }
        }
      }

      // 5. Text-based code search (max 3 line hits per file)
      if ((scopeFilter === "all" || scopeFilter === "code") && !symbolTypeFilter && qLower.length >= 2) {
        const lines = f.content.split(/\r?\n/);
        let fileHits = 0;
        for (let idx = 0; idx < lines.length && fileHits < 3; idx++) {
          if (lines[idx].toLowerCase().includes(qLower)) {
            fileHits++;
            hits.push({
              id: `code-${f.id}-${idx}`,
              type: "code",
              filePath: f.path,
              language: f.language,
              line: idx + 1,
              title: `${f.name}:${idx + 1}`,
              subtitle: f.path,
              snippet: lines[idx].trim().slice(0, 160),
              score: 40,
            });
          }
        }
      }
    }

    hits.sort((a, b) => b.score - a.score);
    const limited = hits.slice(0, 100);

    return NextResponse.json({
      results: limited,
      total: hits.length,
      facets,
    });
  } catch (err) {
    return errorToResponse(err);
  }
}
