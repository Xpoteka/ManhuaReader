// Prints "changed=true" or "changed=false" for $GITHUB_OUTPUT: whether this pull request
// changes anything the iOS build depends on, beyond the version number that every release bumps.
// Usage: node .github/scripts/native-changed.js <base-sha>   (HEAD is the pull request's merge commit)
const { execFileSync } = require('node:child_process');

const base = process.argv[2];
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 << 20 });
const show = (rev, file) => {
  try { return JSON.parse(git('show', `${rev}:${file}`)); } catch { return null; }
};

// Version fields that change on every release and don't affect the native build
const strip = {
  'package.json': (j) => { delete j.version; },
  'package-lock.json': (j) => { delete j.version; if (j.packages?.['']) delete j.packages[''].version; },
  'app.json': (j) => {
    delete j.expo?.version;
    delete j.expo?.ios?.buildNumber;
    delete j.expo?.android?.versionCode;
  },
};

const changed = git('diff', '--name-only', base, 'HEAD').split('\n').filter(Boolean);
const reasons = [];
for (const file of changed) {
  if (file === '.github/workflows/ios.yml' || file === '.github/scripts/native-changed.js') { reasons.push(file); continue; }
  if (!strip[file]) continue;
  const [a, b] = [show(base, file), show('HEAD', file)];
  if (!a || !b) { reasons.push(file); continue; }
  strip[file](a); strip[file](b);
  if (JSON.stringify(a) !== JSON.stringify(b)) reasons.push(file);
}
console.error(reasons.length ? `Native-relevant changes: ${reasons.join(', ')}` : 'Only version numbers changed.');
console.log(`changed=${reasons.length > 0}`);
