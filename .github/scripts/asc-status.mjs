#!/usr/bin/env node
// What TestFlight has: the newest builds of the app, the state of each, and
// which tester groups get them. For "the build uploaded, so why can't I
// install it?". Read-only.
//
//   node asc-status.mjs [how many builds, default 8]
//
// The log of a public repository is public, so this prints no names or
// addresses of testers, only how many there are.
//
// Env: ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_PATH (.p8), BUNDLE_ID
import { api } from './asc-api.mjs';

const { BUNDLE_ID } = process.env;
const count = Math.min(Number(process.argv[2]) || 8, 50);

// A question that fails (a key without the right, a field Apple renamed) must not hide the rest.
async function ask(what, path) {
  try {
    return await api('GET', path);
  } catch (e) {
    console.log(`::warning::${what}: ${e.message.slice(0, 300)}`);
    return null;
  }
}

const when = (iso) => (iso ? new Date(iso).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : '?');

const apps = await api('GET', `/apps?filter[bundleId]=${encodeURIComponent(BUNDLE_ID)}&limit=200`);
const app = apps.data.find((a) => a.attributes.bundleId === BUNDLE_ID);
if (!app) {
  console.log(`::error::No app with the bundle ID ${BUNDLE_ID} in App Store Connect`);
  process.exit(1);
}
console.log(`App: ${app.attributes.name} (${BUNDLE_ID})\n`);

// Tester groups, and the builds each one offers
const groups = (await ask('tester groups', `/betaGroups?filter[app]=${app.id}&limit=50`))?.data ?? [];
const inGroups = new Map(); // build id -> group names
console.log(groups.length ? 'Tester groups:' : '::warning::No tester group: nobody is offered any build. Create one under TestFlight > Internal Testing.');
for (const g of groups) {
  const a = g.attributes;
  const testers = await ask(`testers of ${a.name}`, `/betaGroups/${g.id}/betaTesters?limit=1`);
  const builds = (await ask(`builds of ${a.name}`, `/betaGroups/${g.id}/relationships/builds?limit=200`))?.data ?? [];
  for (const b of builds) inGroups.set(b.id, [...(inGroups.get(b.id) ?? []), a.name]);
  console.log(
    `  ${a.name}: ${a.isInternalGroup ? 'internal' : 'external'}, ` +
      `${a.hasAccessToAllBuilds ? 'gets every build by itself' : 'gets only builds added by hand'}, ` +
      `${testers?.meta?.paging?.total ?? '?'} tester(s), ${builds.length} build(s)`,
  );
}

const list = await api(
  'GET',
  `/builds?filter[app]=${app.id}&sort=-uploadedDate&limit=${count}&include=buildBetaDetail,preReleaseVersion`,
);
const included = new Map((list.included ?? []).map((i) => [`${i.type}/${i.id}`, i]));
const rel = (b, name) => {
  const r = b.relationships?.[name]?.data;
  return r ? included.get(`${r.type}/${r.id}`) : undefined;
};

console.log(`\nNewest ${list.data.length} builds:`);
let problems = 0;
for (const b of list.data) {
  const a = b.attributes;
  const version = rel(b, 'preReleaseVersion')?.attributes?.version ?? '?';
  const beta = rel(b, 'buildBetaDetail')?.attributes ?? {};
  const names = inGroups.get(b.id) ?? [];
  const notes = [];
  if (a.processingState !== 'VALID') notes.push(`Apple's processing: ${a.processingState}`);
  if (a.expired) notes.push('expired');
  if (a.usesNonExemptEncryption == null) notes.push('export compliance not answered');
  if (beta.internalBuildState && !['READY_FOR_BETA_TESTING', 'IN_BETA_TESTING'].includes(beta.internalBuildState))
    notes.push(`not offered to internal testers: ${beta.internalBuildState}`);
  if (groups.length && !names.length) notes.push('in no tester group');
  if (notes.length && b === list.data[0]) problems += 1;
  console.log(
    `  ${version} (${a.version})  uploaded ${when(a.uploadedDate)}  processing ${a.processingState}  ` +
      `internal ${beta.internalBuildState ?? '?'}  external ${beta.externalBuildState ?? '?'}  ` +
      `encryption ${a.usesNonExemptEncryption ?? 'unanswered'}  iOS ${a.minOsVersion ?? '?'}+  ` +
      `expires ${when(a.expirationDate)}  groups: ${names.join(', ') || 'none'}` +
      (notes.length ? `\n      ! ${notes.join('; ')}` : ''),
  );
}
if (problems) console.log('\n::warning::The newest build cannot be installed yet: see the line marked with "!" above.');
else if (list.data.length) console.log('\nThe newest build is ready to install in the TestFlight app.');
