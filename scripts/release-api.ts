import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import semver from "semver";
import {
  isClassDeclaration,
  isExportDeclaration,
  isExportSpecifier,
  isInterfaceDeclaration,
  isTypeAliasDeclaration,
  SyntaxKind,
} from "typescript/unstable/ast";
import {
  API,
  type Checker,
  type Project,
  SymbolFlags,
  type Symbol as TsSymbol,
  TypeFlags,
} from "typescript/unstable/async";
import { readRegistryConfig, registryReleases } from "../packages/compiler/src/index.ts";

const comparisonPrefix = `__OnyxCompare_${crypto.randomUUID().replaceAll("-", "")}_`;

interface Surface {
  declarations: Record<string, string>;
  entries: Record<string, string>;
  deprecated: string[];
}

interface ApiItem {
  symbol: TsSymbol;
  runtime: boolean;
  owner?: string;
}

async function exported(project: Project, path: string) {
  const file = await project.program.getSourceFile(path);
  const module = file && (await project.checker.getSymbolAtLocation(file));
  if (!module) throw new Error(`Cannot read API of ${path}`);
  const items = new Map<string, ApiItem>();
  for (const item of await project.checker.getExportsOfModule(module)) {
    if (item.name.startsWith(comparisonPrefix)) continue;
    const target =
      item.flags & SymbolFlags.Alias ? await project.checker.getAliasedSymbol(item) : item;
    const declaration = await item.declarations[0]?.resolve();
    const typeOnly =
      declaration &&
      isExportSpecifier(declaration) &&
      (declaration.isTypeOnly ||
        (isExportDeclaration(declaration.parent.parent) && declaration.parent.parent.isTypeOnly));
    items.set(item.name, {
      symbol: target,
      runtime: !typeOnly && Boolean(target.flags & SymbolFlags.Value),
    });
    if (target.flags & SymbolFlags.Value && !typeOnly) {
      const type = await project.checker.getTypeOfSymbol(target);
      if (type && type.flags & TypeFlags.Object) {
        for (const member of await project.checker.getPropertiesOfType(type)) {
          if (member.name === "prototype") continue;
          items.set(`${item.name}.${member.name}`, {
            symbol: member,
            runtime: true,
            owner: item.name,
          });
        }
      }
    }
    if (target.flags & SymbolFlags.Type) {
      const type = await project.checker.getDeclaredTypeOfSymbol(target);
      if (type.flags & TypeFlags.Object) {
        for (const member of await project.checker.getPropertiesOfType(type))
          items.set(`${item.name}${target.flags & SymbolFlags.Class ? "#" : "."}${member.name}`, {
            symbol: member,
            runtime: false,
            owner: item.name,
          });
      }
    }
  }
  return items;
}

async function prepareComparison(project: Project, files: string[]) {
  const changed: string[] = [];
  for (const path of files) {
    const file = await project.program.getSourceFile(path);
    if (!file) throw new Error(`Cannot read ${path}`);
    let text = file.text;
    for (const node of file.statements.toReversed()) {
      if (
        !isClassDeclaration(node) &&
        !isInterfaceDeclaration(node) &&
        !isTypeAliasDeclaration(node)
      )
        continue;
      if (isClassDeclaration(node)) {
        for (const member of node.members.toReversed()) {
          if (
            member.forEachChild((child) =>
              child.kind === SyntaxKind.PrivateIdentifier ||
              child.kind === SyntaxKind.PrivateKeyword
                ? true
                : undefined,
            )
          ) {
            text = text.slice(0, member.pos) + text.slice(member.end);
          }
        }
      }
      if (!node.name || !node.typeParameters?.length) continue;
      const name = node.name.getText();
      const parameters = node.typeParameters.map((p) => p.getText()).join(",");
      const args = node.typeParameters.map((p) => p.name.getText()).join(",");
      text += `\ntype ${comparisonPrefix}${name} = <${parameters}>() => ${name}<${args}>;\n`;
    }
    if (text !== file.text) {
      writeFileSync(path, text);
      changed.push(path);
    }
  }
  return changed;
}

