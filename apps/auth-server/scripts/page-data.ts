import { unflatten } from "devalue";

/**
 * Page data from a Void HTML response.
 *
 * Void serialises page data with devalue: the script tag holds
 * `{"__void":"devalue","data":[...]}`, where objects and arrays refer to entries in the
 * flat array by index. `unflatten` turns that back into plain values. Older Void versions
 * embedded plain JSON, so that shape is still accepted.
 */
export async function pageData(response: Response): Promise<Record<string, unknown>> {
  const html = await response.text();
  const match = /<script id="__VOID_PAGE_DATA__" type="application\/json">(.*?)<\/script>/s.exec(
    html,
  );
  if (match?.[1] === undefined) return {};
  const parsed = JSON.parse(match[1]) as { __void?: string; data?: unknown };
  if (parsed.__void !== "devalue") return parsed as Record<string, unknown>;
  return unflatten(parsed.data as unknown[]) as Record<string, unknown>;
}
