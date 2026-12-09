/**
 * Lock-free single-producer / single-consumer ring buffer of fixed-size
 * Float64 records on a SharedArrayBuffer. The vision worker writes control
 * events; the AudioWorklet drains them once per render quantum without locks
 * or allocation.
 *
 * Layout: Int32[2] header (read index, write index) followed by
 * capacity × recordSize Float64 slots. One slot is kept empty to tell full from empty.
 */
const READ = 0;
const WRITE = 1;
const HEADER_BYTES = 8;

export class SpscRing {
  readonly capacity: number;
  readonly recordSize: number;
  private readonly idx: Int32Array;
  private readonly data: Float64Array;

  static bytesFor(capacity: number, recordSize: number): number {
    return HEADER_BYTES + capacity * recordSize * Float64Array.BYTES_PER_ELEMENT;
  }

  static create(capacity: number, recordSize: number): SpscRing {
    const sab = new SharedArrayBuffer(SpscRing.bytesFor(capacity, recordSize));
    return new SpscRing(sab, capacity, recordSize);
  }

  constructor(readonly buffer: SharedArrayBuffer | ArrayBuffer, capacity: number, recordSize: number) {
    if (buffer.byteLength < SpscRing.bytesFor(capacity, recordSize)) throw new Error("buffer too small");
    this.capacity = capacity;
    this.recordSize = recordSize;
    this.idx = new Int32Array(buffer, 0, 2);
    this.data = new Float64Array(buffer, HEADER_BYTES, capacity * recordSize);
  }

  /** Number of records waiting to be read. */
  available(): number {
    const r = Atomics.load(this.idx, READ);
    const w = Atomics.load(this.idx, WRITE);
    return (w - r + this.capacity) % this.capacity;
  }

  /** Writes one record. Returns false (dropping it) when the buffer is full. */
  push(record: ArrayLike<number>): boolean {
    const w = Atomics.load(this.idx, WRITE);
    const next = (w + 1) % this.capacity;
    if (next === Atomics.load(this.idx, READ)) return false;
    const base = w * this.recordSize;
    for (let i = 0; i < this.recordSize; i++) this.data[base + i] = i < record.length ? record[i] : 0;
    Atomics.store(this.idx, WRITE, next);
    return true;
  }

  /** Reads one record into `out`. Returns false when empty. */
  pop(out: Float64Array | number[]): boolean {
    const r = Atomics.load(this.idx, READ);
    if (r === Atomics.load(this.idx, WRITE)) return false;
    const base = r * this.recordSize;
    for (let i = 0; i < this.recordSize; i++) out[i] = this.data[base + i];
    Atomics.store(this.idx, READ, (r + 1) % this.capacity);
    return true;
  }
}
