/** Markdown report for `idk simulate --format md`. The full result stays in a closing JSON block. */
export function renderSimulateMarkdown(output: Record<string, any>, unitCode: string): string {
  const money = output.stats?.money;
  const actions = output.stats?.actions;
  const lines = [
    "# Simulate Report",
    "",
    `- Scenario: ${output.scenario}`,
    `- Run ID: ${output.run?.id}`,
    `- Seed: ${output.run?.seed}`,
    `- Duration: ${output.durationSec}s (t ${output.startT} → ${output.endT})`,
    ...(output.resumedFrom ? [`- Resumed from: ${output.resumedFrom}`] : []),
    `- End money: ${output.endMoney} ${unitCode}`,
    `- End net worth: ${output.endNetWorth} ${unitCode}`,
    ...(output.prestige && output.prestige.count > 0
      ? [`- Prestige: ${output.prestige.count} reset(s), multiplier ${output.prestige.multiplier}`]
      : []),
    ...(money?.status === "observed"
      ? [`- Income events: ${money.applied} applied, ${money.dropped} dropped (drop rate ${money.droppedRate})`]
      : []),
    ...(actions?.status === "observed"
      ? [`- Actions: ${actions.applied} applied, ${actions.skippedInsufficientFunds} skipped for funds`]
      : []),
    ...(output.offline ? [`- Offline catch-up: ended at t ${output.offline.endT} with ${output.offline.endMoney} ${unitCode}`] : []),
    "",
    "## UX flags",
    "",
    ...(Array.isArray(output.uxFlags) && output.uxFlags.length > 0
      ? output.uxFlags.map((flag: { code: string; severity: string }) => `- \`${flag.code}\` (${flag.severity})`)
      : ["- None."]),
    "",
    "<details><summary>Full simulate result (JSON)</summary>",
    "",
    "```json",
    JSON.stringify(output, null, 2),
    "```",
    "",
    "</details>",
  ];
  return `${lines.join("\n")}\n`;
}
