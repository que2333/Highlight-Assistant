import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { releaseNotes, publishRelease } from "./publish-release.mjs";

test("publishes only the matching version's notes", () => {
  assert.equal(releaseNotes("# 更新记录\n\n## 0.4.2\n\n- 新增版本检查\n\n## 0.4.1\n\n- 旧版功能\n", "0.4.2"), "- 新增版本检查");
});

test("handles Windows line endings and refuses missing notes", () => {
  assert.equal(releaseNotes("## 0.4.2\r\n\r\n修复\r\n", "0.4.2"), "修复");
  assert.throws(() => releaseNotes("## 0.4.2\n\n", "0.4.2"), /Missing/);
  assert.throws(() => releaseNotes("## 0.4.1\n旧版", "0.4.2"), /Missing/);
  assert.throws(() => releaseNotes("## 0.4.2", "0.4.2"), /Missing/);
});

async function artifacts(run) {
  const root = resolve(tmpdir());
  const directory = await mkdtemp(join(root, "highlight-release-test-"));
  try {
    const { version } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
    await mkdir(join(directory, "bundle", "nsis"), { recursive: true });
    const bytes = Buffer.alloc(1100); bytes.write("MZ");
    await writeFile(join(directory, "划词助手.exe"), bytes);
    await writeFile(join(directory, "bundle", "nsis", `划词助手_${version}_x64-setup.exe`), bytes);
    await run(directory);
  } finally {
    if (!resolve(directory).startsWith(root + sep)) throw new Error("Unexpected test directory");
    await rm(directory, { recursive: true, force: true });
  }
}

function mockGithub({ uploadFails = false, published = false } = {}) {
  const calls = [];
  const missing = () => { throw Object.assign(new Error("Not found"), { status: 404 }); };
  const record = name => async params => { calls.push({ name, params }); return { data: { id: 10, html_url: "release-page", name: params.name } }; };
  return { calls, github: { rest: {
    git: { getRef: missing },
    repos: {
      getReleaseByTag: published ? async () => ({ data: { id: 1, draft: false } }) : missing,
      createRelease: record("create"),
      listReleaseAssets: async () => ({ data: [] }),
      uploadReleaseAsset: uploadFails ? async () => { throw new Error("Upload failed"); } : record("upload"),
      updateRelease: record("publish"),
    },
  } } };
}

const context = { repo: { owner: "que2333", repo: "Highlight-Assistant" }, sha: "tested-commit" };
const core = { notice: () => {} };

test("publishes a draft only after both executables and checksums upload", async () => {
  await artifacts(async directory => {
    const { github, calls } = mockGithub();
    await publishRelease({ github, context, core, directory });
    assert.deepEqual(calls.map(call => call.name), ["create", "upload", "upload", "upload", "publish"]);
    assert.equal(calls[0].params.draft, true);
    assert.equal(calls[0].params.target_commitish, context.sha);
    assert.equal(calls[1].params.name, "Highlight-Assistant.exe");
    assert.equal(calls[1].params.label, "划词助手.exe");
    assert.match(calls[2].params.name, /^Highlight-Assistant_\d+\.\d+\.\d+_x64-setup\.exe$/);
    assert.equal(calls.at(-2).params.name, "SHA256SUMS.txt");
    assert.equal(calls.at(-1).params.draft, false);
  });
});

test("a renamed release asset cannot publish an update with a broken download", async () => {
  await artifacts(async directory => {
    const { github, calls } = mockGithub();
    github.rest.repos.uploadReleaseAsset = async () => ({ data: { name: "default.exe" } });
    await assert.rejects(publishRelease({ github, context, core, directory }), /name was changed/);
    assert.equal(calls.some(call => call.name === "publish"), false);
  });
});

test("upload failure cannot publish an incomplete release", async () => {
  await artifacts(async directory => {
    const { github, calls } = mockGithub({ uploadFails: true });
    await assert.rejects(publishRelease({ github, context, core, directory }), /Upload failed/);
    assert.deepEqual(calls.map(call => call.name), ["create"]);
  });
});

test("an already published version is never overwritten", async () => {
  await artifacts(async directory => {
    const { github, calls } = mockGithub({ published: true });
    await assert.rejects(publishRelease({ github, context, core, directory }), /already published/);
    assert.deepEqual(calls, []);
  });
});
