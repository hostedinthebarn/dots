// Builds public/ (the deploy payload) from src/ and config/. Everything that comes from a site value
// (title, copy, footer link, colours) is written here from config/site.json and config/copy.json, never typed twice.
import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";

const root = path.join(import.meta.dirname, "..");
const out = path.join(root, "public");
const site = JSON.parse(fs.readFileSync(path.join(root, "config/site.json"), "utf8"));
const copy = JSON.parse(fs.readFileSync(path.join(root, "config/copy.json"), "utf8"));

const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** Replace {{name}} with an escaped value; a placeholder with no value is a bug, so fail the build. */
export function fill(template, values) {
  return template.replace(/\{\{(\w+)\}\}/g, (_, name) => {
    if (!(name in values)) throw new Error(`index.html asks for {{${name}}}, which the build doesn't provide`);
    return escapeHtml(values[name]);
  });
}

export function themeCss(config) {
  const vars = { ...config.theme };
  for (const p of config.players) vars[`p${p.id}`] = p.colour;
  return `/* Written by scripts/build.mjs from config/site.json. Edit the config, not this file. */\n:root {\n${Object.entries(vars)
    .map(([k, v]) => `  --${k}: ${v};`)
    .join("\n")}\n}\n`;
}

export function faviconSvg(config) {
  const [a, b] = config.players;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">` +
    `<rect width="32" height="32" rx="6" fill="${config.theme.paper}"/>` +
    `<rect x="6" y="6" width="20" height="20" fill="none" stroke="${a.colour}" stroke-width="3"/>` +
    `<path d="M26 6V26" stroke="${b.colour}" stroke-width="3"/>` +
    `<g fill="${config.theme.dot}"><circle cx="6" cy="6" r="2"/><circle cx="26" cy="6" r="2"/><circle cx="6" cy="26" r="2"/><circle cx="26" cy="26" r="2"/></g></svg>\n`
  );
}

export async function buildSite() {
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  await build({
    entryPoints: [path.join(root, "src/client/main.ts")],
    bundle: true, minify: true, format: "esm", target: "es2022", sourcemap: false,
    outfile: path.join(out, "app.js"), logLevel: "warning",
  });
  const html = fill(fs.readFileSync(path.join(root, "src/client/index.html"), "utf8"), {
    title: copy.title, tagline: copy.tagline, noScript: copy.noScript, paper: site.theme.paper,
    footerText: site.footer.text, footerUrl: site.footer.url,
  });
  fs.writeFileSync(path.join(out, "index.html"), html);
  fs.copyFileSync(path.join(root, "src/client/app.css"), path.join(out, "app.css"));
  fs.writeFileSync(path.join(out, "theme.css"), themeCss(site));
  fs.writeFileSync(path.join(out, "favicon.svg"), faviconSvg(site));
}

if (process.argv[1] === import.meta.filename) {
  await buildSite();
  console.log("built public/");
}
