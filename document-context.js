'use strict';

// Text stays on the application server until a matching passage is included in
// an AI request. Never return parser internals, which may quote document text.
async function extractText(buffer, ext) {
  if (ext === 'txt' || ext === 'md') return buffer.toString('utf8');
  if (ext === 'html' || ext === 'htm') {
    return buffer.toString('utf8')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&#?\w+;/g, ' ')
      .replace(/\s{2,}/g, ' ').trim();
  }
  if (ext === 'pdf') {
    // pdf-parse loads canvas for its rendering APIs even when we only extract
    // text. Canvas otherwise scans every installed system/user font during
    // require(), blocking the server for many seconds on some Windows hosts.
    // Text extraction reads the PDF's own character maps and needs no canvas
    // fonts. Limit the setting to this synchronous import and preserve the
    // caller's environment; the genuine PDF parser remains unchanged.
    const previousFontSetting = process.env.DISABLE_SYSTEM_FONTS_LOAD;
    let PDFParse;
    try {
      process.env.DISABLE_SYSTEM_FONTS_LOAD = '1';
      ({ PDFParse } = require('pdf-parse'));
    } finally {
      if (previousFontSetting === undefined) delete process.env.DISABLE_SYSTEM_FONTS_LOAD;
      else process.env.DISABLE_SYSTEM_FONTS_LOAD = previousFontSetting;
    }
    const parser = new PDFParse({ data: new Uint8Array(buffer) });
    try {
      // Page counters are presentation metadata, not document text. In
      // particular they must not make a scanned/blank PDF look readable.
      const result = await parser.getText({ pageJoiner: '' });
      return result.text;
    } finally {
      await parser.destroy();
    }
  }
  if (ext === 'docx') return (await require('mammoth').extractRawText({ buffer })).value;
  throw new Error('Unsupported file type');
}

const COMMON_WORDS = new Set('a an and are as at be been but by can could did do does for from had has have how i if in is it its me my of on or our please should so that the their them there these they this to us was we were what when where which who why will with would you your'.split(' '));
function terms(text) {
  return new Set((String(text || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])
    .filter(word => word.length > 1 && !COMMON_WORDS.has(word)));
}

function cosineSim(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || !a.length || a.length !== b.length) return 0;
  let dot = 0, ma = 0, mb = 0;
  for (let i = 0; i < a.length; i++) {
    if (!Number.isFinite(a[i]) || !Number.isFinite(b[i])) return 0;
    dot += a[i] * b[i]; ma += a[i] * a[i]; mb += b[i] * b[i];
  }
  return ma && mb ? dot / Math.sqrt(ma * mb) : 0;
}

// Embeddings improve semantic matches, but a failed first model download must
// not silently discard readable uploads. Keyword retrieval remains available.
// rows are [text, serialized embedding, document name], already owner-scoped.
function rankDocumentChunks(rows, query, queryEmbedding = [], topK = 4) {
  const queryTerms = terms(query);
  const limit = Math.max(1, Math.min(20, Math.floor(Number(topK)) || 4));
  const scored = [];
  for (const [text, serializedEmbedding, docName, docId] of rows) {
    let embedding = [];
    try { embedding = JSON.parse(serializedEmbedding || '[]'); } catch (_) { /* keyword fallback */ }
    const semantic = cosineSim(queryEmbedding, embedding);
    const chunkTerms = terms(text);
    const matches = [...queryTerms].filter(term => chunkTerms.has(term)).length;
    const lexical = queryTerms.size ? matches / queryTerms.size : 0;
    if (semantic > 0.25 || matches) scored.push({ text, docName, docId, sim: Math.max(semantic, lexical) });
  }
  return scored.sort((a, b) => b.sim - a.sim).slice(0, limit);
}

module.exports = { extractText, rankDocumentChunks };
