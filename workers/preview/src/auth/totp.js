const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEP_SECONDS = 30;
const DIGITS = 6;

function decodeBase32(value) {
  if (typeof value !== "string") throw new TypeError("invalid_totp_secret");
  const input = value.toUpperCase().replace(/=+$/g, "").replace(/\\s/g, "");
  if (!/^[A-Z2-7]{32,128}$/.test(input)) throw new TypeError("invalid_totp_secret");
  let bits = 0, acc = 0; const out = [];
  for (const char of input) {
    acc = (acc << 5) | ALPHABET.indexOf(char); bits += 5;
    if (bits >= 8) { out.push((acc >>> (bits - 8)) & 255); bits -= 8; }
  }
  return new Uint8Array(out);
}
function encodeBase32(bytes) {
  let bits = 0, acc = 0, out = "";
  for (const byte of bytes) {
    acc = (acc << 8) | byte; bits += 8;
    while (bits >= 5) { out += ALPHABET[(acc >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits) out += ALPHABET[(acc << (5 - bits)) & 31];
  return out;
}
function equal(a,b) {
  if (a.length !== b.length) return false;
  let diff=0; for(let i=0;i<a.length;i++) diff |= a.charCodeAt(i)^b.charCodeAt(i);
  return diff===0;
}
async function codeAt(secret,counter) {
  if(!Number.isSafeInteger(counter)||counter<0) throw new TypeError("invalid_totp_counter");
  const key=await crypto.subtle.importKey("raw",decodeBase32(secret),{name:"HMAC",hash:"SHA-1"},false,["sign"]);
  const msg=new Uint8Array(8); let n=counter;
  for(let i=7;i>=0;i--){msg[i]=n&255;n=Math.floor(n/256);}
  const mac=new Uint8Array(await crypto.subtle.sign("HMAC",key,msg));
  const offset=mac[mac.length-1]&15;
  const bin=((mac[offset]&127)<<24)|((mac[offset+1]&255)<<16)|((mac[offset+2]&255)<<8)|(mac[offset+3]&255);
  return String(bin%10**DIGITS).padStart(DIGITS,"0");
}
export function generateTotpSecret() {
  return encodeBase32(crypto.getRandomValues(new Uint8Array(20)));
}
export function createTotpProvisioningUri(secret,account,issuer="RiRi AI") {
  decodeBase32(secret);
  if(typeof account!=="string"||!account.trim()||typeof issuer!=="string"||!issuer.trim()) throw new TypeError("invalid_totp_account");
  const label=encodeURIComponent(issuer)+":"+encodeURIComponent(account);
  const query=new URLSearchParams({secret,issuer,algorithm:"SHA1",digits:"6",period:"30"});
  return "otpauth://totp/"+label+"?"+query.toString();
}
export async function generateTotpCode(secret,nowMs=Date.now()) {
  if(!Number.isFinite(nowMs)||nowMs<0) throw new TypeError("invalid_totp_time");
  return codeAt(secret,Math.floor(nowMs/1000/STEP_SECONDS));
}
export async function verifyTotp(ownerId,secret,code,repository,nowMs=Date.now()) {
  if(typeof ownerId!=="string"||!ownerId.trim()||typeof code!=="string"||!/^\\d{6}$/.test(code)||
     !repository||typeof repository.consumeCounter!=="function"||!Number.isFinite(nowMs)||nowMs<0) return false;
  const current=Math.floor(nowMs/1000/STEP_SECONDS);
  for(const counter of [current+1,current,current-1]) {
    if(counter<0) continue;
    if(equal(await codeAt(secret,counter),code)) return repository.consumeCounter(ownerId,counter);
  }
  return false;
}
