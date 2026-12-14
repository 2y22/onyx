// PROTOTYPE — throwaway. Registry of decoders under test.
import { existsSync } from "node:fs";
import { decodeBaseline } from "./baseline";
import { load, nativeDecoder, type NativeLib } from "./native";
import type { Decoded, Mode } from "./contract";
type D = (b: Uint8Array, m: Mode) => Decoded<any>;
export const decoders: Record<string, D> = { ts: decodeBaseline };
export const libs: Record<string, NativeLib> = {};
const paths = {
  rust: `${import.meta.dir}/../rust/target/release/libonyx_proto_rust.node`,
  zig: `${import.meta.dir}/../zig/zig-out/onyx_proto_zig.node`,
};
for (const [name, p] of Object.entries(paths)) {
  if (existsSync(p) && !process.env.ONLY?.split(",").every((x) => x !== name)) {
    libs[name] = load(p);
    decoders[name] = nativeDecoder(libs[name]);
  }
}
