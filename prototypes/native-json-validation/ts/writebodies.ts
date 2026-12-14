import { single, batch } from "./corpus";
await Bun.write("../bodies/single.json", single());
for (const n of [10, 100, 1000, 10000]) await Bun.write(`../bodies/batch${n}.json`, batch(n));
