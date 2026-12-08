import { describe, expect, it, vi } from "vite-plus/test";

import { loadPackagedModule } from "./loadPackagedModule.ts";

describe("loadPackagedModule", () => {
  it("returns the dynamic import result without touching CommonJS require", async () => {
    const mod = { ok: true };
    const cjsRequire = vi.fn();

    const loaded = await loadPackagedModule("ffi-rs", async () => mod, cjsRequire);

    expect(loaded).toBe(mod);
    expect(cjsRequire).not.toHaveBeenCalled();
  });

  it("falls back to CommonJS require when dynamic import fails in a detached hot bundle", async () => {
    const mod = { open: vi.fn(), load: vi.fn() };
    const cjsRequire = vi.fn(() => mod);

    const loaded = await loadPackagedModule(
      "ffi-rs",
      async () => {
        throw new Error("Cannot find package 'ffi-rs'");
      },
      cjsRequire,
    );

    expect(loaded).toBe(mod);
    expect(cjsRequire).toHaveBeenCalledWith("ffi-rs");
  });

  it("rethrows the original dynamic import error when both loaders fail", async () => {
    const originalError = new Error("Cannot find package 'ffi-rs'");
    const cjsRequire = vi.fn(() => {
      throw new Error("CJS fallback failed");
    });

    await expect(
      loadPackagedModule(
        "ffi-rs",
        async () => {
          throw originalError;
        },
        cjsRequire,
      ),
    ).rejects.toBe(originalError);
  });
});
