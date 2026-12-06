export type NextStep = Readonly<{
  label: string;
  command: string;
}>;

function shouldPrintNextSteps(format?: string, always?: boolean): boolean {
  if (!always && !process.stdout.isTTY) return false;
  if (!format) return true;
  return format !== "json" && format !== "csv";
}

export function printNextSteps(args: {
  format?: string;
  steps: readonly NextStep[];
  /** Print without a terminal too, for commands whose stdout is only these human-readable notes. */
  always?: boolean;
}): void {
  if (!shouldPrintNextSteps(args.format, args.always) || args.steps.length === 0) return;
  console.log("");
  console.log("Next:");
  for (const step of args.steps) {
    console.log(`- ${step.label}: ${step.command}`);
  }
}
