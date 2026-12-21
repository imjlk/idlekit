import { cli } from "./main";
import { formatCliError, formatCliErrorJson, stripGlobalErrorFlags, toCliError, wantsJsonErrors } from "./errors";

// A dedicated executable entry avoids relying on import.meta.main after bundling.
const argv = process.argv.slice(2);
try {
  await cli.run(stripGlobalErrorFlags(argv));
} catch (error) {
  const cliErr = toCliError(error);
  console.error(wantsJsonErrors(argv) ? formatCliErrorJson(cliErr) : formatCliError(cliErr));
  process.exitCode = 1;
}
