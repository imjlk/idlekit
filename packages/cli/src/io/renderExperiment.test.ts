import { describe, expect, it } from "bun:test";
import type { ExperimentArtifactV1 } from "@idlekit/core";
import { renderExperimentMarkdown } from "./renderExperiment";

function artifact(overrides: Record<string, unknown> = {}): ExperimentArtifactV1 {
  return {
    scenario: { ref: "scenario.json" },
    method: "one-at-a-time",
    budget: { usedCandidates: 2, usedSeeds: 1 },
    candidates: [
      { id: "baseline", metrics: [{ metricId: "endMoney", status: "observed", value: "10" }], constraintViolations: [] },
      { id: "probe|a\nb", metrics: [{ metricId: "endMoney", status: "observed", value: "12" }], constraintViolations: [] },
    ],
    elasticities: [{
      dimensionId: "dim|x", candidateId: "probe|a\nb", metricId: "endMoney", status: "observed",
      elasticity: "1", absoluteChange: "2", direction: "higher",
    }],
    pareto: { nonDominated: [], uncompared: [] },
    warnings: [],
    ...overrides,
  } as unknown as ExperimentArtifactV1;
}

function rows(md: string, heading: string): string[] {
  const start = md.indexOf(heading);
  const end = md.indexOf("\n## ", start + heading.length);
  return md.slice(start, end === -1 ? undefined : end).split("\n").filter((line) => line.startsWith("| `"));
}

describe("experiment markdown", () => {
  it("shows n/a in the Pareto column when no objectives were declared", () => {
    const md = renderExperimentMarkdown(artifact());
    const candidates = rows(md, "## Candidates");
    expect(candidates).toHaveLength(2);
    for (const row of candidates) {
      expect(row.endsWith("| n/a |")).toBeTrue();
      expect(row).not.toContain("dominated");
    }
  });

  it("keeps Pareto labels when objectives were declared", () => {
    const md = renderExperimentMarkdown(
      artifact({ pareto: { nonDominated: ["probe|a\nb"], uncompared: [] } }),
      [{ id: "rich", metricId: "endMoney", sense: "higher" }],
    );
    const candidates = rows(md, "## Candidates");
    expect(candidates[0]!.endsWith("| dominated |")).toBeTrue();
    expect(candidates[1]!.endsWith("| non-dominated |")).toBeTrue();
  });

  it("escapes pipes and line breaks in table code cells", () => {
    const md = renderExperimentMarkdown(artifact({ scenario: { ref: "a\nb.json" } }));
    expect(md).toContain("- Scenario: `a b.json`");
    const candidates = rows(md, "## Candidates");
    expect(candidates[1]).toStartWith("| `probe\\|a b` |");
    const sensitivity = rows(md, "## Local sensitivity");
    expect(sensitivity[0]).toStartWith("| `dim\\|x` | `probe\\|a b` |");
    // The row keeps its column count: only unescaped pipes split cells.
    expect(sensitivity[0]!.split(/(?<!\\)\|/).length).toBe(8);
  });
});
