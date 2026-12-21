import type {
  DocIssue,
  EntryPointItem,
  ExcludedFileEntry,
  LanguageStat,
  PackageDependency,
  SetupGuideData,
} from "@/lib/types";

export interface DashboardProject {
  id: string;
  slug: string;
  name: string;
  sourceType: "GITHUB" | "ZIP" | "DEMO";
  repoUrl: string | null;
  owner: string | null;
  repoName: string | null;
  defaultBranch: string;
  commitHash: string | null;
  primaryLanguage: string | null;
  description: string | null;
  summary: string | null;
  architectureSummary: string | null;
  totalFiles: number;
  totalFolders: number;
  totalLines: number;
  excludedCount: number;
  analysisStatus: string;
  errorMessage: string | null;
  frameworks: string[];
  languages: LanguageStat[];
  entryPoints: EntryPointItem[];
  dependencies: PackageDependency[];
  configFiles: string[];
  testDirs: string[];
  docFiles: string[];
  excludedFiles: ExcludedFileEntry[];
  setupGuide: SetupGuideData | null;
  docIssues: DocIssue[];
  metadata: {
    serverRoutes?: Array<{
      method: string;
      fullPath: string;
      filePath: string;
      handler?: string;
      line: number;
    }>;
    externalServices?: string[];
    symbolCount?: number;
    dependencyCount?: number;
    flowCount?: number;
    docIssueCount?: number;
  };
  createdAt: string;
  lastAnalyzedAt: string | null;
  counts: {
    files: number;
    symbols: number;
    dependencies: number;
    flows: number;
    conversations: number;
  };
}

export type DashboardTab =
  | "overview"
  | "architecture"
  | "files"
  | "flows"
  | "search"
  | "ask"
  | "setup"
  | "impact"
  | "docs";

export interface FileListItem {
  id: string;
  path: string;
  name: string;
  folder: string;
  extension: string;
  language: string;
  size: number;
  lineCount: number;
  isImportant: boolean;
  isSensitive: boolean;
  category: string;
  analysisStatus: string;
}
