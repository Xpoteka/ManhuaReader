#!/usr/bin/env node
// App Store signing for ios.yml, through the App Store Connect API.
//
// Xcode's cloud-managed distribution certificate signs the export, but App
// Store Connect has rejected those signatures (ITMS-90035 "Invalid Signature"
// on every binary). So each run makes its own Apple Distribution certificate
// and App Store profile, and revokes both when it is done. Revoking a
// distribution certificate does not affect builds already uploaded.
//
//   node asc-signing.mjs create <csr.pem> <outdir>   writes cert.cer, profile.mobileprovision, state.json
//   node asc-signing.mjs cleanup <outdir>            revokes what create made
//   node asc-signing.mjs revoke-dev <sha1> ...       revokes the development certificates with these
//                                                    SHA-1 fingerprints (the ones Xcode made on this runner)
//
// The archive itself is signed by Xcode's automatic signing, which makes a new
// Apple Development certificate on every fresh runner and never removes it.
// Apple allows only a few, so after a handful of runs signing fails with
// "Your account has reached the maximum number of certificates". The last step
// revokes the ones this runner's keychain holds: a fresh runner has none of its own.
//
// Env: ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_PATH (.p8), BUNDLE_ID
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const API = 'https://api.appstoreconnect.apple.com/v1';
const { ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_PATH, BUNDLE_ID } = process.env;

function token() {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const input = `${b64({ alg: 'ES256', kid: ASC_KEY_ID, typ: 'JWT' })}.${b64({
    iss: ASC_ISSUER_ID, iat: now, exp: now + 15 * 60, aud: 'appstoreconnect-v1',
  })}`;
  const key = createPrivateKey(readFileSync(ASC_KEY_PATH));
  const sig = sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' });
  return `${input}.${sig.toString('base64url')}`;
}

async function api(method, path, body) {
  const res = await fetch(API + path, {
    method,
    headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

async function create(csrPath, outDir) {
  const state = {};
  const save = () => writeFileSync(join(outDir, 'state.json'), JSON.stringify(state, null, 2));

  const ids = await api('GET', `/bundleIds?filter[identifier]=${encodeURIComponent(BUNDLE_ID)}&limit=200`);
  const bundle = ids.data.find((b) => b.attributes.identifier === BUNDLE_ID);
  if (!bundle) throw new Error(`No App ID ${BUNDLE_ID} in this team`);

  const cert = await api('POST', '/certificates', {
    data: { type: 'certificates', attributes: { certificateType: 'DISTRIBUTION', csrContent: readFileSync(csrPath, 'utf8') } },
  });
  state.certificateId = cert.data.id;
  save();
  writeFileSync(join(outDir, 'cert.cer'), Buffer.from(cert.data.attributes.certificateContent, 'base64'));

  const name = `ManhuaReader CI ${process.env.GITHUB_RUN_ID || Date.now()}`;
  const profile = await api('POST', '/profiles', {
    data: {
      type: 'profiles',
      attributes: { name, profileType: 'IOS_APP_STORE' },
      relationships: {
        bundleId: { data: { type: 'bundleIds', id: bundle.id } },
        certificates: { data: [{ type: 'certificates', id: cert.data.id }] },
      },
    },
  });
  state.profileId = profile.data.id;
  state.profileName = name;
  state.profileUuid = profile.data.attributes.uuid;
  save();
  writeFileSync(join(outDir, 'profile.mobileprovision'), Buffer.from(profile.data.attributes.profileContent, 'base64'));
  console.log(`Created certificate ${state.certificateId} and profile "${name}" (${state.profileUuid})`);
}

async function cleanup(outDir) {
  const file = join(outDir, 'state.json');
  if (!existsSync(file)) return console.log('Nothing to clean up');
  const state = JSON.parse(readFileSync(file, 'utf8'));
  for (const [kind, id] of [['profiles', state.profileId], ['certificates', state.certificateId]]) {
    if (!id) continue;
    try {
      await api('DELETE', `/${kind}/${id}`);
      console.log(`Deleted ${kind} ${id}`);
    } catch (e) {
      console.log(`::warning::Could not delete ${kind} ${id}: ${e.message}`);
    }
  }
}

async function revokeDev(fingerprints) {
  const want = new Set(fingerprints.map((f) => f.toLowerCase()));
  if (!want.size) return console.log('No development certificates on this runner');
  const list = await api('GET', '/certificates?filter[certificateType]=DEVELOPMENT,IOS_DEVELOPMENT&limit=200');
  for (const c of list.data) {
    const sha1 = createHash('sha1').update(Buffer.from(c.attributes.certificateContent, 'base64')).digest('hex');
    if (!want.has(sha1)) continue;
    try {
      await api('DELETE', `/certificates/${c.id}`);
      console.log(`Revoked development certificate ${c.id} (${c.attributes.name})`);
    } catch (e) {
      console.log(`::warning::Could not revoke development certificate ${c.id}: ${e.message}`);
    }
  }
}

const [cmd, ...args] = process.argv.slice(2);
try {
  if (cmd === 'create') await create(...args);
  else if (cmd === 'cleanup') await cleanup(...args);
  else if (cmd === 'revoke-dev') await revokeDev(args);
  else throw new Error('usage: asc-signing.mjs create <csr.pem> <outdir> | cleanup <outdir> | revoke-dev <sha1>...');
} catch (e) {
  console.error(`::error::${e.message}`);
  process.exit(1);
}