async function comparisonType(checker: Checker, symbol: TsSymbol) {
  const node = await symbol.declarations[0]?.resolve();
  const alias = node
    ?.getSourceFile()
    .statements.find(
      (s) => isTypeAliasDeclaration(s) && s.name.getText() === `${comparisonPrefix}${symbol.name}`,
    );
  return alias ? checker.getTypeAtLocation(alias) : checker.getDeclaredTypeOfSymbol(symbol);
}

async function readonlyMember(item: ApiItem) {
  const node = await item.symbol.declarations[0]?.resolve();
  return node?.forEachChild((child) =>
    child.kind === SyntaxKind.ReadonlyKeyword ? true : undefined,
  );
}

async function compatible(checker: Checker, old: TsSymbol, next: TsSymbol) {
  if (old.flags & SymbolFlags.Type) {
    if (!(next.flags & SymbolFlags.Type)) return false;
    const from = await comparisonType(checker, next);
    const to = await comparisonType(checker, old);
    if (
      !from ||
      !to ||
      !(await checker.isTypeAssignableTo(from, to)) ||
      !(await checker.isTypeAssignableTo(to, from))
    )
      return false;
  }
  if (old.flags & SymbolFlags.Value) {
    if (!(next.flags & SymbolFlags.Value)) return false;
    const from = await checker.getTypeOfSymbol(next);
    const to = await checker.getTypeOfSymbol(old);
    if (!from || !to || !(await checker.isTypeAssignableTo(from, to))) return false;
  }
  return true;
}

function emit(dir: string, targets: Record<string, string>, out: string): Surface {
  const entries = Object.fromEntries(
    Object.entries(targets).map(([key, file]) => {
      if (key.includes("*") || typeof file !== "string" || !file.match(/\.(ts|json)$/))
        throw new Error(`Unsupported public entry point ${key}`);
      return [key, file.replace(/\.ts$/, ".d.ts")];
    }),
  );
  const sources = Object.values(targets).filter((file) => file.endsWith(".ts"));
  if (!sources.length) return { entries, declarations: {}, deprecated: [] };
  const result = Bun.spawnSync([
    process.execPath,
    join(import.meta.dir, "../node_modules/typescript/bin/tsc"),
    "--ignoreConfig",
    "--declaration",
    "--emitDeclarationOnly",
    "--lib",
    "esnext",
    "--module",
    "preserve",
    "--target",
    "esnext",
    "--strict",
    "--skipLibCheck",
    "--allowImportingTsExtensions",
    "--typeRoots",
    join(import.meta.dir, "../node_modules/@types"),
    "--types",
    "bun",
    "--rootDir",
    dir,
    "--outDir",
    out,
    ...sources.map((file) => resolve(dir, file)),
  ]);
  if (!result.success) throw new Error(result.stdout.toString() + result.stderr.toString());
  const declarations = Object.fromEntries(
    Array.from(new Bun.Glob("**/*.d.ts").scanSync(out), (file) => [
      file,
      readFileSync(join(out, file), "utf8"),
    ]),
  );
  return { declarations, deprecated: [], entries };
}

