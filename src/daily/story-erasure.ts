import { canWrite, removeStored, setStored, write } from '../core/cleared';
import { req, type IdbLink } from './idb-link';
import { uid } from './store';
import type { Mirror } from './story-draft';

const rounds = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];
const rotate = (x: number, n: number) => x >>> n | x << (32 - n);

function sha256(raw: string) {
  const bytes = new TextEncoder().encode(JSON.stringify(raw));
  const data = new DataView(new ArrayBuffer(Math.ceil((bytes.length + 9) / 64) * 64));
  new Uint8Array(data.buffer).set(bytes);
  data.setUint8(bytes.length, 128);
  data.setUint32(data.byteLength - 4, bytes.length * 8);
  const hash = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const w = new Uint32Array(64);
  for (let start = 0; start < data.byteLength; start += 64) {
    let [a, b, c, d, e, f, g, h] = hash;
    for (let i = 0; i < 64; i++) {
      if (i < 16) w[i] = data.getUint32(start + i * 4);
      else {
        const x = w[i - 15], y = w[i - 2];
        w[i] = w[i - 16] + (rotate(x, 7) ^ rotate(x, 18) ^ x >>> 3)
          + w[i - 7] + (rotate(y, 17) ^ rotate(y, 19) ^ y >>> 10);
      }
      const t = h + (rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25)) + ((e & f) ^ (~e & g)) + rounds[i] + w[i];
      const u = (rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22)) + ((a & b) ^ (b & c) ^ (c & a));
      h = g; g = f; f = e; e = (d + t) | 0;
      d = c; c = b; b = a; a = (t + u) | 0;
    }
    const block = [a, b, c, d, e, f, g, h];
    for (let i = 0; i < 8; i++) hash[i] = (hash[i] + block[i]) >>> 0;
  }
  return hash.map((n) => n.toString(16).padStart(8, '0')).join('');
}

const receipt = ['erased'];
type Entry = [string, string];
const decisions = (t: IDBTransaction) => req<string[] | undefined>(t.objectStore('days').get(receipt));
const marker = (prefix: string) => prefix + '..erase.';

export class Erasures {
  private known = new Map<string, boolean>();

  constructor(private prefix: string, private link: IdbLink) {}

  inventory() {
    const slots: string[] = [], markers: string[] = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key?.startsWith(this.prefix + '.')) continue;
        if (key.startsWith(marker(this.prefix))) markers.push(key);
        else slots.push(key);
      }
      return { slots, markers };
    } catch {
      this.link.readFails++;
      return null;
    }
  }

  private entries(key: string): Entry[] {
    return JSON.parse(localStorage.getItem(key) ?? '[]');
  }

  private committed(key: string) {
    return key.startsWith(marker(this.prefix) + 'local.') || this.known.get(key);
  }

  hidden(slot: string, raw: string, markers = this.inventory()?.markers) {
    if (!markers) return true;
    for (const key of markers) {
      const hash = this.entries(key).find(([id]) => id === slot)?.[1];
      if (!hash || sha256(raw) !== hash) continue;
      const committed = this.committed(key);
      if (committed === undefined) this.link.readFails++;
      if (committed !== false) return true;
    }
    return false;
  }

  async reconcile(cleanup = true) {
    try {
      const keys = this.inventory()?.markers;
      if (!keys) return;
      for (const key of this.known.keys()) if (!keys.includes(key)) this.known.delete(key);
      if (!keys.length) return;
      const unknown = keys.filter((key) => this.committed(key) === undefined);
      if (unknown.length) {
        const read = await this.link.tx(['days'], 'readonly', decisions);
        if (read) for (const key of unknown) this.known.set(key, !!read.v?.includes(key));
      }
      if (cleanup) for (const key of keys) this.finish(key);
    } catch { this.link.readFails++; }
  }

  private finish(key: string) {
    const committed = this.committed(key);
    if (committed === undefined) return;
    write(() => {
      try {
        if (committed) for (const [slot, hash] of this.entries(key)) {
          if (!slot.startsWith(this.prefix + '.') || slot.startsWith(marker(this.prefix))) continue;
          const raw = localStorage.getItem(slot);
          if (!raw || sha256(raw) !== hash) continue;
          if (localStorage.getItem(slot) === raw) removeStored(slot);
          if (localStorage.getItem(slot) === raw) return;
        }
        removeStored(key);
        this.known.delete(key);
      } catch { return; }
    });
  }

  async erase<T>(stores: string[], commit: (stage: (slots: Mirror[]) => void, t?: IDBTransaction) =>
    Promise<T | undefined>, stored: boolean, id: string) {
    let staged: string | undefined;
    const run = async (t?: IDBTransaction) => {
      const prior = t && await decisions(t);
      return commit((slots) => {
        if (!slots.length) return;
        const key = marker(this.prefix) + (t ? '' : 'local.') + uid();
        const entries = slots.map(({ key, raw }) => {
          if (!raw || localStorage.getItem(key) !== raw) throw new Error('The draft changed.');
          return [key, sha256(raw)];
        });
        if (!canWrite() || localStorage.getItem(key) !== null) throw new Error('Could not mark the drafts.');
        if (t) {
          const retained = prior?.filter((name) => localStorage.getItem(name) !== null) ?? [];
          t.objectStore('days').put([...retained, key], receipt);
        }
        setStored(key, JSON.stringify(entries));
        staged = key;
      }, t);
    };
    const result = stored ? (await this.link.tx([...stores, 'days'], 'readwrite', run, 'erase:' + id))?.v :
      await run().catch(() => undefined);
    if (staged) {
      this.known.set(staged, !!result);
      this.finish(staged);
    }
    if (result) this.link.settled('erase:' + id);
    return result;
  }
}
