#!/usr/bin/env node
/**
 * Generates L2-normalized MobileCLIP2 (s0 & s2) text prompt embeddings for
 * hijabi/modest-wear-aware gender disambiguation and writes them to:
 *   src/ml/prompts/mobileclip2Prompts.json
 *
 * Expects tokenizer.json, s0_text.onnx, and s2_text.onnx in the directory
 * passed via MOBILECLIP2_ASSET_DIR (default: /tmp/blurrify-inspect).
 *
 * Zero text encoder weights are ever shipped to end users!
 */
import fs from 'node:fs';
import path from 'node:path';
import * as ort from 'onnxruntime-web';

const ASSET_DIR = process.env.MOBILECLIP2_ASSET_DIR || '/tmp/blurrify-inspect';
const OUT_PATH = path.resolve(
  import.meta.dirname,
  '../src/ml/prompts/mobileclip2Prompts.json',
);

const CONTEXT_LENGTH = 77;
const SOT_TOKEN = 49406;
const EOT_TOKEN = 49407;

export const PROMPT_BANK = {
  female_hijab: [
    'a photo of a woman wearing a hijab',
    'a photo of a woman wearing a headscarf',
    'a photo of a Muslim woman in a hijab and abaya',
    'a photo of a woman wearing a niqab',
    'a photo of a woman with her head covered by a scarf',
  ],
  female_general: [
    'a photo of a woman',
    'a photo of a female person',
    'a photo of a young woman',
    'a photo of a girl',
    'a photo of a woman wearing a dress',
  ],
  male_general: [
    'a photo of a man',
    'a photo of a male person',
    'a photo of a man with a beard',
    'a photo of a boy',
  ],
  male_headwear: [
    'a photo of a man wearing a kufi or prayer cap',
    'a photo of a man wearing a turban or keffiyeh',
    'a photo of a man wearing a hoodie',
    'a photo of a man wearing a cap or hat',
  ],
};

function buildBytesToUnicode() {
  const bs = [];
  for (let b = 33; b <= 126; b += 1) bs.push(b);
  for (let b = 161; b <= 172; b += 1) bs.push(b);
  for (let b = 174; b <= 255; b += 1) bs.push(b);
  const cs = [...bs];
  let n = 0;
  for (let b = 0; b < 256; b += 1) {
    if (!bs.includes(b)) {
      bs.push(b);
      cs.push(256 + n);
      n += 1;
    }
  }
  const map = new Map();
  for (let i = 0; i < bs.length; i += 1) {
    map.set(bs[i], String.fromCharCode(cs[i]));
  }
  return map;
}

class ClipBpeTokenizer {
  constructor(tokenizerJson) {
    this.vocab = tokenizerJson.model.vocab;
    this.byteEncoder = buildBytesToUnicode();
    this.bpeRanks = new Map();
    const merges = tokenizerJson.model.merges;
    for (let i = 0; i < merges.length; i += 1) {
      const m = merges[i];
      const key = Array.isArray(m) ? `${m[0]} ${m[1]}` : m;
      this.bpeRanks.set(key, i);
    }
    this.cache = new Map();
    this.pattern =
      /<\|startoftext\|>|<\|endoftext\|>|'s|'t|'re|'ve|'m|'ll|'d|[\p{L}]+|[\p{N}]|[^\s\p{L}\p{N}]+/gu;
  }

  getPairs(word) {
    const pairs = new Set();
    let prev = word[0];
    for (let i = 1; i < word.length; i += 1) {
      pairs.add(`${prev}\0${word[i]}`);
      prev = word[i];
    }
    return pairs;
  }

  bpe(token) {
    if (this.cache.has(token)) return this.cache.get(token);
    if (token.length === 0) return [];
    let word = [...token];
    word[word.length - 1] = `${word[word.length - 1]}</w>`;
    if (word.length === 1) {
      this.cache.set(token, word);
      return word;
    }

    while (true) {
      const pairs = this.getPairs(word);
      let bestPair = null;
      let bestRank = Number.POSITIVE_INFINITY;
      for (const pairKey of pairs) {
        const [a, b] = pairKey.split('\0');
        const rank = this.bpeRanks.get(`${a} ${b}`);
        if (rank !== undefined && rank < bestRank) {
          bestRank = rank;
          bestPair = [a, b];
        }
      }
      if (!bestPair) break;
      const [first, second] = bestPair;
      const nextWord = [];
      let i = 0;
      while (i < word.length) {
        const j = word.indexOf(first, i);
        if (j === -1) {
          nextWord.push(...word.slice(i));
          break;
        }
        nextWord.push(...word.slice(i, j));
        i = j;
        if (word[i] === first && i < word.length - 1 && word[i + 1] === second) {
          nextWord.push(first + second);
          i += 2;
        } else {
          nextWord.push(word[i]);
          i += 1;
        }
      }
      word = nextWord;
      if (word.length === 1) break;
    }

    this.cache.set(token, word);
    return word;
  }

