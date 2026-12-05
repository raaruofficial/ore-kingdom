// Derive the Mock MWA Wallet's import seed (base58 Ed25519 seed) from
// the kingdom backend's published TEST fixture identity
// (server/kingdom/fixtures/auth-test-identity.json), so the CI wallet
// signs as the seeded demo member u_sess. The fixture key is public
// test material (generated from a published seed phrase; holds no
// funds) — but the derived seed is still never printed: it is written
// only to the output file named in argv[3].
import crypto from "node:crypto";
import fs from "node:fs";

const fixture = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const outPath = process.argv[3];
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function b58(buf) {
  let zeros = 0;
  while (zeros < buf.length && buf[zeros] === 0) zeros++;
  const digits = [0];
  for (const byte of buf) {
    let carry = byte;
    for (let i = 0; i < digits.length; i++) {
      carry += digits[i] << 8;
      digits[i] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry) { digits.push(carry % 58); carry = (carry / 58) | 0; }
  }
  return "1".repeat(zeros) + digits.reverse().map((d) => ALPHABET[d]).join("");
}

const der = Buffer.from(fixture.secretKeyPkcs8Base64, "base64");
const seed = der.subarray(der.length - 32); // PKCS8 Ed25519: seed is the trailing 32 bytes
const priv = crypto.createPrivateKey({ key: der, format: "der", type: "pkcs8" });
const jwk = crypto.createPublicKey(priv).export({ format: "jwk" });
const pubRaw = Buffer.from(jwk.x, "base64url");
const address = b58(pubRaw);
if (address !== fixture.address) {
  console.error(`DERIVE FAIL: derived address ${address} != fixture address ${fixture.address}`);
  process.exit(1);
}
fs.writeFileSync(outPath, b58(seed), { mode: 0o600 });
console.log(`derive ok: seed for fixture wallet ${fixture.address} written to ${outPath} (contents not printed)`);
