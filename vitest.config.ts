import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    exclude: ["**/node_modules/**", ".work/**", "test/fixtures/**"],
    // The integration files each boot `next dev` in the same snapshot folder; they must not overlap.
    fileParallelism: false,
  },
});