  encode(text) {
    const cleaned = text.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
    const tokens = [SOT_TOKEN];
    const matches = cleaned.match(this.pattern) || [];
    for (const raw of matches) {
      const bytes = Buffer.from(raw, 'utf8');
      let mapped = '';
      for (const b of bytes) {
        mapped += this.byteEncoder.get(b);
      }
      for (const piece of this.bpe(mapped)) {
        const id = this.vocab[piece];
        if (id !== undefined) {
          tokens.push(id);
        }
      }
    }
    tokens.push(EOT_TOKEN);

    const out = new BigInt64Array(CONTEXT_LENGTH);
    const limit = Math.min(tokens.length, CONTEXT_LENGTH);
    for (let i = 0; i < limit; i += 1) {
      out[i] = BigInt(tokens[i]);
    }
    if (tokens.length > CONTEXT_LENGTH) {
      out[CONTEXT_LENGTH - 1] = BigInt(EOT_TOKEN);
    }
    return { ids: out, tokenCount: limit };
  }
}

function l2Normalize(vec) {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i += 1) {
    sumSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(sumSq);
  const out = new Array(vec.length);
  for (let i = 0; i < vec.length; i += 1) {
    out[i] = norm > 1e-8 ? Number((vec[i] / norm).toFixed(6)) : 0;
  }
  return out;
}

function cosine(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return dot / Math.sqrt(na * nb);
}

async function encodeVariant(tokenizer, textModelPath, label) {
  const bytes = fs.readFileSync(textModelPath);
  const session = await ort.InferenceSession.create(bytes, {
    executionProviders: ['wasm'],
  });
  const inputName = session.inputNames[0] || 'input_ids';
  const outputName = session.outputNames[0] || 'text_embeds';
  const result = {};

  try {
    for (const [category, prompts] of Object.entries(PROMPT_BANK)) {
      const vectors = [];
      for (const prompt of prompts) {
        const { ids, tokenCount } = tokenizer.encode(prompt);
        const tensor = new ort.Tensor('int64', ids, [1, CONTEXT_LENGTH]);
        const outputs = await session.run({ [inputName]: tensor });
        const outTensor = outputs[outputName];
        const raw = Array.from(outTensor.data);
        const normVec = l2Normalize(raw);
        tensor.dispose();
        outTensor.dispose();

        // Check L2 norm ≈ 1.0
        const mag = Math.sqrt(normVec.reduce((s, v) => s + v * v, 0));
        if (Math.abs(mag - 1.0) > 1e-3) {
          throw new Error(`Invalid L2 norm ${mag} for ${label} "${prompt}"`);
        }

        vectors.push({ prompt, embedding: normVec });
        if (label === 's0') {
          console.log(`  [${category}] (${tokenCount} toks) "${prompt}"`);
        }
      }
      result[category] = vectors;
    }
  } finally {
    await session.release();
  }

  // Sanity check separation
  const hijab0 = result.female_hijab[0].embedding;
  const hijab1 = result.female_hijab[1].embedding;
  const beard = result.male_general[2].embedding;
  const kufi = result.male_headwear[0].embedding;
  console.log(`\n[${label}] Sanity cosine checks:`);
  console.log(`  hijab <-> headscarf: ${cosine(hijab0, hijab1).toFixed(4)}`);
  console.log(`  hijab <-> man w/ beard: ${cosine(hijab0, beard).toFixed(4)}`);
  console.log(`  hijab <-> man w/ kufi: ${cosine(hijab0, kufi).toFixed(4)}`);

  return result;
}

async function main() {
  ort.env.wasm.numThreads = 1;
  ort.env.logLevel = 'error';

  const tokenizerPath = path.join(ASSET_DIR, 'tokenizer.json');
  const s0Path = path.join(ASSET_DIR, 's0_text.onnx');
  const s2Path = path.join(ASSET_DIR, 's2_text.onnx');

  const tokenizerJson = JSON.parse(fs.readFileSync(tokenizerPath, 'utf8'));
  const tokenizer = new ClipBpeTokenizer(tokenizerJson);

  console.log('Encoding MobileCLIP2-S0 prompts…');
  const s0 = await encodeVariant(tokenizer, s0Path, 's0');

  console.log('\nEncoding MobileCLIP2-S2 prompts…');
  const s2 = await encodeVariant(tokenizer, s2Path, 's2');

  const payload = {
    version: '1.0.0',
    dim: 512,
    categories: Object.keys(PROMPT_BANK),
    variants: { s0, s2 },
  };

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(payload));
  const stat = fs.statSync(OUT_PATH);
  console.log(`\nWrote ${OUT_PATH} (${(stat.size / 1024).toFixed(1)} KB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
