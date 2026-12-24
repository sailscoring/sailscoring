/**
 * The tokens of the app's two Blob stores. A store is public or private for
 * good, and the app needs one of each: `lib/blob-storage.ts` says what goes
 * where. With neither token set, both kinds of file are kept in Postgres.
 *
 * Kept free of imports so that the build's check can use it.
 */

/** The public store's token, or null where files are kept in Postgres. */
export function publicBlobToken(): string | null {
  return process.env.BLOB_READ_WRITE_TOKEN || null;
}

/**
 * The private store's token, or null where files are kept in Postgres. Whether
 * they are is the public token's to say, so a deployment given only one of the
 * two never puts some files in Blob and the rest in Postgres: with only the
 * public one this throws.
 */
export function privateBlobToken(): string | null {
  const problem = blobTokenProblem();
  if (problem) throw new Error(problem);
  return publicBlobToken() && process.env.BLOB_PRIVATE_READ_WRITE_TOKEN!;
}

/** What is wrong with the tokens as set, or null. */
export function blobTokenProblem(): string | null {
  const open = publicBlobToken();
  const closed = process.env.BLOB_PRIVATE_READ_WRITE_TOKEN;
  if (open && !closed) {
    return (
      'BLOB_READ_WRITE_TOKEN is set but BLOB_PRIVATE_READ_WRITE_TOKEN is not: ' +
      'the app needs a private Blob store as well as its public one (DEPLOY.md, step 4)'
    );
  }
  if (open && open === closed) {
    return (
      'BLOB_READ_WRITE_TOKEN and BLOB_PRIVATE_READ_WRITE_TOKEN are the same: ' +
      'the second must be the token of a private Blob store of its own (DEPLOY.md, step 4)'
    );
  }
  return null;
}
