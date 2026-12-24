// Usage: tsx scripts/counterpart.ts init|discover|run ...
import { runCli } from "../src/cli/cli";

const r = await runCli(process.argv.slice(2));
console.log(r.out);
process.exit(r.code);