async function check(dir: string, root: string) {
  const path = join(dir, "package.json");
  const manifest = JSON.parse(readFileSync(path, "utf8"));
  const { name, version } = manifest;
  const isStable = (v: string) => !semver.prerelease(v) && semver.major(v) > 0;
  const releases = !isStable(version)
    ? []
    : await registryReleases(readRegistryConfig(process.cwd())).releases(name);
  const stable = releases.filter((r) => isStable(r.version) && semver.lt(r.version, version));
  const previous = stable.at(-1);
  const major = previous && semver.major(previous.version) < semver.major(version);
  const deprecated = new Set(
    stable
      .filter((r) => semver.major(r.version) === semver.major(version) - 1)
      .flatMap((r) => (r.manifest.onyx as { api?: Surface })?.api?.deprecated ?? []),
  );
  const baseline = (previous?.manifest.onyx as { api?: Surface })?.api;
  if (previous && !baseline) throw new Error(`Missing API for ${name} ${previous.version}`);
  const temp = mkdtempSync(join(dir, ".api-"));
  const api = new API({ cwd: temp });
  try {
    const config = join(temp, "tsconfig.json");
    const targets = manifest.exports ?? manifest.types ?? manifest.main ?? "./index.ts";
    const surface = emit(
      dir,
      typeof targets === "string" ? { ".": targets } : targets,
      join(temp, "current"),
    );
    const files = Object.keys(surface.declarations).map((file) => join(temp, "current", file));
    if (baseline) {
      for (const [file, content] of Object.entries(baseline.declarations)) {
        const dest = resolve(temp, "previous", file);
        if (!dest.startsWith(`${join(temp, "previous")}/`) || !dest.endsWith(".d.ts"))
          throw new Error("Invalid declaration path");
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, content);
        files.push(dest);
      }
    }
    if (files.length === 0) {
      files.push(join(temp, "empty.d.ts"));
      writeFileSync(files[0] as string, "export {}");
    }
    writeFileSync(
      config,
      JSON.stringify({ compilerOptions: { module: "preserve", strict: true, types: [] }, files }),
    );
    const initial = await api.updateSnapshot({ openProjects: [config] });
    const sourceProject = initial.getProject(config);
    if (!sourceProject) throw new Error(`Cannot load ${config}`);
    const changed = await prepareComparison(sourceProject, files);
    const snapshot = await api.updateSnapshot({ openProjects: [config], fileChanges: { changed } });
    await initial.dispose();
    const project = snapshot.getProject(config);
    if (!project) throw new Error(`Cannot load ${config}`);
    for (const key of new Set([
      ...Object.keys(surface.entries),
      ...Object.keys(baseline?.entries ?? {}),
    ])) {
      const current = surface.entries[key];
      const prior = baseline?.entries[key];
      const items = current?.endsWith(".d.ts")
        ? await exported(project, join(temp, "current", current))
        : new Map<string, ApiItem>();
      for (const [itemName, item] of items) {
        if (
          (await project.checker.getJsDocTagsOfSymbol(item.symbol)).some(
            (tag) => tag.name === "deprecated",
          )
        )
          surface.deprecated.push(`${key} ${itemName}`);
      }
      if (!prior) continue;
      const before = prior.endsWith(".d.ts")
        ? await exported(project, join(temp, "previous", prior))
        : new Map<string, ApiItem>();
      if (!current && !major) throw new Error(`${name} ${version} removed entry point ${key}`);
      for (const [itemName, old] of before) {
        const next = items.get(itemName);
        const removed =
          !next ||
          (old.runtime && !next.runtime) ||
          (old.symbol.flags & SymbolFlags.Type && !(next.symbol.flags & SymbolFlags.Type));
        if (
          major &&
          (!removed ||
            deprecated.has(`${key} ${itemName}`) ||
            (old.owner && deprecated.has(`${key} ${old.owner}`)))
        )
          continue;
        if (removed)
          throw new Error(
            `${name} ${version} removed ${itemName} from ${key}${major ? " without prior deprecation" : ""}`,
          );
        if (
          old.owner
            ? (await readonlyMember(next)) && !(await readonlyMember(old))
            : !(await compatible(project.checker, old.symbol, next.symbol))
        )
          throw new Error(`${name} ${version} incompatible ${itemName} in ${key}`);
      }
    }
    manifest.onyx = { ...manifest.onyx, api: surface };
    const output = relative(root, path);
    if (output.startsWith("..")) throw new Error("Release target must be in the workspace");
    const staged = join("onyx-api", output);
    mkdirSync(dirname(staged), { recursive: true });
    writeFileSync(staged, `${JSON.stringify(manifest, null, 2)}\n`);
    await snapshot.dispose();
  } finally {
    await api.close();
    rmSync(temp, { recursive: true, force: true });
  }
}

try {
  const [trigger, target] = process.argv.slice(2);
  if (trigger === "package" && target) await check(resolve(target), process.cwd());
  else if ((trigger === "core-candidate" || trigger === "coordinated") && target) {
    const root = trigger === "coordinated" ? process.cwd() : join(import.meta.dir, "..");
    const workspace = await Bun.file(join(root, "package.json")).json();
    for (const dir of Object.values<string>(workspace.onyx.lockstep))
      await check(join(root, dir), root);
  } else
    throw new Error(
      "Usage: release:api package <dir> | core-candidate <version> | coordinated <version>",
    );
} catch (error) {
  console.error("release blocked:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
