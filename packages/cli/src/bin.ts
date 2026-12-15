#!/usr/bin/env bun
import manifest from "../package.json" with { type: "json" };

const [command] = process.argv.slice(2);
if (command === "--version" || command === "-v") {
  console.log(manifest.version);
} else {
  console.error(`onyx ${manifest.version}\nUsage: onyx --version`);
  process.exitCode = 1;
}
