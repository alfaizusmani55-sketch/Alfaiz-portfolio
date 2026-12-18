// Small helpers for HTTP errors and input validation.
export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export const notFound = (what = 'Not found') => new HttpError(404, what);
export const forbidden = (msg = 'You do not have permission to do this.') => new HttpError(403, msg);
export const badRequest = (msg, details) => new HttpError(400, msg, details);

/** Validates data with a zod schema; throws a 400 with readable field errors. */
export function validate(schema, data) {
  const r = schema.safeParse(data ?? {});
  if (r.success) return r.data;
  const fields = {};
  for (const issue of r.error.issues) {
    const k = issue.path.join('.') || '_';
    if (!fields[k]) fields[k] = issue.message;
  }
  const first = Object.entries(fields)[0];
  throw new HttpError(400, first ? `${labelOf(first[0])}: ${first[1]}` : 'Invalid input', { fields });
}

function labelOf(key) {
  return key.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
}

export function intParam(v, name = 'id') {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, `Invalid ${name}`);
  return n;
}

export function errorHandler(err, req, res, _next) {
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'The upload is too large.' });
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body.' });
  if (err?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'File is too large.' });
  const known = err instanceof HttpError;
  const status = known ? err.status : 500;
  // Unexpected crashes are logged in full and hidden from users. Deliberate errors (HttpError), such as
  // "Meta: session expired" or "The email could not be sent", keep their message so the team knows what to fix.
  if (!known) console.error('[error]', req.method, req.originalUrl, err);
  else if (status >= 500) console.error('[error]', req.method, req.originalUrl, err.message);
  res.status(status).json({
    error: known ? err.message : 'Something went wrong on the server. Please try again.',
    ...(err.details ? { details: err.details } : {}),
  });
}
