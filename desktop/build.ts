// bun desktop/build.ts            builds desktop/dist, which `electron desktop/dist` runs
// bun desktop/build.ts --package  also makes release/Consensus-<platform>-<arch>
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { SPRITES, type Rgb } from "../src/scene.ts";
import manifest from "../package.json" with { type: "json" };

const root = join(import.meta.dir, "..");
const dist = join(import.meta.dir, "dist");
const release = join(root, "release");

async function bundle(entry: string, out: string, target: "node" | "browser", format: "esm" | "cjs") {
  const result = await Bun.build({
    entrypoints: [join(import.meta.dir, entry)], target, format, external: ["electron"], minify: target === "browser",
    define: { "process.env.NODE_ENV": '"production"' },
  });
  if (!result.success) throw new AggregateError(result.logs, `Could not build ${entry}`);
  await Bun.write(join(dist, out), result.outputs[0]!);
}

/** The Claude and Codex characters side by side on the stage backdrop. */
function icon(size: number): Buffer {
  const color = (px: number, py: number): number[] => {
    // A 32-unit canvas; macOS icons keep a margin and round their corners.
    const [x, y] = [(px / size) * 32, (py / size) * 32];
    const [cx, cy] = [Math.max(9, Math.min(23, x)), Math.max(9, Math.min(23, y))];
    if (Math.hypot(x - cx, y - cy) > 6) return [0, 0, 0, 0];
    if (y >= 22) return [...(y < 23 ? [226, 160, 96] : [176, 112, 64]), 255];
    for (const [kind, left] of [["claude", 4.5], ["codex", 16.5]] as const) {
      const [sx, sy] = [Math.floor(x - left), Math.floor(y - 11)];
      const pixel = SPRITES[kind].pixels[sy]?.[sx];
      if (!pixel || pixel === ".") continue;
      const { colors } = SPRITES[kind];
      const own: Rgb = pixel === "E" ? (kind === "claude" ? [24, 20, 30] : [245, 243, 238]) : pixel === "K" ? [255, 205, 90] : colors[pixel] ?? colors.O!;
      return [...own, 255];
    }
    return [50, 32, 74, 255];
  };
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) rows.set(color(x + 0.5, y + 0.5), y * (size * 4 + 1) + 1 + x * 4);
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length);
    body.copy(out, 4);
    out.writeUInt32BE(Bun.hash.crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 6, 0, 0, 0]);
  header.writeUInt32BE(size);
  header.writeUInt32BE(size, 4);
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, "fonts"), { recursive: true });
await Promise.all([
  bundle("main.ts", "main.mjs", "node", "esm"),
  bundle("preload.ts", "preload.cjs", "node", "cjs"),
  bundle("ui/app.tsx", "app.js", "browser", "esm"),
]);
for (const file of ["index.html", "style.css"]) cpSync(join(import.meta.dir, "ui", file), join(dist, file));
for (const subset of ["latin", "latin-ext"]) {
  for (const path of [`@fontsource/young-serif/files/young-serif-${subset}-400-normal.woff2`, `@fontsource-variable/instrument-sans/files/instrument-sans-${subset}-wght-normal.woff2`]) {
    cpSync(join(root, "node_modules", path), join(dist, "fonts", path.split("/").at(-1)!));
  }
}
writeFileSync(join(dist, "package.json"), JSON.stringify({ name: "consensus", productName: "Consensus", version: manifest.version, type: "module", main: "main.mjs" }, null, 2));

if (process.argv.includes("--package")) {
  const { packager } = await import("@electron/packager");
  const mac = process.platform === "darwin";
  const icons = join(release, "Consensus.iconset");
  if (mac) {
    mkdirSync(icons, { recursive: true });
    for (const size of [16, 32, 128, 256, 512]) {
      writeFileSync(join(icons, `icon_${size}x${size}.png`), icon(size));
      writeFileSync(join(icons, `icon_${size}x${size}@2x.png`), icon(size * 2));
    }
    execFileSync("iconutil", ["-c", "icns", icons]);
  }
  const [path] = await packager({
    dir: dist, out: release, overwrite: true, asar: true, prune: false, name: "Consensus", appBundleId: "local.consensus.desktop",
    electronVersion: manifest.devDependencies.electron.replace(/^\D+/, ""), icon: mac ? join(release, "Consensus.icns") : undefined,
  });
  if (mac) {
    // Signed for this Mac only. Sharing it needs an Apple Developer certificate and notarization.
    execFileSync("codesign", ["--force", "--deep", "--sign", "-", join(path!, "Consensus.app")], { stdio: "inherit" });
    rmSync(icons, { recursive: true });
    rmSync(join(release, "Consensus.icns"));
  }
  console.log(`Built ${path}`);
}
