#!/usr/bin/env bun
import { createCLI } from "./runtime/command";
import analyzeCommand from "./commands/analyze";
import inspectCommand from "./commands/inspect";
import judgeCommand from "./commands/judge";
import calibrateCommand from "./commands/calibrate";
import balanceCommand from "./commands/balance";
import compareCommand from "./commands/compare";
import doctorCommand from "./commands/doctor";
import etaCommand from "./commands/eta";
import experimentCommand from "./commands/experiment";
import evaluateCommand from "./commands/evaluate";
import experienceCommand from "./commands/experience";
import growthCommand from "./commands/growth";
import initScenarioCommand from "./commands/initScenario";
import kpiRegressCommand from "./commands/kpiRegress";
import ltvCommand from "./commands/ltv";
import optimizeCommand from "./commands/optimize";
import prestigeCycleCommand from "./commands/prestigeCycle";
import resetPolicyCommand from "./commands/resetPolicy";
import sensitivityCommand from "./commands/sensitivity";
import reportCommand from "./commands/report";
import simulateCommand from "./commands/simulate";
import tuneCommand from "./commands/tune";
import validateCommand from "./commands/validate";
import initGroup from "./commands/groups/init";
import kpiGroup from "./commands/groups/kpi";
import modelsGroup from "./commands/groups/models";
import objectivesGroup from "./commands/groups/objectives";
import replayGroup from "./commands/groups/replay";
import reviewGroup from "./commands/groups/review";
import setupGroup from "./commands/groups/setup";
import strategiesGroup from "./commands/groups/strategies";
import telemetryGroup from "./commands/groups/telemetry";
import exportGroup from "./commands/groups/export";
import importGroup from "./commands/groups/import";
import verifyGroup from "./commands/groups/verify";
import { CLI_DESCRIPTION, CLI_NAME, CLI_VERSION } from "./cliMeta";
import { formatCliError, formatCliErrorJson, stripGlobalErrorFlags, toCliError, wantsJsonErrors } from "./errors";

const cli = await createCLI({
  name: CLI_NAME,
  version: CLI_VERSION,
  description: CLI_DESCRIPTION,
});

cli.command(validateCommand);
cli.command(analyzeCommand);
cli.command(inspectCommand);
cli.command(judgeCommand);
cli.command(modelsGroup);
cli.command(strategiesGroup);
cli.command(objectivesGroup);
cli.command(initGroup);
cli.command(replayGroup);
cli.command(kpiGroup);
cli.command(reviewGroup);
cli.command(setupGroup);
cli.command(doctorCommand);
cli.command(evaluateCommand);
cli.command(simulateCommand);
cli.command(experienceCommand);
cli.command(etaCommand);
cli.command(experimentCommand);
cli.command(prestigeCycleCommand);
cli.command(resetPolicyCommand);
cli.command(sensitivityCommand);
cli.command(optimizeCommand);
cli.command(growthCommand);
cli.command(ltvCommand);
cli.command(reportCommand);
cli.command(compareCommand);
cli.command(tuneCommand);
cli.command(calibrateCommand);
cli.command(telemetryGroup);
cli.command(balanceCommand);
cli.command(exportGroup);
cli.command(importGroup);
cli.command(verifyGroup);

if (import.meta.main) {
  const argv = process.argv.slice(2);
  try {
    await cli.run(stripGlobalErrorFlags(argv));
  } catch (error) {
    const cliErr = toCliError(error);
    console.error(wantsJsonErrors(argv) ? formatCliErrorJson(cliErr) : formatCliError(cliErr));
    process.exitCode = 1;
  }
}

export { cli };
