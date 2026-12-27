import { useEffect, useState } from "react";
import type { z } from "zod";
import { loadData, type Loaded } from "./data.ts";

/**
 * One data file for a component: null while it loads, and never another path's data. A null
 * path loads nothing and stays null.
 */
export function useData<T>(path: string | null, schema: z.ZodType<T>): Loaded<T> | null {
  const [got, setGot] = useState<{ path: string; file: Loaded<T> } | null>(null);
  useEffect(() => {
    if (path === null) return;
    let live = true;
    void loadData(path, schema).then((file) => live && setGot({ path, file }));
    return () => void (live = false);
  }, [path, schema]);
  return got !== null && got.path === path ? got.file : null;
}
