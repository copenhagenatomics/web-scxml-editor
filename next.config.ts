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

const version = resolveAppVersion();
// URL prefix the static export is served under, when not the site root. The release
// workflow, deploy.ps1 and deploy-plots.ps1 set /scxml-editor, where both LoopControl and
// Plots serve it; `npm run dev` and a plain `npm run build` leave it unset.
const basePath = process.env.SCXML_EDITOR_BASE_PATH || undefined;

// Machine-readable identity of this build, exported as /build-info.json. Plots' fetch
// script requires `runtimeConfig`: it says this build obeys config.json
// (src/lib/runtime-config.ts). An older build would ignore that file and stay editable.
// Written into public/ (git-ignored) because Next copies public/ into the export;
// regenerated on every build and dev start.
mkdirSync("public", { recursive: true });
writeFileSync(
  "public/build-info.json",
  `${JSON.stringify(
    { version, runtimeConfig: true, commit: resolveCommit() },
    null,
    2
  )}\n`
);

const nextConfig: NextConfig = {
  output: "export",
  basePath,
  env: {
    NEXT_PUBLIC_APP_VERSION: version,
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
