import { readError } from "./types";

// The backend list endpoints cap `limit` at 500. Page through in chunks of
// 500 so the UI can still load the complete history instead of silently
// showing only the newest 100/500 rows.
const DEFAULT_PAGE_SIZE = 500;

// Safety guard so a misbehaving endpoint can never cause an infinite loop.
// 200 pages * 500 = 100,000 records, far beyond this shop's realistic volume.
const MAX_PAGES = 200;

export async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as T;
}

function withPaging(url: string, limit: number, offset: number): string {
  const separator = url.includes("?") ? "&" : "?";
  return `${url}${separator}limit=${limit}&offset=${offset}`;
}

/**
 * Fetch every page of a list endpoint that returns a plain JSON array and
 * honours `limit` / `offset`. Resolves to the full, ordered list.
 */
export async function fetchAllPages<T>(
  url: string,
  pageSize: number = DEFAULT_PAGE_SIZE
): Promise<T[]> {
  const all: T[] = [];
  let offset = 0;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const batch = await fetchJson<T[]>(withPaging(url, pageSize, offset));
    all.push(...batch);

    // A short page means we have reached the end.
    if (batch.length < pageSize) return all;
    offset += pageSize;
  }

  throw new Error(`Pagination safety limit reached while loading ${url}`);
}
