import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';

const ROOT = join(dirname(new URL(import.meta.url).pathname), '..');
const CACHE_PATH = join(ROOT, 'outputs/scored/embeddings_cache.json');

type EmbeddingVector = number[];

interface CacheEntry {
  text: string;
  vector: EmbeddingVector;
  model: string;
}

function ensureCacheDir() {
  const dir = join(ROOT, 'outputs/scored');
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
}

function loadCache(): Record<string, CacheEntry> {
  try {
    return JSON.parse(readFileSync(CACHE_PATH, 'utf-8'));
  } catch {
    return {};
  }
}

function saveCache(cache: Record<string, CacheEntry>) {
  ensureCacheDir();
  writeFileSync(CACHE_PATH, JSON.stringify(cache, null, 2));
}

function cosineSimilarity(a: EmbeddingVector, b: EmbeddingVector): number {
  if (a.length !== b.length) return 0;
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

async function openAIEmbedding(texts: string[], model: string): Promise<EmbeddingVector[]> {
  const apiKey = process.env['OPENAI_API_KEY'];
  if (!apiKey) throw new Error('OpenAI embedding requires OPENAI_API_KEY env var');

  let OpenAI: any;
  try {
    OpenAI = (await import('openai')).default;
  } catch {
    throw new Error('OpenAI embedding requires the "openai" package: npm install openai');
  }

  const client = new OpenAI({ apiKey, maxRetries: 1 });
  const response = await client.embeddings.create({
    model,
    input: texts,
  });

  return response.data
    .sort((a: any, b: any) => a.index - b.index)
    .map((d: any) => d.embedding);
}

function tfidfEmbeddings(texts: string[]): EmbeddingVector[] {
  const tokenized = texts.map(t => {
    const tokens = t.toLowerCase()
      .replace(/[^a-z0-9\s]/g, '')
      .split(/\s+/)
      .filter(Boolean);
    const freq: Record<string, number> = {};
    for (const tok of tokens) freq[tok] = (freq[tok] || 0) + 1;
    return { tokens: [...new Set(tokens)], freq, length: tokens.length || 1 };
  });

  const docCount = texts.length;
  const idf: Record<string, number> = {};
  for (const doc of tokenized) {
    for (const tok of doc.tokens) {
      idf[tok] = (idf[tok] || 0) + 1;
    }
  }
  for (const tok in idf) {
    idf[tok] = Math.log(docCount / idf[tok]) + 1;
  }

  const vocab = Object.keys(idf).sort();
  return tokenized.map(doc => {
    const vec = new Array(vocab.length).fill(0);
    for (let i = 0; i < vocab.length; i++) {
      vec[i] = (doc.freq[vocab[i]] || 0) * idf[vocab[i]] / doc.length;
    }
    return vec;
  });
}

export async function computeEmbedding(
  text: string,
  method: string,
  model: string,
): Promise<EmbeddingVector> {
  const cache = loadCache();
  const key = `${method}:${model}:${text.slice(0, 200)}:${text.length}`;
  const cached = cache[key];
  if (cached) return cached.vector;

  let vectors: EmbeddingVector[];

  if (method === 'openai') {
    vectors = await openAIEmbedding([text], model);
  } else {
    vectors = tfidfEmbeddings([text]);
  }

  cache[key] = { text: text.slice(0, 500), vector: vectors[0], model };
  saveCache(cache);

  return vectors[0];
}

export async function computeEmbeddings(
  texts: string[],
  method: string,
  model: string,
): Promise<EmbeddingVector[]> {
  const unique = [...new Set(texts)];
  const cache = loadCache();
  const uncachedIndices: number[] = [];
  const results: EmbeddingVector[] = new Array(unique.length);

  for (let i = 0; i < unique.length; i++) {
    const t = unique[i];
    const key = `${method}:${model}:${t.slice(0, 200)}:${t.length}`;
    const cached = cache[key];
    if (cached) {
      results[i] = cached.vector;
    } else {
      uncachedIndices.push(i);
    }
  }

  if (uncachedIndices.length > 0) {
    const uncachedTexts = uncachedIndices.map(i => unique[i]);
    let newVectors: EmbeddingVector[];

    if (method === 'openai') {
      const BATCH = 20;
      newVectors = [];
      for (let i = 0; i < uncachedTexts.length; i += BATCH) {
        const batch = uncachedTexts.slice(i, i + BATCH);
        const batchVecs = await openAIEmbedding(batch, model);
        newVectors.push(...batchVecs);
      }
    } else {
      newVectors = tfidfEmbeddings(uncachedTexts);
    }

    for (let j = 0; j < uncachedIndices.length; j++) {
      const idx = uncachedIndices[j];
      const t = unique[idx];
      results[idx] = newVectors[j];
      const key = `${method}:${model}:${t.slice(0, 200)}:${t.length}`;
      cache[key] = { text: t.slice(0, 500), vector: newVectors[j], model };
    }
    saveCache(cache);
  }

  return texts.map(t => results[unique.indexOf(t)]);
}

export { cosineSimilarity };
