// Upload a packed tarball to an existing GitHub Release as a release asset.
//
// Usage:  node tools/upload-asset.mjs <owner/repo> <tag> <file> [assetName]
// Needs:  $DSH_HOME/.dsh-gitdeck/auth.json with { "token": "<github token>" }
//
// Do NOT send a hand-built multipart body here: behind some proxies the
// multipart Content-Type does not survive, GitHub then stores the whole
// multipart envelope as the asset bytes (release shows a file starting with
// "--"). A raw body plus "?name=" is accepted and stores the bytes verbatim,
// so we always send the raw file and verify by reading it back.
import fs from 'node:fs';
import crypto from 'node:crypto';

const [repo, tag, file, assetName = file.split(/[\\/]/).pop()] = process.argv.slice(2);
if (!repo || !tag || !file) {
  console.error('usage: node tools/upload-asset.mjs <owner/repo> <tag> <file> [assetName]');
  process.exit(2);
}

const home = process.env.DSH_HOME;
if (!home) throw new Error('DSH_HOME is not set');
const token = JSON.parse(fs.readFileSync(`${home}/.dsh-gitdeck/auth.json`, 'utf8')).token;
const headers = { authorization: `Bearer ${token}`, 'user-agent': 'dsh-session-files-release', accept: 'application/vnd.github+json' };

const bytes = fs.readFileSync(file);
const sha = crypto.createHash('sha256').update(bytes).digest('hex');
const release = await (await fetch(`https://api.github.com/repos/${repo}/releases/tags/${tag}`, { headers })).json();
if (!release.id) throw new Error(`release ${tag} not found: ${JSON.stringify(release).slice(0, 200)}`);

for (const asset of release.assets ?? []) {
  if (asset.name === assetName) {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases/assets/${asset.id}`, { method: 'DELETE', headers });
    console.log(`delete ${asset.name} (${asset.id}) -> ${res.status}`);
  }
}

const upload = await fetch(`https://uploads.github.com/repos/${repo}/releases/${release.id}/assets?name=${assetName}`, {
  method: 'POST',
  headers: { ...headers, 'content-type': 'application/gzip', 'content-length': String(bytes.length) },
  body: bytes,
});
const asset = await upload.json();
console.log(`upload ${upload.status} ${asset.name} ${asset.size} -> ${asset.browser_download_url ?? asset.message}`);

const check = Buffer.from(await (await fetch(`${asset.browser_download_url}?verify=${Date.now()}`, { redirect: 'follow' })).arrayBuffer());
const same = crypto.createHash('sha256').update(check).digest('hex') === sha;
console.log(`verify ${check.length} bytes ${check.subarray(0, 4).toString('hex')} ${same ? 'HASH-MATCH' : 'HASH-DIFF'}`);
if (!same) process.exitCode = 1;
