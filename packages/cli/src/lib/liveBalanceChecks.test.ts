import { describe, expect, it } from "bun:test";
import { evaluateBalanceChecks, type BalanceCheckRequestV1 } from "@idlekit/core";
import { bindLiveBalanceObservations, resolveMetricPath } from "./liveBalanceChecks";

describe("resolveMetricPath", () => {
  const sample = {
    simulate: {
      endNetWorth: "12345.5",
      prestige: { count: 4 },
      endState: {
        vars: {
          sectorsCleared: 7,
          moduleLevels: { railgun: 12 },
        },
      },
    },
    ltv: {
      horizons: [
        { horizon: "30d", monetization: { cumulativeLtvPerUser: 1200 }, sku: { blendedPayerArppu: 50000 } },
        { horizon: "90d", monetization: { cumulativeLtvPerUser: 3400 }, sku: { blendedPayerArppu: 150000 } },
      ],
    },
  };

  it("resolves dot paths, numeric strings, array indices, and named horizon/id brackets", () => {
    expect(resolveMetricPath(sample, "simulate.endNetWorth")).toBeCloseTo(12345.5, 6);
    expect(resolveMetricPath(sample, "simulate.prestige.count")).toBe(4);
    expect(resolveMetricPath(sample, "simulate.endState.vars.sectorsCleared")).toBe(7);
    expect(resolveMetricPath(sample, "simulate.endState.vars.moduleLevels.railgun")).toBe(12);
    expect(resolveMetricPath(sample, "ltv.horizons[0].monetization.cumulativeLtvPerUser")).toBe(1200);
    expect(resolveMetricPath(sample, "ltv.horizons[90d].sku.blendedPayerArppu")).toBe(150000);
  });

  it("returns null for missing or unsafe paths", () => {
    expect(resolveMetricPath(sample, "simulate.doesNotExist")).toBeNull();
    expect(resolveMetricPath(sample, "simulate.__proto__.toString")).toBeNull();
    expect(resolveMetricPath(sample, "ltv.horizons[180d].sku.blendedPayerArppu")).toBeNull();
  });
});

describe("bindLiveBalanceObservations", () => {
  it("binds method=metric checks from live outputs while preserving method=observation checks", () => {
    const req: BalanceCheckRequestV1 = {
      schemaVersion: 1,
      contract: "idlekit.balance-checks.v1",
      failOn: ["error"],
      advisory: null,
      checks: [
        {
          id: "sectors-ok",
          metricId: "simulate.endState.vars.sectorsCleared",
          definition: "live",
          method: "metric",
          scenarioVersion: null,
          specVersion: null,
          engineId: null,
          pluginVersion: null,
          seed: null,
          unit: "count",
          algorithmVersion: null,
          operator: "gte",
          threshold: 5,
          upperThreshold: null,
          severity: "error",
          missingPolicy: "fail",
        },
        {
          id: "missing-metric",
          metricId: "simulate.nonexistent",
          definition: "live",
          method: "metric",
          scenarioVersion: null,
          specVersion: null,
          engineId: null,
          pluginVersion: null,
          seed: null,
          unit: "count",
          algorithmVersion: null,
          operator: "gte",
          threshold: 1,
          upperThreshold: null,
          severity: "warn",
          missingPolicy: "inconclusive",
        },
      ],
      observations: [],
    };

    const bound = bindLiveBalanceObservations(req, { simulate: { endState: { vars: { sectorsCleared: 8 } } } });
    const report = evaluateBalanceChecks(bound);
    expect(report.pass).toBe(true);
    expect(report.results[0]!.verdict).toBe("pass");
    expect(report.results[0]!.evidence.value).toBe(8);
    expect(report.results[1]!.verdict).toBe("inconclusive");
  });
});
