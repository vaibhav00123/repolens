export type SourceType = "GITHUB" | "ZIP" | "DEMO";

export type AnalysisStatus = "pending" | "running" | "completed" | "failed";

export type FileCategory =
  | "entry"
  | "frontend"
  | "api"
  | "controller"
  | "service"
  | "model"
  | "database"
  | "middleware"
  | "config"
  | "util"
  | "test"
  | "docs"
  | "other";

export type DependencyKind =
  | "import"
  | "api_call"
  | "db_model"
  | "external_service"
  | "test_for"
  | "config";

export type ConfidenceLevel = "verified" | "inferred";

export interface LanguageStat {
  language: string;
  files: number;
  lines: number;
  percentage: number;
  color: string;
}

export interface PackageDependency {
  name: string;
  version: string;
  scope: "runtime" | "dev" | "peer";
  ecosystem: string;
  sourceFile: string;
}

export interface EntryPointItem {
  path: string;
  reason: string;
  kind: "server" | "frontend" | "cli" | "config" | "schema" | "docs" | "router";
}

export interface ExcludedFileEntry {
  path: string;
  reason: string;
  size?: number;
}

export interface ImportRef {
  specifier: string;
  /** Imported/exported symbol names as written in the source module. */
  names: string[];
  /** Local bindings visible inside the importing file (including import aliases). */
  localNames?: string[];
  line: number;
  isDynamic?: boolean;
  resolvedPath?: string | null;
}

export interface ApiEndpointRef {
  method: string;
  path: string;
  handler?: string;
  line: number;
  kind: "server_route" | "router_mount" | "client_call";
  prefixVar?: string;
}

export interface ParsedSymbol {
  name: string;
  kind:
    | "function"
    | "class"
    | "interface"
    | "type"
    | "method"
    | "component"
    | "hook"
    | "endpoint"
    | "model"
    | "const"
    | "enum";
  signature?: string;
  startLine: number;
  endLine: number;
  exported: boolean;
  parentName?: string;
  docComment?: string;
}

export interface RawRepoFile {
  path: string;
  content: Buffer;
  size: number;
}

export interface ArchitectureNode {
  id: string;
  label: string;
  path: string;
  category: FileCategory;
  language: string;
  layer: number;
  isImportant: boolean;
  symbolCount: number;
  lineCount: number;
  description: string;
  inDegree: number;
  outDegree: number;
  isExternal?: boolean;
  symbols: Array<{ name: string; kind: string; startLine: number }>;
  endpoints: ApiEndpointRef[];
}

export interface ArchitectureEdge {
  id: string;
  source: string;
  target: string;
  kind: DependencyKind;
  confidence: ConfidenceLevel;
  evidence: string;
  line?: number;
  symbols?: string[];
}

export interface FlowStep {
  order: number;
  label: string;
  role: string;
  filePath: string;
  line?: number;
  symbolName?: string;
  detail: string;
  confidence: ConfidenceLevel;
  edgeEvidence?: string;
}

export interface SetupStep {
  order: number;
  title: string;
  description: string;
  commands: string[];
  sourceFiles: string[];
  confidence: ConfidenceLevel;
  needsManualVerification?: boolean;
  notes?: string;
}

export interface SetupGuideData {
  runtimes: Array<{ name: string; version?: string; sourceFile: string }>;
  packageManagers: Array<{ name: string; version?: string; sourceFile: string }>;
  scripts: Array<{ name: string; command: string; sourceFile: string }>;
  envVars: Array<{
    name: string;
    sourceFile: string;
    requiredHint: boolean;
    hasPlaceholderValue: boolean;
    isRedacted: boolean;
  }>;
  externalServices: Array<{
    name: string;
    evidence: string;
    sourceFile: string;
  }>;
  missingOrWarnings: string[];
  steps: SetupStep[];
}

export interface DocIssue {
  id: string;
  docPath: string;
  line: number;
  severity: "warning" | "info";
  kind: "missing_path" | "missing_script";
  referencedValue: string;
  message: string;
  excerpt: string;
}

export interface SourceCitation {
  filePath: string;
  startLine?: number;
  endLine?: number;
  symbolName?: string;
  excerpt?: string;
  /** True when the exact file and line range were present in the supplied source evidence and match the stored file; not a semantic-entailment guarantee. */
  verified: boolean;
}

export interface ErrorDetail {
  code: string;
  message: string;
  reason?: string;
  recoveryAction: string;
  retryable: boolean;
}

export class RepoLensError extends Error {
  public readonly detail: ErrorDetail;
  public readonly statusCode: number;

  constructor(detail: ErrorDetail, statusCode = 400) {
    super(detail.message);
    this.name = "RepoLensError";
    this.detail = detail;
    this.statusCode = statusCode;
  }
}

export interface AnalysisProgressEvent {
  stage: string;
  stageIndex: number;
  totalStages: number;
  message: string;
}
