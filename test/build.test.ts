import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { beforeAll, describe, expect, it } from "vitest";
import site from "../config/site.json";
import copy from "../config/copy.json";
import { buildSite, faviconSvg, fill, themeCss } from "../scripts/build.mjs";

const pub = path.join(import.meta.dirname, "..", "public");

describe("the build", () => {
  beforeAll(async () => {
    await buildSite();
  }, 60_000);

  it("writes the page from config: title, tagline, footer link", () => {
    const html = fs.readFileSync(path.join(pub, "index.html"), "utf8");
    expect(html).toContain(`<title>${copy.title}</title>`);
    expect(html).toContain(`href="${site.footer.url}"`);
    expect(html).toContain(`>${site.footer.text}</a>`);
    expect(html).not.toMatch(/\{\{/);
  });

  it("writes the theme from config", () => {
    const css = fs.readFileSync(path.join(pub, "theme.css"), "utf8");
    expect(css).toContain(`--p1: ${site.players[0]!.colour};`);
    expect(css).toContain(`--paper: ${site.theme.paper};`);
    expect(themeCss(site)).toBe(css);
  });

  it("makes a favicon from the player colours", () => {
    const svg = fs.readFileSync(path.join(pub, "favicon.svg"), "utf8");
    expect(svg).toBe(faviconSvg(site));
    expect(svg).toContain(site.players[1]!.colour);
  });

  it("escapes values it puts in the page, and refuses a placeholder it has no value for", () => {
    expect(fill("<p>{{x}}</p>", { x: `<b>"&'` })).toBe("<p>&lt;b&gt;&quot;&amp;&#39;</p>");
    expect(() => fill("{{nope}}", {})).toThrow(/nope/);
  });

  it("ships only allowed file types and passes the deploy gate", () => {
    const out = execFileSync("node", [path.join(import.meta.dirname, "..", "scripts", "check-publish.mjs")], { encoding: "utf8" });
    expect(out).toMatch(/public\/ ok/);
  });

  it("publishes no source map, and the gate refuses one", () => {
    expect(fs.readdirSync(pub).filter((f) => f.endsWith(".map"))).toEqual([]);
    expect(fs.readFileSync(path.join(pub, "app.js"), "utf8")).not.toContain("sourceMappingURL");
    const map = path.join(pub, "app.js.map");
    fs.writeFileSync(map, "{}");
    try {
      expect(() => execFileSync("node", [path.join(import.meta.dirname, "..", "scripts", "check-publish.mjs")], { encoding: "utf8", stdio: "pipe" })).toThrow();
    } finally {
      fs.rmSync(map);
    }
  });

  it("the deploy gate rejects a stray file type", () => {
    const stray = path.join(pub, "notes.md");
    fs.writeFileSync(stray, "hello");
    try {
      expect(() => execFileSync("node", [path.join(import.meta.dirname, "..", "scripts", "check-publish.mjs")], { encoding: "utf8", stdio: "pipe" })).toThrow();
    } finally {
      fs.rmSync(stray);
    }
  });
});
