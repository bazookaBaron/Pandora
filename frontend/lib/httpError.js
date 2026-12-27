/**
 * What the final Express error handler answers: the client's own mistakes keep their status and a usable message,
 * everything else is an opaque 500.
 * @param {{ status?: number, statusCode?: number, name?: string, message?: string }|null} err
 */
export function errorResponse(err) {
  const status = err && err.name === "MulterError" ? 400 : Number(err && (err.status || err.statusCode)) || 500;
  if (status === 400) return { status, body: { error: err.message || "Invalid request." } };
  if (status === 413) return { status, body: { error: "The request is too large." } };
  return { status: 500, body: { error: "Something went wrong." } };
}

/** Error for a rejected upload type (multer passes it on as is, so it needs its own status). */
export function badUpload(message) {
  return Object.assign(new Error(message), { status: 400 });
}
