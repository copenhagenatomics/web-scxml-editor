import type { NextConfig } from "next";
import { execSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

/**
 * Release version this build comes from, fixed at build time.
 * - Release builds (CI) pass the tag via NEXT_PUBLIC_APP_VERSION, e.g. v0.4.0 or v0.4.0-p.
 * - Local builds use the nearest release tag on the branch (`git describe --tags --abbrev=0`), e.g. v0.3.9.
 * - Without git, falls back to the package.json version.
 */
function resolveAppVersion(): string {
  if (process.env.NEXT_PUBLIC_APP_VERSION) return process.env.NEXT_PUBLIC_APP_VERSION;
  try {
    return execSync("git describe --tags --abbrev=0", { stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
  } catch {
    const pkg = JSON.parse(readFileSync("./package.json", "utf8")) as { version: string };
    return `v${pkg.version}`;
  }
}

function resolveCommit(): string | null {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA;
  try {
    return execSync("git rev-parse HEAD", { stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
  } catch {
    return null;
  }
}

// Same check as isReadOnlyBuild() (src/lib/read-only.ts), read here at build time.
const readOnly = process.env.NEXT_PUBLIC_SCXML_READ_ONLY === "true";
const version = resolveAppVersion();
// The read-only viewer (Plots) and the editor (LoopControl) are built from the same
// release, so they share `version`. The label shown in the toolbar tells them apart:
// v0.4.4-p for the editor, v0.4.4-p-r for the viewer.
const label = readOnly ? `${version}-r` : version;

// Machine-readable identity of this build, exported as /build-info.json. Plots'
// fetch script checks it (variant, readOnly, version) before shipping a viewer, so
// an editor build can't be pinned there by mistake. Written into public/ (git-ignored)
// because Next copies public/ into the export; regenerated on every build and dev start.
mkdirSync("public", { recursive: true });
writeFileSync(
  "public/build-info.json",
  `${JSON.stringify(
    { version, label, variant: readOnly ? "viewer" : "editor", readOnly, commit: resolveCommit() },
    null,
    2
  )}\n`
);

const nextConfig: NextConfig = {
  output: "export",
  // URL prefix the static export is served under, when not the site root. Set for
  // the read-only viewer build (`/scxml-editor`, inside Plots) by the release
  // workflow and deploy-plots.ps1; unset for every other build, which keeps
  // today's root-relative `/_next/...` asset paths.
  basePath: process.env.SCXML_EDITOR_BASE_PATH || undefined,
  env: {
    NEXT_PUBLIC_APP_VERSION: label,
  },
  webpack: (config, { isServer }) => {
    if (!isServer) {
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        path: false,
        crypto: false,
      };
    }
    return config;
  },
};

export default nextConfig;
