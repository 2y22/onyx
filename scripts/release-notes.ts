import { isMigration } from "../packages/compiler/src/release-notes.ts";

export function checkNotes(name: string, notes: unknown) {
  if (!Array.isArray(notes) || !notes.every(isMigration))
    throw new Error(`${name} needs onyx.breakingChanges, a list of change and migration pairs.`);
}

if (import.meta.main) {
  const cwd = process.argv[2];
  if (!cwd) throw new Error("Pass the directory of staged release manifests.");
  const files = [...new Bun.Glob("**/package.json").scanSync({ cwd, absolute: true })];
  if (!files.length) throw new Error("No staged release manifests.");
  for (const file of files) {
    const manifest = await Bun.file(file).json();
    checkNotes(manifest.name, manifest.onyx?.breakingChanges);
  }
}
