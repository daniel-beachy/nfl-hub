import { useCallback } from "react";
import { useSearchParams } from "react-router";

type Edit = (p: URLSearchParams) => URLSearchParams;

/** The choices in the address as it stands now, which can be ahead of what is drawn. */
const now = () => new URLSearchParams(window.location.hash.split("?")[1] ?? "");

/**
 * useSearchParams for pages that keep their choices in the address. The router's own hands an
 * edit the choices last drawn, so of two quick changes the second would undo the first; here
 * each edit starts from the address itself.
 */
export function useAddress(): [URLSearchParams, (edit: Edit, options?: { replace?: boolean }) => void] {
  const [params, setParams] = useSearchParams();
  const set = useCallback((edit: Edit, options?: { replace?: boolean }) => setParams(() => edit(now()), options), [setParams]);
  return [params, set];
}
