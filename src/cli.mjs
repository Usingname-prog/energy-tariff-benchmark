import { join } from "node:path";
import { parseArgs } from "node:util";
import { benchmark, demo } from "./benchmark.mjs";

const usage = `Usage
  npm run demo -- [--output PATH]
  npm start -- run --input PATH --from YYYY-MM-01 --to YYYY-MM-01 [--output PATH]

Date windows use a UTC inclusive start and exclusive end.`;

async function main() {
  const { positionals, values } = parseArgs({
    options: {
      input: { type: "string" },
      from: { type: "string" },
      to: { type: "string" },
      output: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
    allowPositionals: true,
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  const [command] = positionals;
  if (positionals.length !== 1 || (command !== "demo" && command !== "run")) {
    throw new Error(usage);
  }

  const output = values.output ?? `artifacts/${command}`;
  if (command === "demo") {
    if (values.input !== undefined || values.from !== undefined || values.to !== undefined) {
      throw new Error("The demo uses bundled input assumptions and a fixed date window.");
    }
    console.log(JSON.stringify(await demo(output)));
    return;
  }
  if (!values.input || !values.from || !values.to) throw new Error("Supply --input, --from and --to.");
  console.log(JSON.stringify(await benchmark(values.input, join(output, "report"), values.from, values.to)));
}

main().catch((error) => {
  console.error(`error: ${error.message}`);
  process.exitCode = 1;
});
