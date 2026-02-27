const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const pkgPath = path.resolve(__dirname, "..", "package.json");
const lockPath = path.resolve(__dirname, "..", "package-lock.json");
const outDir = path.resolve(__dirname, "..", "artifacts", "vsix");

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function writeJson(filePath, value, fallbackIndent = "  ") {
  let indent = fallbackIndent;
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const match = raw.match(/\n([ \t]+)"/);
    if (match?.[1]) indent = match[1];
  } catch {
    // use fallback
  }
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, indent)}\n`, "utf8");
}

function bumpPatch(version) {
  const match = String(version).trim().match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!match) {
    throw new Error(`Unsupported semver for auto-bump: ${version}`);
  }
  const major = Number.parseInt(match[1], 10);
  const minor = Number.parseInt(match[2], 10);
  const patch = Number.parseInt(match[3], 10) + 1;
  return `${major}.${minor}.${patch}`;
}

const pkg = readJson(pkgPath);
const previousVersion = pkg.version;
const nextVersion = bumpPatch(previousVersion);
pkg.version = nextVersion;
writeJson(pkgPath, pkg, "  ");

if (fs.existsSync(lockPath)) {
  const lock = readJson(lockPath);
  lock.version = nextVersion;
  if (lock.packages && lock.packages[""]) {
    lock.packages[""].version = nextVersion;
  }
  writeJson(lockPath, lock, "  ");
}

console.log(`Version bumped: ${previousVersion} -> ${nextVersion}`);

const outFile = path.join(outDir, `${pkg.name}-${nextVersion}.vsix`);

fs.mkdirSync(outDir, { recursive: true });

const command = `npx @vscode/vsce package --out "${outFile}"`;
const result = spawnSync(command, {
  stdio: "inherit",
  shell: true,
});

if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}

process.exit(result.status ?? 1);
