"use client";

import { useEffect, useId, useState } from "react";
import { useTheme } from "./ThemeProvider";

interface MermaidDiagramProps {
  chart: string;
}

export function MermaidDiagram({ chart }: MermaidDiagramProps) {
  const { theme } = useTheme();
  const rawId = useId();
  const id = `mermaid-${rawId.replace(/[^a-zA-Z0-9]/g, "")}`;
  const [svg, setSvg] = useState<string>("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function renderChart() {
      if (!chart.trim()) return;
      try {
        const mermaid = (await import("mermaid")).default;
        mermaid.initialize({
          startOnLoad: false,
          theme: theme === "dark" ? "dark" : "default",
          securityLevel: "strict",
          flowchart: { curve: "basis", htmlLabels: false },
        });
        const rendered = await mermaid.render(id, chart);
        if (active) {
          setSvg(rendered.svg);
          setError(null);
        }
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : "Could not render diagram");
        }
      }
    }
    renderChart();
    return () => {
      active = false;
    };
  }, [chart, id, theme]);

  if (error) {
    return (
      <div className="rounded-md border border-[var(--border-default)] bg-[var(--bg-subtle)] p-4">
        <p className="mb-2 text-xs text-amber-500">
          Diagram rendering fallback ({error})
        </p>
        <pre className="overflow-x-auto font-mono text-xs text-[var(--text-secondary)]">
          {chart}
        </pre>
      </div>
    );
  }

  if (!svg) {
    return (
      <div className="flex h-40 items-center justify-center rounded-md border border-[var(--border-default)] bg-[var(--bg-subtle)] text-xs text-[var(--text-muted)]">
        Rendering flow diagram…
      </div>
    );
  }

  return (
    <div
      className="overflow-x-auto rounded-md border border-[var(--border-default)] bg-[var(--bg-subtle)] p-4 [&_svg]:mx-auto [&_svg]:max-w-full"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
