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
