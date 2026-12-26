// Looks inside the installer in release/ before it's shared: no .env, keys, databases or personal data.
// It unpacks the installer itself (without running it), so this is what people would really get.
// Never prints a key, only which file it was found in.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { parseEnv } from 'node:util';

const root = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
const { version } = require('../package.json');
const installer = path.join(root, 'release', `AwakeN-Setup-${version}.exe`);
// 7-Zip comes with electron-builder.
const vendor = path.join(path.dirname(require.resolve('electron-winstaller/package.json')), 'vendor');

const problems = [];
const temp = mkdtempSync(path.join(os.tmpdir(), 'awaken-package-'));
const sevenZip = path.join(temp, '7z.exe');

function unpack(archive, name) {
  const target = path.join(temp, name);
  const result = spawnSync(sevenZip, ['x', archive, `-o${target}`, '-y'], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`Couldn't unpack ${path.basename(archive)}: ${result.stderr || result.stdout}`);
  return target;
}

const filesIn = (folder) =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));

/** The files listed inside app.asar. Its header is JSON: length at byte 12, text from byte 16. */
function filesInAsar(file) {
  const data = readFileSync(file);
  const header = JSON.parse(data.toString('utf8', 16, 16 + data.readUInt32LE(12)));
  const walk = (node, at) =>
    Object.entries(node.files ?? {}).flatMap(([name, child]) =>
      child.files ? walk(child, `${at}${name}/`) : [`${at}${name}`],
    );
  return walk(header, '');
}

/** What must not be anywhere in the bytes. Values are never printed. */
function forbiddenText() {
  const texts = [['the home folder path', os.homedir()], ['the home folder path', os.homedir().replaceAll('\\', '/')]];
  const email = spawnSync('git', ['config', 'user.email'], { cwd: root, encoding: 'utf8' }).stdout?.trim();
  if (email) texts.push(['the git email', email]);
  const envFile = path.join(root, '.env');
  const env = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {};
  for (const [name, value] of Object.entries(env)) if (value.trim().length >= 8) texts.push([name, value.trim()]);
  console.log(`  Comparing with ${Object.keys(env).length} values from .env, the git email and the home folder path.`);
  return texts.flatMap(([name, text]) => [
    { name, bytes: Buffer.from(text, 'utf8') },
    { name, bytes: Buffer.from(text, 'utf16le') },
  ]);
}

const BAD_NAME = /(^|\/)(\.env[^/]*|\.git|\.claude|CLAUDE\.md|google-account\.bin|[^/]*\.(db|db-wal|db-shm|sqlite3?|log|map|pem|pfx|key))(\/|$)/i;
const KEY_PATTERNS = [
  ['a Google client secret', /GOCSPX-[\w-]{20,}/],
  ['a Google client ID', /\d{6,}-[a-z0-9]{20,}\.apps\.googleusercontent\.com/],
  ['a Google token', /\b(ya29\.|1\/\/0)[\w-]{30,}/],
];

try {
  // It only finds its DLL under the plain name.
  for (const type of ['exe', 'dll']) copyFileSync(path.join(vendor, `7z-x64.${type}`), path.join(temp, `7z.${type}`));
  const outer = unpack(installer, 'installer');
  const packed = filesIn(outer).find((file) => /app-64\.7z$/i.test(file));
  if (!packed) throw new Error('The app wasn’t found inside the installer');
  const app = unpack(packed, 'app');
  const appFiles = filesIn(app);
  const asar = path.join(app, 'resources', 'app.asar');
  const asarFiles = filesInAsar(asar);

  const names = [...appFiles.map((file) => path.relative(app, file).replaceAll('\\', '/')), ...asarFiles.map((f) => `app.asar/${f}`)];
  for (const name of names) if (BAD_NAME.test(name)) problems.push(`Shouldn't be there: ${name}`);
  for (const name of asarFiles) {
    if (!/^(out|node_modules)\/|^package\.json$/.test(name)) problems.push(`Not expected in app.asar: ${name}`);
  }

  const forbidden = forbiddenText();
  for (const file of [installer, ...filesIn(outer), ...appFiles]) {
    const data = readFileSync(file);
    const name = path.relative(temp, file).startsWith('..') ? path.basename(file) : path.relative(temp, file);
    for (const { name: what, bytes } of forbidden) if (data.includes(bytes)) problems.push(`${what} is in ${name}`);
    // Electron's own files are too big for this and don't change; ours are in resources.
    if (file.startsWith(path.join(app, 'resources'))) {
      const text = data.toString('latin1');
      for (const [what, pattern] of KEY_PATTERNS) if (pattern.test(text)) problems.push(`${what} is in ${name}`);
    }
    if (data.subarray(0, 15).toString() === 'SQLite format 3') problems.push(`A database: ${name}`);
  }

  const outside = asarFiles.filter((name) => !name.startsWith('node_modules/'));
  const packages = new Set(asarFiles.filter((n) => n.startsWith('node_modules/')).map((n) => n.match(/^node_modules\/((?:@[^/]+\/)?[^/]+)/)[1]));
  console.log(`  ${appFiles.length} files, and ${asarFiles.length} inside app.asar.`);
  console.log(`  Ours: ${outside.join(', ')}`);
  console.log(`  Packages: ${[...packages].join(', ')}`);
  console.log(`  ${installer}: ${(statSync(installer).size / 1e6).toFixed(1)} MB`);
} catch (error) {
  problems.push(error.message);
} finally {
  rmSync(temp, { recursive: true, force: true });
}

if (problems.length > 0) {
  console.error(`\nDON'T SHARE THIS INSTALLER:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  process.exit(1);
}
console.log('  ok  No .env, keys, databases or personal data inside.');
