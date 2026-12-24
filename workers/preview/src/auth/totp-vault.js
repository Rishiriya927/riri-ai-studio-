const PREFIX="v1";
const IV_BYTES=12;
function bytesToBase64Url(bytes){let s="";for(const b of bytes)s+=String.fromCharCode(b);return btoa(s).split("+").join("-").split("/").join("_").replace(/=+$/g,"");}
function base64UrlToBytes(value){if(typeof value!=="string"||!/^[A-Za-z0-9_-]+$/.test(value))throw new TypeError("invalid_totp_envelope");const s=atob(value.replace(/-/g,"+").replace(/_/g,"/")+"=".repeat((4-value.length%4)%4));return Uint8Array.from(s,c=>c.charCodeAt(0));}
export async function importTotpEncryptionKey(raw) {
  if(!(raw instanceof Uint8Array)||raw.byteLength!==32) throw new TypeError("totp_key_must_be_32_bytes");
  return crypto.subtle.importKey("raw",raw,{name:"AES-GCM"},false,["encrypt","decrypt"]);
}
export async function encryptTotpSecret(ownerId,secret,key) {
  if(typeof ownerId!=="string"||!ownerId.trim()||typeof secret!=="string"||!/^[A-Z2-7]{32,128}$/.test(secret)) throw new TypeError("invalid_totp_secret");
  const iv=crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const aad=new TextEncoder().encode("riri6:totp:"+ownerId.trim());
  const cipher=await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:aad,tagLength:128},key,new TextEncoder().encode(secret));
  return PREFIX+"."+bytesToBase64Url(iv)+"."+bytesToBase64Url(new Uint8Array(cipher));
}
export async function decryptTotpSecret(ownerId,envelope,key) {
  if(typeof ownerId!=="string"||!ownerId.trim()||typeof envelope!=="string"||envelope.length>1024) throw new TypeError("invalid_totp_envelope");
  const parts=envelope.split(".");
  if(parts.length!==3||parts[0]!==PREFIX) throw new TypeError("invalid_totp_envelope");
  const iv=base64UrlToBytes(parts[1]), cipher=base64UrlToBytes(parts[2]);
  if(iv.length!==IV_BYTES||cipher.length<16||cipher.length>256) throw new TypeError("invalid_totp_envelope");
  const aad=new TextEncoder().encode("riri6:totp:"+ownerId.trim());
  const plain=await crypto.subtle.decrypt({name:"AES-GCM",iv,additionalData:aad,tagLength:128},key,cipher);
  const secret=new TextDecoder("utf-8",{fatal:true}).decode(plain);
  if(!/^[A-Z2-7]{32,128}$/.test(secret)) throw new TypeError("invalid_totp_secret");
  return secret;
}
