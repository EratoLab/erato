#!/usr/bin/env node
// Compares the vendored Office.js snapshot with Microsoft's live CDN and says whether it needs a refresh.
// Exit code: 0 up to date, 1 refresh needed (reasons printed), 2 the check itself failed.
// Usage: node check-cdn.mjs [--json] [--sums <SHA256SUMS>]
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const CDN = "https://officeapis.public.onecdn.static.microsoft/1/";
const SHIPPED_HOSTS = ["excel", "outlook", "powerpoint", "word"];
const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

function snapshotFile(name) {
  // runtime.tgz is a plain ustar archive, so one member can be read without a tar dependency.
  const tar = gunzipSync(readFileSync(join(here, "runtime.tgz")));
  for (let at = 0; at + 512 <= tar.length; ) {
    const header = tar.subarray(at, at + 512);
    if (header.every((byte) => byte === 0)) break;
    const text = (start, length) =>
      header
        .subarray(start, start + length)
        .toString("latin1")
        .replace(/\0.*$/s, "");
    const prefix = text(345, 155);
    const path = (prefix ? `${prefix}/` : "") + text(0, 100);
    const size = parseInt(text(124, 12).trim() || "0", 8);
    if (path === name) {
      return tar.subarray(at + 512, at + 512 + size).toString("utf8");
    }
    at += 512 + Math.ceil(size / 512) * 512;
  }
  throw new Error(`${name} is not in runtime.tgz`);
}

function loaderFacts(source) {
  const build = source.match(/FileVersion:"([\d.]+)"/)?.[1];
  const map = source.match(
    /OSF\.HostSpecificFileVersionMap=(\{.*?\}\});/s,
  )?.[1];
  const locales = source.match(/OSF\.SupportedLocales=(\{.*?\});/s)?.[1];
  if (!build || !map || !locales) {
    throw new Error(
      "office.js no longer has the build, host map or locale table this check reads",
    );
  }
  const parse = (literal) =>
    JSON.parse(literal.replace(/([{,])([A-Za-z0-9-]+):/g, '$1"$2":'));
  const hostScripts = parse(map);
  if (
    SHIPPED_HOSTS.some((host) => !Object.keys(hostScripts[host] ?? {}).length)
  ) {
    throw new Error("office.js host map lacks a host the add-in ships");
  }
  return { build, hostScripts, locales: Object.keys(parse(locales)) };
}

async function fetchText(path) {
  const response = await fetch(CDN + path, { redirect: "follow" });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

async function main() {
  const sums = new Map(
    readFileSync(flag("--sums") ?? join(here, "SHA256SUMS"), "utf8")
      .trim()
      .split("\n")
      .map((line) => line.match(/^([0-9a-f]{64})\s+(.+)$/))
      .filter(Boolean)
      .map(([, hash, path]) => [path, hash]),
  );
  const ours = loaderFacts(snapshotFile("package/dist/office.js"));
  const liveLoader = await fetchText("office.js");
  if (!liveLoader) throw new Error("office.js is gone from the CDN");
  const live = loaderFacts(liveLoader.toString("utf8"));

  const reasons = [];
  const notes = [];
  if (live.build !== ours.build) {
    notes.push(`Office.js build ${ours.build} -> ${live.build}`);
  }
  for (const host of SHIPPED_HOSTS) {
    for (const [platform, version] of Object.entries(
      live.hostScripts[host] ?? {},
    )) {
      const file = `${host}-${platform}-${version}.js`;
      if (ours.hostScripts[host]?.[platform] !== version) {
        reasons.push(
          `host script ${host}/${platform} is now ${version} (snapshot ${ours.hostScripts[host]?.[platform] ?? "none"}): newer Office builds get the older script until a refresh`,
        );
      }
      // The table also names platforms whose scripts the CDN does not serve (WinRT Word and PowerPoint).
      if (!sums.has(file) && (await fetchText(file)))
        reasons.push(`snapshot lacks ${file}`);
    }
  }
  const newLocales = live.locales.filter(
    (locale) => !ours.locales.includes(locale),
  );
  if (newLocales.length) notes.push(`new locales: ${newLocales.join(", ")}`);

  const changed = [];
  const gone = [];
  // The license comes from the OfficeDev repository, not the CDN.
  const paths = [...sums.keys()].filter((path) => path !== "LICENSE.md");
  for (let i = 0; i < paths.length; i += 16) {
    await Promise.all(
      paths.slice(i, i + 16).map(async (path) => {
        const body = path === "office.js" ? liveLoader : await fetchText(path);
        if (!body) return gone.push(path);
        const hash = createHash("sha256").update(body).digest("hex");
        if (hash !== sums.get(path)) changed.push(path);
      }),
    );
  }
  const scripts = changed.filter((path) =>
    /^[a-z]+-[a-z0-9]+-\d\d\.\d\d(-core)?\.js$/.test(path),
  );
  if (scripts.length) {
    reasons.push(
      `Microsoft changed ${scripts.length} host script(s) we serve: ${scripts.sort().join(", ")}`,
    );
  }
  const other = changed.filter((path) => !scripts.includes(path));
  if (other.length)
    notes.push(
      `${other.length} other file(s) changed: ${other.sort().join(", ")}`,
    );
  if (gone.length)
    notes.push(
      `${gone.length} file(s) no longer on the CDN: ${gone.sort().join(", ")}`,
    );

  const result = {
    snapshotBuild: ours.build,
    liveBuild: live.build,
    liveHostScripts: Object.fromEntries(
      SHIPPED_HOSTS.map((host) => [host, live.hostScripts[host]]),
    ),
    filesChecked: paths.length,
    refreshNeeded: reasons.length > 0,
    reasons,
    notes,
  };
  if (args.includes("--json")) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(
      `Snapshot ${ours.build}, CDN ${live.build}, ${paths.length} files compared.`,
    );
    for (const reason of reasons) console.log(`REFRESH: ${reason}`);
    for (const note of notes) console.log(`note: ${note}`);
    if (!reasons.length)
      console.log(
        "Up to date: no host script the add-in serves differs from the CDN.",
      );
  }
  process.exitCode = reasons.length ? 1 : 0;
}

main().catch((error) => {
  console.error(`check failed: ${error.message}`);
  process.exitCode = 2;
});
