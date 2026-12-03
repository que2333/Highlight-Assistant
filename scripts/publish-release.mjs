import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";

export function releaseNotes(changelog, version) {
  const sections = changelog.replace(/\r\n/g, "\n").split(/^## /m);
  const entry = sections.find(section => section.split("\n", 1)[0].trim() === version);
  const lineEnd = entry?.indexOf("\n") ?? -1;
  const notes = lineEnd < 0 ? "" : entry.slice(lineEnd + 1).trim();
  if (!notes) throw new Error(`Missing changelog entry for ${version}`);
  return notes;
}

export async function publishRelease({ github, context, core, directory }) {
  const { version } = JSON.parse(await readFile("package.json", "utf8"));
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("Only stable versions can be published");
  const body = releaseNotes(await readFile("CHANGELOG.md", "utf8"), version);
  const tag = `v${version}`;
  const files = [join(directory, "划词助手.exe"), join(directory, "bundle", "nsis", `划词助手_${version}_x64-setup.exe`)];
  const assets = await Promise.all(files.map(async (path, index) => {
    const data = await readFile(path);
    if (data.length < 1024 || data[0] !== 0x4d || data[1] !== 0x5a) throw new Error(`Invalid executable: ${path}`);
    return { name: index === 0 ? "Highlight-Assistant.exe" : `Highlight-Assistant_${version}_x64-setup.exe`, label: path.split(/[\\/]/).pop(), data, digest: createHash("sha256").update(data).digest("hex") };
  }));
  const manifest = Buffer.from(assets.map(asset => `${asset.digest}  ${asset.name}`).join("\n") + "\n");
  assets.push({ name: "SHA256SUMS.txt", data: manifest, digest: createHash("sha256").update(manifest).digest("hex") });
  let release;
  try { release = (await github.rest.repos.getReleaseByTag({ ...context.repo, tag })).data; }
  catch (error) { if (error.status !== 404) throw error; }
  if (release && !release.draft) throw new Error(`${tag} is already published; use a new version`);
  if (release && release.target_commitish !== context.sha) throw new Error("Draft release targets a different commit");
  if (!release) {
    let existingTag;
    try { existingTag = await github.rest.git.getRef({ ...context.repo, ref: `tags/${tag}` }); }
    catch (error) { if (error.status !== 404) throw error; }
    if (existingTag) throw new Error(`${tag} already exists; refusing to reuse it`);
    release = (await github.rest.repos.createRelease({ ...context.repo, tag_name: tag, target_commitish: context.sha, name: `划词助手 v${version}`, body, draft: true, prerelease: false })).data;
  }
  const existingAssets = (await github.rest.repos.listReleaseAssets({ ...context.repo, release_id: release.id })).data;
  for (const asset of assets) {
    const existing = existingAssets.find(item => item.name === asset.name);
    if (existing) {
      if (existing.state === "uploaded" && existing.size === asset.data.length && existing.digest === `sha256:${asset.digest}`) continue;
      throw new Error(`An unverified asset already exists: ${asset.name}`);
    }
    const uploaded = (await github.rest.repos.uploadReleaseAsset({ ...context.repo, release_id: release.id, name: asset.name, label: asset.label ?? asset.name, data: asset.data, headers: { "content-type": asset.name.endsWith(".exe") ? "application/octet-stream" : "text/plain", "content-length": asset.data.length } })).data;
    if (uploaded.name !== asset.name) throw new Error(`Release asset name was changed: ${asset.name}`);
  }
  const published = (await github.rest.repos.updateRelease({ ...context.repo, release_id: release.id, body, draft: false, make_latest: "true" })).data;
  core.notice(`Published ${published.html_url}`);
}
