/* Build the band's recordings: shared/band-pack/<version>/.
 *
 *   node music/dev/build-band-pack.js <folder with bank.json, manifest.json, CREDITS.txt, RELEASE.txt> <out folder>
 *
 * bank.json holds every recording as base64, 24 kHz mono, two 12-bit codes in three
 * bytes. Those bytes are copied as they are, never decoded, so what ships is the exact
 * bank that was checked. manifest.json is the allowlist AND the paper trail: source,
 * license and sha256 per recording. A recording without an entry, with other bytes, or
 * under a license outside FREE stops the build.
 * test/band-pack.test.js checks the shipped folder the same way.
 */
'use strict';
var fs = require('fs'), path = require('path'), crypto = require('crypto');
var FREE = ['CC0-1.0', 'CC-BY-3.0', 'MIT'];
function sha(b) { return crypto.createHash('sha256').update(b).digest('hex'); }

function build(bank, manifest) {
  var parts = [], keys = [];
  var names = Object.keys(bank).sort();
  if (names.join() !== Object.keys(manifest).sort().join()) throw new Error('the bank and its manifest list different recordings');
  names.forEach(function (k) {
    var b = Buffer.from(bank[k], 'base64'), m = manifest[k];
    if (FREE.indexOf(m.license) < 0) throw new Error(k + ': license ' + m.license + ' is not on the list');
    if (sha(b) !== m.sha256) throw new Error(k + ': not the recording the manifest describes');
    parts.push(b); keys.push([k, b.length * 2 / 3]);
  });
  var bin = Buffer.concat(parts);
  return { bin: bin, index: { bytes: bin.length, sha256: sha(bin), keys: keys } };
}
module.exports = { build: build, sha: sha, FREE: FREE };
if (require.main === module) {
  var from = process.argv[2], to = process.argv[3];
  var json = function (f) { return JSON.parse(fs.readFileSync(path.join(from, f), 'utf8')); };
  var r = build(json('bank.json'), json('manifest.json'));
  fs.mkdirSync(to, { recursive: true });
  fs.writeFileSync(path.join(to, 'samples.bin'), r.bin);
  fs.writeFileSync(path.join(to, 'index.json'), JSON.stringify(r.index) + '\n');
  ['manifest.json', 'CREDITS.txt', 'RELEASE.txt'].forEach(function (f) { fs.copyFileSync(path.join(from, f), path.join(to, f)); });
  console.log(r.index.keys.length + ' recordings, ' + r.bin.length + ' bytes, ' + r.index.sha256 + '\nSet BANK in shared/band-pack.js to that sha256.');
}
