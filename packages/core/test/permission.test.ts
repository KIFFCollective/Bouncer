import { describe, expect, it } from "vite-plus/test";
import { isPermission, parsePermission } from "../src/index.ts";

describe("parsePermission", () => {
  it("splits resource and action", () => {
    expect(parsePermission("files:read")).toEqual({ resource: "files", action: "read" });
    expect(parsePermission("api-keys:create_own")).toEqual({
      resource: "api-keys",
      action: "create_own",
    });
  });

  it("rejects malformed values", () => {
    for (const value of [
      "",
      "files",
      "files:",
      ":read",
      "a:b:c",
      "Files:read",
      "files:*",
      " files:read",
    ]) {
      expect(parsePermission(value)).toBeNull();
    }
  });
});

describe("isPermission", () => {
  it("matches parsePermission", () => {
    expect(isPermission("files:read")).toBe(true);
    expect(isPermission("files")).toBe(false);
  });
});
