import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type MemberNode, type ObjectNode, parse } from "@humanwhocodes/momoa";
import type { SourceLocation } from "@onyx/core";

export const MANIFEST_FILE = "package.json";

/** The kinds of dependency that install a package into the Application. */
const INSTALLING_KINDS = ["dependencies", "devDependencies"] as const;

/** One dependency as authored in the Application's manifest. */
export interface DependencyPin {
  name: string;
  spec: string;
  kind: (typeof INSTALLING_KINDS)[number];
  /** Where the dependency's key starts. */
  location: SourceLocation;
  /** The entry as written, for example `"@onyx/core": "^1.2.3"`. */
  declaration: string;
}

/** The Application's package.json, with the authored location of every dependency. */
export interface ApplicationManifest {
  name: string;
  /** The first installing dependency entry for `name`, if the manifest declares one. */
  dependency(name: string): DependencyPin | undefined;
  /** Where a missing dependency belongs: its kind's object, or the start of the file. */
  sectionLocation(kind: DependencyPin["kind"]): SourceLocation;
}

/** Reads `<projectDir>/package.json`, or throws if it is missing or not valid JSON. */
export function readManifest(projectDir: string): ApplicationManifest {
  const text = readFileSync(join(projectDir, MANIFEST_FILE), "utf8");
  const document = parse(text);
  if (document.body.type !== "Object") throw new Error(`${MANIFEST_FILE} is not a JSON object`);
  const root = document.body;
  const name = member(root, "name");
  const at = (node: { loc: { start: { line: number; column: number } } }): SourceLocation => ({
    file: MANIFEST_FILE,
    line: node.loc.start.line,
    column: node.loc.start.column,
  });

  return {
    name: name?.value.type === "String" ? name.value.value : "application",
    dependency(dependencyName) {
      for (const kind of INSTALLING_KINDS) {
        const section = member(root, kind);
        if (section?.value.type !== "Object") continue;
        const entry = member(section.value, dependencyName);
        if (entry?.value.type !== "String") continue;
        return {
          name: dependencyName,
          spec: entry.value.value,
          kind,
          location: at(entry),
          declaration: text.slice(entry.loc.start.offset, entry.loc.end.offset),
        };
      }
      return undefined;
    },
    sectionLocation(kind) {
      const section = member(root, kind);
      return section ? at(section) : { file: MANIFEST_FILE, line: 1, column: 1 };
    },
  };
}

function member(object: ObjectNode, key: string): MemberNode | undefined {
  return object.members.find((m) => m.name.type === "String" && m.name.value === key);
}

/** An authored manifest entry and where it is. */
export interface ManifestEntry {
  location: SourceLocation;
  /** The entry as written, for example `"@onyx/core": ">=1.4.0 <2.0.0"`. */
  declaration: string;
}

/**
 * Locates the member at `keys` (such as `["peerDependencies", "@onyx/core"]`) in the manifest at
 * `path`, reporting it as `file`. Undefined when the manifest has no such member.
 */
export function locateEntry(path: string, file: string, keys: string[]): ManifestEntry | undefined {
  let text: string;
  let node: ObjectNode;
  try {
    text = readFileSync(path, "utf8");
    const body = parse(text).body;
    if (body.type !== "Object") return undefined;
    node = body;
  } catch {
    return undefined;
  }
  let found: MemberNode | undefined;
  for (const key of keys) {
    found = member(node, key);
    if (!found) return undefined;
    if (found.value.type === "Object") node = found.value;
    else if (key !== keys.at(-1)) return undefined;
  }
  if (!found) return undefined;
  return {
    location: { file, line: found.loc.start.line, column: found.loc.start.column },
    declaration: text.slice(found.loc.start.offset, found.loc.end.offset),
  };
}
