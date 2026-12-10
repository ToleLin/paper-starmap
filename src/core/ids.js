// Recognises what kind of thing the user typed into the search box:
// a DOI, an arXiv id, a PubMed id, an OpenAlex / Semantic Scholar id or URL - or just free text.

const DOI_RE = /\b(10\.\d{4,9}\/[^\s"'<>]+)/i;
const ARXIV_NEW_RE = /^(\d{4}\.\d{4,5})(v\d+)?$/i;
const ARXIV_OLD_RE = /^([a-z][a-z-]*(?:\.[a-z]{2})?\/\d{7})(v\d+)?$/i;

function stripTrailingPunctuation(value) {
  let out = value;
  // A DOI can legitimately contain parentheses, so only drop an unbalanced closing one.
  for (;;) {
    const last = out.at(-1);
    if (last === undefined) break;
    if ('.,;:\'"'.includes(last)) { out = out.slice(0, -1); continue; }
    if (last === ')' && (out.match(/\(/g) || []).length < (out.match(/\)/g) || []).length) { out = out.slice(0, -1); continue; }
    if (last === ']' && (out.match(/\[/g) || []).length < (out.match(/\]/g) || []).length) { out = out.slice(0, -1); continue; }
    break;
  }
  return out;
}

function safeDecode(text) {
  try { return decodeURIComponent(text); } catch { return text; }
}

/**
 * @param {string} input
 * @returns {{kind: 'doi'|'arxiv'|'pmid'|'pmcid'|'openalex'|'s2'|'corpusid'|'text'|'empty', value: string, raw: string}}
 */
export function parseIdentifier(input) {
  const raw = String(input ?? '');
  let text = raw.trim().replace(/^[<"'“「(\[]+|[>"'”」)\]]+$/g, '').trim();
  if (!text) return { kind: 'empty', value: '', raw };

  const lower = text.toLowerCase();

  // --- URLs of known sites -------------------------------------------------
  if (/^https?:\/\//i.test(text) || /^(www\.)?[a-z0-9.-]+\.[a-z]{2,}\//i.test(text)) {
    const url = safeDecode(text);
    let m;
    if ((m = url.match(/arxiv\.org\/(?:abs|pdf|html)\/([a-z-]+(?:\.[a-z]{2})?\/\d{7}|\d{4}\.\d{4,5})(?:v\d+)?/i))) {
      return { kind: 'arxiv', value: m[1].toLowerCase(), raw };
    }
    if ((m = url.match(/openalex\.org\/(?:works\/)?(w\d+)/i))) {
      return { kind: 'openalex', value: m[1].toUpperCase(), raw };
    }
    if ((m = url.match(/semanticscholar\.org\/(?:paper|reader)\/(?:[^/?#]+\/)?([0-9a-f]{40})/i))) {
      return { kind: 's2', value: m[1].toLowerCase(), raw };
    }
    if ((m = url.match(/semanticscholar\.org\/.*corpusid[:/](\d+)/i))) {
      return { kind: 'corpusid', value: m[1], raw };
    }
    if ((m = url.match(/pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)/i)) || (m = url.match(/ncbi\.nlm\.nih\.gov\/pubmed\/(\d+)/i))) {
      return { kind: 'pmid', value: m[1], raw };
    }
    if ((m = url.match(/ncbi\.nlm\.nih\.gov\/pmc\/articles\/(PMC\d+)/i)) || (m = url.match(/pmc\.ncbi\.nlm\.nih\.gov\/articles\/(PMC\d+)/i))) {
      return { kind: 'pmcid', value: m[1].toUpperCase(), raw };
    }
    if ((m = url.match(DOI_RE))) {
      return { kind: 'doi', value: stripTrailingPunctuation(m[1]).toLowerCase(), raw };
    }
    // An unknown URL: fall through and let the provider try a text search with it.
  }

  // --- Prefixed identifiers --------------------------------------------------
  let m;
  if ((m = text.match(/^(?:doi\s*[:=]?\s*)(10\.\d{4,9}\/\S+)$/i))) {
    return { kind: 'doi', value: stripTrailingPunctuation(m[1]).toLowerCase(), raw };
  }
  if ((m = text.match(/^arxiv\s*[:=]?\s*(.+)$/i))) {
    const id = m[1].trim();
    const a = id.match(ARXIV_NEW_RE) || id.match(ARXIV_OLD_RE);
    if (a) return { kind: 'arxiv', value: a[1].toLowerCase(), raw };
  }
  if ((m = text.match(/^pmid\s*[:=]?\s*(\d{1,9})$/i))) return { kind: 'pmid', value: m[1], raw };
  if ((m = text.match(/^(pmc\d{3,9})$/i))) return { kind: 'pmcid', value: m[1].toUpperCase(), raw };
  if ((m = text.match(/^corpus\s*id\s*[:=]?\s*(\d+)$/i))) return { kind: 'corpusid', value: m[1], raw };
  if ((m = text.match(/^(?:openalex\s*[:=]?\s*)?(w\d{5,})$/i))) return { kind: 'openalex', value: m[1].toUpperCase(), raw };

  // --- Bare identifiers ------------------------------------------------------
  if ((m = text.match(/^(10\.\d{4,9}\/\S+)$/i))) {
    return { kind: 'doi', value: stripTrailingPunctuation(m[1]).toLowerCase(), raw };
  }
  if ((m = text.match(ARXIV_NEW_RE)) || (m = text.match(ARXIV_OLD_RE))) {
    return { kind: 'arxiv', value: m[1].toLowerCase(), raw };
  }
  if (/^[0-9a-f]{40}$/.test(lower)) return { kind: 's2', value: lower, raw };

  // A DOI embedded in a longer pasted citation still wins over a text search.
  if ((m = text.match(DOI_RE)) && text.length < 400) {
    return { kind: 'doi', value: stripTrailingPunctuation(m[1]).toLowerCase(), raw };
  }

  return { kind: 'text', value: text.replace(/\s+/g, ' '), raw };
}

/** The DOI under which arXiv registers a preprint. */
export function arxivDoi(arxivId) {
  return `10.48550/arxiv.${String(arxivId).toLowerCase()}`;
}

/** Normalises a DOI (or DOI URL) to its bare lower-case form, or null. */
export function normalizeDoi(value) {
  if (!value) return null;
  const m = String(value).match(DOI_RE);
  return m ? stripTrailingPunctuation(m[1]).toLowerCase() : null;
}
