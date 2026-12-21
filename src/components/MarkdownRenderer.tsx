"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

interface MarkdownRendererProps {
  content: string;
  onOpenFile?: (path: string, line?: number) => void;
  className?: string;
}

export function MarkdownRenderer({
  content,
  onOpenFile,
  className = "",
}: MarkdownRendererProps) {
  return (
    <div
      className={`space-y-3 text-sm leading-relaxed text-[var(--text-secondary)] ${className}`}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }) => (
            <h1 className="border-b border-[var(--border-default)] pb-2 text-xl font-semibold text-[var(--text-primary)]">
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className="mt-4 text-base font-semibold text-[var(--text-primary)]">
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className="mt-3 text-sm font-semibold text-[var(--text-primary)]">
              {children}
            </h3>
          ),
          p: ({ children }) => <p className="leading-relaxed">{children}</p>,
          ul: ({ children }) => <ul className="list-disc space-y-1 pl-5">{children}</ul>,
          ol: ({ children }) => <ol className="list-decimal space-y-1 pl-5">{children}</ol>,
          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
          strong: ({ children }) => (
            <strong className="font-semibold text-[var(--text-primary)]">{children}</strong>
          ),
          blockquote: ({ children }) => (
            <blockquote className="border-l-2 border-blue-500/60 bg-[var(--bg-subtle)] px-3 py-2 text-xs text-[var(--text-secondary)]">
              {children}
            </blockquote>
          ),
          table: ({ children }) => (
            <div className="overflow-x-auto rounded-md border border-[var(--border-default)]">
              <table className="w-full border-collapse text-left text-xs">{children}</table>
            </div>
          ),
          th: ({ children }) => (
            <th className="border-b border-[var(--border-default)] bg-[var(--bg-subtle)] px-3 py-2 font-semibold text-[var(--text-primary)]">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="border-b border-[var(--border-default)] px-3 py-2">{children}</td>
          ),
          pre: ({ children }) => (
            <pre className="overflow-x-auto rounded-md border border-[var(--border-default)] bg-[var(--bg-subtle)] p-3 font-mono text-xs text-[var(--text-primary)]">
              {children}
            </pre>
          ),
          code: ({ className: codeClass, children }) => {
            const text = String(children).replace(/\n$/, "");
            const isBlock = Boolean(codeClass);
            if (isBlock) {
              return <code className="font-mono text-xs">{text}</code>;
            }
            // Make repo file paths clickable if onOpenFile is provided
            const looksLikePath =
              onOpenFile &&
              /^[A-Za-z0-9_.\-/]+\.[A-Za-z0-9]{1,8}$/.test(text) &&
              text.includes("/");
            if (looksLikePath) {
              return (
                <button
                  type="button"
                  onClick={() => onOpenFile(text)}
                  className="rounded border border-blue-500/30 bg-blue-500/10 px-1.5 py-0.5 font-mono text-xs text-blue-600 hover:bg-blue-500/20 dark:text-blue-400"
                >
                  {text}
                </button>
              );
            }
            return (
              <code className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-xs text-[var(--text-primary)]">
                {text}
              </code>
            );
          },
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-blue-600 underline hover:text-blue-500 dark:text-blue-400"
            >
              {children}
            </a>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
