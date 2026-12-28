/**
 * What a page has selected (a filter, a view), kept in its URL's query, so
 * the address bar is a link to what is on screen: it can be shared,
 * bookmarked and reloaded. A page reads its selections once, as it starts,
 * and writes each change. What is not selected is left out.
 */

/** `search` with `changes` made to it, other parameters kept; "" or null takes one out. */
export function withParams(search: string, changes: Record<string, string | null>): string {
  const params = new URLSearchParams(search);
  for (const [name, value] of Object.entries(changes)) {
    if (value) params.set(name, value);
    else params.delete(name);
  }
  const query = params.toString();
  return query ? `?${query}` : "";
}

/**
 * A selection from the URL, "" when there is none. It is whatever the link's
 * author wrote: pass the options as `allowed` when they are known, and
 * anything else reads as none.
 */
export function readParam(name: string, allowed?: readonly string[]): string {
  const value = new URLSearchParams(location.search).get(name) ?? "";
  return !allowed || allowed.includes(value) ? value : "";
}

/** Write selections to the URL in place, adding nothing to the Back button. */
export function writeParams(changes: Record<string, string | null>): void {
  const search = withParams(location.search, changes);
  if (search === location.search) return;
  try {
    history.replaceState(history.state, "", `${location.pathname}${search}${location.hash}`);
  } catch {
    // Safari refuses after many changes in a few seconds; the next one lands.
  }
}
