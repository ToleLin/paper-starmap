// Public surface of the data layer. The renderer only ever imports from this file.
export { parseIdentifier, normalizeDoi, arxivDoi } from './ids.js';
export { toBibtex, toRis, toCsv, familyName } from './export.js';
export { createClient, PROVIDERS } from './client.js';
export { buildGraph, toDisplay, couplingCosine, cocitationCosine, pruneEdges, siblingBudget } from './graph/build.js';
export { StarmapError, describeError } from './errors.js';
