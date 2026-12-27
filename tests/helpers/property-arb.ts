/**
 * Zero-dependency deterministic property-based testing helpers.
 *
 * Uses mulberry32 PRNG seeded explicitly per iteration so every failure is
 * 100% reproducible without Math.random() or wall-clock dependencies.
 */

export interface SeededRng {
  readonly seed: number;
  /** Uniform float in [0, 1). */
  next(): number;
  /** Uniform integer in [min, max] inclusive. */
  int(min: number, max: number): number;
  /** Bernoulli trial returning true with probability pTrue. */
  bool(pTrue?: number): boolean;
  /** Picks one element uniformly at random from a non-empty array. */
  pick<T>(items: ReadonlyArray<T>): T;
  /** Returns a new shuffled copy (Fisher-Yates). */
  shuffle<T>(items: ReadonlyArray<T>): T[];
  /** Generates an array of length in [minLen, maxLen] inclusive. */
  array<T>(minLen: number, maxLen: number, generator: (rng: SeededRng, index: number) => T): T[];
  /** Returns an ISO date string (YYYY-MM-DD) offset by offsetDays from baseIso. */
  dateOffset(baseIso: string, offsetDays: number): string;
  /** Generates a deterministic XML-safe string (no `--`, `]]>`, or markup delimiters). */
  xmlSafeString(minLen: number, maxLen: number, options?: XmlSafeStringOptions): string;
}

export interface XmlSafeStringOptions {
  /** Include Japanese hiragana/kanji characters. Defaults to false. */
  includeUnicode?: boolean;
  /** Custom alphabet overriding default ASCII safe chars. */
  alphabet?: string;
}

export interface PropertySpec<T> {
  /** Human-readable property name included in failure reports. */
  name: string;
  /** Explicit deterministic seed list. */
  seeds: ReadonlyArray<number>;
  /** Generates the structured input for a given seed (serialized on failure). */
  generate: (rng: SeededRng, seed: number) => T;
  /** Runs assertions against the generated input. */
  run: (input: T, seed: number) => void;
}

export interface PropertyRunResult {
  name: string;
  checked: number;
}

const ASCII_XML_SAFE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const UNICODE_XML_SAFE =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_あいうえおかきくけこ案件番号請求書';
const MS_PER_DAY = 86_400_000;

/**
 * Pure UTC ISO calendar date arithmetic (YYYY-MM-DD + deltaDays).
 * Independent of local timezone and current wall-clock time.
 */
export function addDaysIso(baseIso: string, deltaDays: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(baseIso);
  if (!match) {
    throw new Error(`Invalid ISO date "${baseIso}". Expected YYYY-MM-DD.`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcMs = Date.UTC(year, month - 1, day) + deltaDays * MS_PER_DAY;
  const d = new Date(utcMs);
  const y = String(d.getUTCFullYear()).padStart(4, '0');
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dayStr = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${dayStr}`;
}

/**
 * Creates a deterministic mulberry32 PRNG seeded with a 32-bit integer.
 */
export function createSeededRng(seed: number): SeededRng {
  const normalizedSeed = seed >>> 0;
  let state = normalizedSeed;

  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const int = (min: number, max: number): number => {
    if (!Number.isInteger(min) || !Number.isInteger(max) || max < min) {
      throw new Error(`Invalid int range [${min}, ${max}]`);
    }
    return min + Math.floor(next() * (max - min + 1));
  };

  const bool = (pTrue = 0.5): boolean => next() < pTrue;

  const pick = <T>(items: ReadonlyArray<T>): T => {
    if (items.length === 0) {
      throw new Error('Cannot pick from an empty array.');
    }
    return items[int(0, items.length - 1)]!;
  };

  const shuffle = <T>(items: ReadonlyArray<T>): T[] => {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = int(0, i);
      const tmp = copy[i]!;
      copy[i] = copy[j]!;
      copy[j] = tmp;
    }
    return copy;
  };

  const array = <T>(
    minLen: number,
    maxLen: number,
    generator: (rng: SeededRng, index: number) => T,
  ): T[] => {
    const len = int(minLen, maxLen);
    const out: T[] = [];
    for (let i = 0; i < len; i += 1) {
      out.push(generator(rng, i));
    }
    return out;
  };

  const dateOffset = (baseIso: string, offsetDays: number): string => addDaysIso(baseIso, offsetDays);

  const xmlSafeString = (
    minLen: number,
    maxLen: number,
    options?: XmlSafeStringOptions,
  ): string => {
    const alphabet =
      options?.alphabet ?? (options?.includeUnicode ? UNICODE_XML_SAFE : ASCII_XML_SAFE);
    const len = int(minLen, maxLen);
    let out = '';
    for (let i = 0; i < len; i += 1) {
      out += alphabet[int(0, alphabet.length - 1)]!;
    }
    // Avoid sequences invalid inside XML comments (`--`) or CDATA (`]]>`).
    return out.replace(/--/g, '-_').replace(/\]\]>/g, ']_>');
  };

  const rng: SeededRng = {
    seed: normalizedSeed,
    next,
    int,
    bool,
    pick,
    shuffle,
    array,
    dateOffset,
    xmlSafeString,
  };

  return rng;
}

/**
 * Produces a contiguous list of deterministic seeds starting from `start`.
 */
export function makeSeeds(count: number, start = 1): number[] {
  if (!Number.isInteger(count) || count <= 0) {
    throw new Error(`count must be a positive integer, got ${String(count)}`);
  }
  const seeds: number[] = [];
  for (let i = 0; i < count; i += 1) {
    seeds.push(start + i);
  }
  return seeds;
}

function safeJsonStringify(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch (err) {
    return `"[Unserializable input: ${err instanceof Error ? err.message : String(err)}]"`;
  }
}

/**
 * Runs a deterministic property across all provided seeds.
 * On failure, throws an Error containing the property name, reproducible seed,
 * and serialized generated input JSON.
 */
export function assertProperty<T>(spec: PropertySpec<T>): PropertyRunResult {
  for (const seed of spec.seeds) {
    const rng = createSeededRng(seed);
    const input = spec.generate(rng, seed);
    try {
      spec.run(input, seed);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(
        `Property "${spec.name}" failed on seed=${seed}\ninput=${safeJsonStringify(input)}\ncause=${detail}`,
        { cause: err },
      );
    }
  }
  return { name: spec.name, checked: spec.seeds.length };
}
