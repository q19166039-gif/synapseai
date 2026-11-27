import { build } from "esbuild";

await build({
  entryPoints: ["scripts/admin-cli.ts"],
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  outfile: "dist-admin/admin-cli.cjs",
  external: ["pg"],
  logLevel: "info",
});
