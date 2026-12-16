// Stable diagnostic codes of `onyx check` and `onyx build`. Every code is listed, with its
// meaning, in docs/diagnostics.md. Append new codes; never renumber, reuse or remove one.
// ONYX20xx: the toolchain and package compatibility (spec #185).
export const DiagnosticCode = {
  /** The Application's package.json is missing or is not valid JSON. */
  UnreadableManifest: "ONYX2000",
  /** Core, the compiler or the CLI is pinned to a range or other spec, not an exact version. */
  InexactPin: "ONYX2001",
  /** Core, the compiler and the CLI are pinned exactly, but not to one version. */
  PinsDisagree: "ONYX2002",
  /** The installed Core, compiler and CLI are not one version (stale tools). */
  StaleTools: "ONYX2003",
  /** The installed version differs from the manifest's exact pin. */
  InstallDiffersFromPin: "ONYX2004",
  /** The manifest declares no dependency on Core, the compiler or the CLI. */
  MissingPin: "ONYX2005",
  /** The manifest pins Core, the compiler or the CLI, but it is not installed. */
  NotInstalled: "ONYX2006",
  /** A CLI from outside the project, at a version other than the project's pin, refuses to check. */
  ForeignCli: "ONYX2007",
  /** More than one physical copy of Core is installed, even at one version. */
  DuplicateCore: "ONYX2008",
  /** An Onyx package depends on Core but declares no Core range in its peerDependencies. */
  MissingCoreRange: "ONYX2009",
  /** An Onyx package's Core range is not a semver range with an upper bound. */
  UnboundedCoreRange: "ONYX2010",
  /** The installed Core is outside an Onyx package's Core range. */
  CoreOutOfRange: "ONYX2011",
  /** Two Onyx packages declare Core ranges that don't overlap, so no one Core satisfies both. */
  CoreRangeConflict: "ONYX2012",
  /** An Onyx package's required dependency is not installed. */
  MissingRequiredDependency: "ONYX2013",
  /** An installed Onyx dependency is outside the range the depending Onyx package declares. */
  DependencyOutOfRange: "ONYX2014",
  /** The Application's Prerelease Consent is not a list of package names. */
  InvalidPrereleaseConsent: "ONYX2015",
  /** An evidence file, or some of its records, can't be read; what it describes counts as untested. */
  UnreadableEvidence: "ONYX2016",
  NarrowedCoreRange: "ONYX2017",
  ConformanceFailed: "ONYX2018",
  UpgradeFailed: "ONYX2019",
  StaleStarter: "ONYX2030",
  StarterOffline: "ONYX2031",
  StarterSnapshotUnavailable: "ONYX2032",
  StarterDestination: "ONYX2033",
} as const;

export type DiagnosticCode = (typeof DiagnosticCode)[keyof typeof DiagnosticCode];
