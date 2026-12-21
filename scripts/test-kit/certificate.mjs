/**
 * certificate.mjs — a made-up Google: a key pair made for this run, the
 * certificate that goes with it, and sign-in tokens signed with it. It lets
 * the tests send the API good, forged and expired tokens. Node can make keys
 * but not certificates, so the few bytes around the key are written here.
 */
import { generateKeyPairSync, sign } from 'node:crypto';

const part = (tag, ...content) => {
  const body = Buffer.concat(content);
  const size = body.length < 128 ? [body.length] : [0x82, body.length >> 8, body.length & 255];
  return Buffer.concat([Buffer.from([tag, ...size]), body]);
};
const SHA256_RSA = part(0x30, Buffer.from('06092a864886f70d01010b0500', 'hex'));
const name = part(0x30, part(0x31, part(0x30, Buffer.from('0603550403', 'hex'), part(0x0c, Buffer.from('tests')))));
const day = (offset) => part(0x17, Buffer.from(`${new Date(Date.now() + offset * 864e5).toISOString().replace(/[-:T]/g, '').slice(2, 14)}Z`));

export function makeSigner(kid) {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const facts = part(0x30, part(0xa0, part(0x02, Buffer.from([2]))), part(0x02, Buffer.from([1])), SHA256_RSA, name,
    part(0x30, day(-1), day(30)), name, publicKey.export({ type: 'spki', format: 'der' }));
  const whole = part(0x30, facts, SHA256_RSA, part(0x03, Buffer.from([0]), sign('sha256', facts, privateKey)));
  const encode = (data) => Buffer.from(JSON.stringify(data)).toString('base64url');
  return {
    kid,
    certificate: `-----BEGIN CERTIFICATE-----\n${whole.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`,
    token(claims) {
      const text = `${encode({ alg: 'RS256', kid, typ: 'JWT' })}.${encode(claims)}`;
      return `${text}.${sign('sha256', Buffer.from(text), privateKey).toString('base64url')}`;
    },
  };
}
