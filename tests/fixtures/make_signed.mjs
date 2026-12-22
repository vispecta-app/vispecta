// Makes signed.ifc (#348): 01-Alignment.ifc of the railway sample with two ISO 10303-21 SIGNATURE sections,
// an RSA one and an ECDSA P-256 one (which also covers the first), from throwaway self-signed certificates.
//   node make_signed.mjs ../../public/samples/double-track-railway/01-Alignment.ifc signed.ifc
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const [src, out] = process.argv.slice(2);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sig-'));
const ssl = (...args) => execFileSync('openssl', args, { cwd: dir, stdio: ['ignore', 'pipe', 'inherit'] });
const subj = (cn) => `/CN=${cn}/O=Vispecta test`;
ssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'rsa.key', '-out', 'rsa.crt', '-days', '36500', '-subj', subj('RSA test signer'));
ssl('req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-keyout', 'ec.key', '-out', 'ec.crt', '-days', '36500', '-subj', subj('EC test signer'));

let file = fs.readFileSync(src, 'latin1').trimEnd() + '\n';
for (const k of ['rsa', 'ec']) {
  // the signed text: from ISO-10303-21; up to this SIGNATURE keyword, without control characters
  fs.writeFileSync(path.join(dir, 'content'), file.slice(file.indexOf('ISO-10303-21')).replace(/[\x00-\x1f\x7f]/g, ''), 'latin1');
  const cms = ssl('cms', '-sign', '-binary', '-md', 'sha256', '-in', 'content', '-signer', `${k}.crt`, '-inkey', `${k}.key`, '-outform', 'DER', '-nosmimecap');
  file += `SIGNATURE;\n${cms.toString('base64').match(/.{1,76}/g).join('\n')}\nENDSEC;\n`;
}
fs.writeFileSync(out, file, 'latin1');
fs.rmSync(dir, { recursive: true });
