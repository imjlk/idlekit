import { defineCommand } from "../runtime/command";
import { validateScenarioV1 } from "@idlekit/core";
import { loadRegistriesFromFlags, pluginOptions } from "./_shared/plugin";
import { scenarioInvalidError, usageError } from "../errors";
import { printNextSteps } from "../io/nextSteps";
import { readScenarioFileWithMeta } from "../io/readScenario";

export default defineCommand({
  name: "validate",
  description: "Validate scenario file",
  options: {
    ...pluginOptions(),
  },
  async handler({ flags, positional }) {
    const scenarioPaths = positional.filter((path) => path.length > 0);
    const scenarioPath = scenarioPaths[0];
    if (!scenarioPath) {
      throw usageError("Usage: idk validate <scenario.(json|yaml)> [more scenarios...] [--plugin <path,...>]");
    }

    const { modelRegistry, strategyRegistry } = await loadRegistriesFromFlags(flags);
    // Every file argument is checked in order. The first invalid one fails the command after the earlier OK lines.
    for (const path of scenarioPaths) {
      const { value: input, notices } = await readScenarioFileWithMeta(path);
      const r = validateScenarioV1(input, modelRegistry, strategyRegistry);
      if (!r.ok) {
        throw scenarioInvalidError(r.issues, scenarioPaths.length > 1 ? path : undefined);
      }

      for (const n of notices) {
        const where = n.path ? `${n.path}: ` : "";
        console.warn(`[${n.level}] ${where}${n.message}`);
      }
      console.log(`OK: ${path}`);
    }
    if (scenarioPaths.length > 1) return;
    printNextSteps({
      steps: [
        { label: "simulate", command: `idk simulate ${scenarioPath} --format json` },
        { label: "experience", command: `idk experience ${scenarioPath} --format md` },
      ],
    });
  },
});
