import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";

const REPO = process.env.GITHUB_REPOSITORY;
const EVENT = process.env.GITHUB_EVENT_NAME;
const SUMMARY = process.env.GITHUB_STEP_SUMMARY;
const BASE_BRANCH = "main";
const VERSION_BRANCH = "changeset-release/main";
const VERSION_PR_TITLE = "chore: version packages";
const BOT_EMAIL_MARKER = "github-actions[bot]";
const RELEASE_HOUR_ET = 8;
const POLL_SECONDS = Number(process.env.POLL_SECONDS ?? 90);
const TIMEOUT_MINUTES = Number(process.env.TIMEOUT_MINUTES ?? 180);
const REDISPATCH_AFTER_MS = 10 * 60 * 1000;
const GREEN_CONCLUSIONS = new Set(["success", "skipped", "neutral"]);
const BUMP_ORDER = ["patch", "minor", "major"];

const DISPATCHED_WORKFLOWS = [
  "ci.yml",
  "format.yml",
  "unit-tests-langchain-core.yml",
  "unit-tests-langchain.yml",
  "unit-tests-integrations.yml",
  "test-exports.yml",
  "compatibility.yml",
  "platform-compatibility.yml",
];

const REQUIRED_CHECK_RUNS = [
  "CodeQL",
  "Corridor Review",
  "Socket Security: Project Report",
  "Socket Security: Pull Request Alerts",
];

const REQUIRED_STATUSES = ["Vercel – langchainjs-api-refs"];

function run(cmd, args) {
  return execFileSync(cmd, args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "inherit"],
  }).trim();
}

function ghJson(args) {
  return JSON.parse(run("gh", args));
}

function ghPages(path, key) {
  const pages = ghJson(["api", "--paginate", "--slurp", path]);
  return pages.flatMap((page) => page[key] ?? []);
}

function git(args) {
  return run("git", args);
}

function report(markdown) {
  console.log(markdown);
  if (SUMMARY) appendFileSync(SUMMARY, `${markdown}\n`);
}

function finish(message) {
  report(message);
  process.exit(0);
}

function fail(message) {
  report(message);
  console.log(`::error::${message.split("\n")[0]}`);
  process.exit(1);
}

function easternHour(date = new Date()) {
  return Number(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      hour: "numeric",
      hourCycle: "h23",
    }).format(date)
  );
}

function parseVersion(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version ?? "");
  return match ? match.slice(1).map(Number) : null;
}

function bumpLevel(from, to) {
  const a = parseVersion(from);
  const b = parseVersion(to);
  if (!a || !b) return null;
  if (b[0] === a[0] + 1 && b[1] === 0 && b[2] === 0) return "major";
  if (b[0] === a[0] && b[1] === a[1] + 1 && b[2] === 0) return "minor";
  if (b[0] === a[0] && b[1] === a[1] && b[2] === a[2] + 1) return "patch";
  return null;
}

function readJsonAt(sha, file) {
  try {
    return JSON.parse(git(["show", `${sha}:${file}`]));
  } catch {
    return null;
  }
}

function findVersionPr() {
  const prs = ghJson([
    "pr",
    "list",
    "--repo",
    REPO,
    "--base",
    BASE_BRANCH,
    "--head",
    VERSION_BRANCH,
    "--state",
    "open",
    "--json",
    "number,title,url,headRefOid,isDraft,isCrossRepository",
  ]);
  return prs.find((pr) => !pr.isCrossRepository) ?? null;
}

function fetchRefs(sha) {
  git([
    "fetch",
    "--no-tags",
    "--quiet",
    "origin",
    `+refs/heads/${BASE_BRANCH}:refs/remotes/origin/${BASE_BRANCH}`,
    `+refs/heads/${VERSION_BRANCH}:refs/remotes/origin/${VERSION_BRANCH}`,
  ]);
  try {
    git(["cat-file", "-e", `${sha}^{commit}`]);
  } catch {
    git(["fetch", "--no-tags", "--quiet", "origin", sha]);
  }
}

function checkProvenance(sha) {
  const authorEmail = git(["log", "-1", "--format=%ae", sha]);
  if (!authorEmail.includes(BOT_EMAIL_MARKER)) {
    return { fatal: `head commit was authored by ${authorEmail}` };
  }
  const mainSha = ghJson(["api", `repos/${REPO}/git/ref/heads/${BASE_BRANCH}`])
    .object.sha;
  const parent = git(["rev-parse", `${sha}^`]);
  const ahead = Number(git(["rev-list", "--count", `${mainSha}..${sha}`]));
  if (parent !== mainSha || ahead !== 1) {
    return {
      stale: `the version PR is not one commit on top of ${BASE_BRANCH} (${mainSha.slice(0, 9)})`,
    };
  }
  return { base: parent };
}

function classify(base, sha) {
  const files = git([
    "diff",
    "--name-only",
    base,
    sha,
    "--",
    ":(glob)libs/**/package.json",
  ])
    .split("\n")
    .filter(Boolean);
  const bumps = [];
  const invalid = [];
  for (const file of files) {
    const next = readJsonAt(sha, file);
    if (!next || next.private) continue;
    const previous = readJsonAt(base, file);
    if (previous?.version === next.version) continue;
    const level = previous ? bumpLevel(previous.version, next.version) : null;
    const entry = {
      name: next.name,
      from: previous?.version ?? "(new)",
      to: next.version,
      level,
    };
    (level ? bumps : invalid).push(entry);
  }
  const highest = bumps.reduce(
    (max, bump) =>
      BUMP_ORDER.indexOf(bump.level) > BUMP_ORDER.indexOf(max)
        ? bump.level
        : max,
    null
  );
  return { bumps, invalid, highest };
}

function bumpTable(entries) {
  return [
    "| Package | From | To | Bump |",
    "| --- | --- | --- | --- |",
    ...entries.map(
      (e) => `| ${e.name} | ${e.from} | ${e.to} | ${e.level ?? "invalid"} |`
    ),
  ].join("\n");
}

function workflowPath(workflow) {
  return `.github/workflows/${workflow}`;
}

function latestDispatchRuns(sha) {
  const runs = ghPages(
    `repos/${REPO}/actions/runs?event=workflow_dispatch&head_sha=${sha}&per_page=100`,
    "workflow_runs"
  );
  const latest = new Map();
  for (const workflowRun of runs) {
    const path = workflowRun.path.split("@")[0];
    if (!latest.has(path) || workflowRun.id > latest.get(path).id) {
      latest.set(path, workflowRun);
    }
  }
  return latest;
}

function ensureDispatched(sha, dispatchedAt) {
  const runs = latestDispatchRuns(sha);
  for (const workflow of DISPATCHED_WORKFLOWS) {
    if (runs.has(workflowPath(workflow))) continue;
    const key = `${sha}:${workflow}`;
    const last = dispatchedAt.get(key);
    if (last && Date.now() - last < REDISPATCH_AFTER_MS) continue;
    console.log(`Dispatching ${workflow} on ${VERSION_BRANCH} (${sha})`);
    run("gh", [
      "workflow",
      "run",
      workflow,
      "--repo",
      REPO,
      "--ref",
      VERSION_BRANCH,
    ]);
    dispatchedAt.set(key, Date.now());
  }
}

function evaluate(sha) {
  const red = [];
  const pending = [];

  const runs = latestDispatchRuns(sha);
  for (const workflow of DISPATCHED_WORKFLOWS) {
    const workflowRun = runs.get(workflowPath(workflow));
    if (!workflowRun) {
      pending.push(`${workflow} (not started)`);
    } else if (workflowRun.status !== "completed") {
      pending.push(`${workflow} (${workflowRun.status})`);
    } else if (workflowRun.conclusion !== "success") {
      red.push(
        `${workflow}: ${workflowRun.conclusion} ${workflowRun.html_url}`
      );
    }
  }

  const checkRuns = ghPages(
    `repos/${REPO}/commits/${sha}/check-runs?per_page=100`,
    "check_runs"
  );
  for (const check of checkRuns) {
    if (check.status !== "completed") {
      pending.push(`${check.name} (${check.status})`);
    } else if (!GREEN_CONCLUSIONS.has(check.conclusion)) {
      red.push(`${check.name}: ${check.conclusion} ${check.html_url}`);
    }
  }
  for (const name of REQUIRED_CHECK_RUNS) {
    if (!checkRuns.some((check) => check.name === name)) {
      pending.push(`${name} (missing)`);
    }
  }

  const { statuses } = ghJson(["api", `repos/${REPO}/commits/${sha}/status`]);
  for (const status of statuses) {
    if (status.state === "pending") {
      pending.push(`${status.context} (pending)`);
    } else if (status.state !== "success") {
      red.push(`${status.context}: ${status.state} ${status.target_url}`);
    }
  }
  for (const context of REQUIRED_STATUSES) {
    if (!statuses.some((status) => status.context === context)) {
      pending.push(`${context} (missing)`);
    }
  }

  return { red, pending };
}

function mergeAndRelease(pr, sha) {
  run("gh", [
    "pr",
    "merge",
    String(pr.number),
    "--repo",
    REPO,
    "--squash",
    "--match-head-commit",
    sha,
  ]);
  run("gh", [
    "workflow",
    "run",
    "release.yml",
    "--repo",
    REPO,
    "--ref",
    BASE_BRANCH,
    "-f",
    "release=true",
  ]);
}

async function main() {
  const deadline = Date.now() + TIMEOUT_MINUTES * 60 * 1000;
  const patchWindowOpen =
    EVENT === "schedule" && easternHour() === RELEASE_HOUR_ET;
  const dispatchedAt = new Map();
  let classifiedSha = null;
  let classification = null;
  let lastWaiting = "";

  for (;;) {
    const pr = findVersionPr();
    if (!pr) finish("No open version PR; nothing to release.");
    if (pr.title !== VERSION_PR_TITLE) {
      finish(`${pr.url} is titled "${pr.title}"; leaving it for a human.`);
    }
    if (pr.isDraft) finish(`${pr.url} is a draft; leaving it for a human.`);

    const sha = pr.headRefOid;
    fetchRefs(sha);
    const provenance = checkProvenance(sha);
    if (provenance.fatal) {
      fail(`Not merging ${pr.url}: ${provenance.fatal}.`);
    }

    if (provenance.stale) {
      console.log(`Waiting: ${provenance.stale}.`);
    } else {
      if (classifiedSha !== sha) {
        classification = classify(provenance.base, sha);
        classifiedSha = sha;
        const rows = [...classification.bumps, ...classification.invalid];
        report(`### ${pr.url} at ${sha.slice(0, 9)}\n\n${bumpTable(rows)}\n`);
      }
      const { bumps, invalid, highest } = classification;
      if (invalid.length) {
        fail(
          `Unexpected version changes; not merging:\n\n${bumpTable(invalid)}`
        );
      }
      if (!bumps.length) finish("The version PR bumps no public packages.");
      if (highest === "major") {
        finish("Major version bump: leaving the version PR for human review.");
      }
      if (highest === "patch" && !patchWindowOpen) {
        finish(
          `Patch-only release: waiting for the ${RELEASE_HOUR_ET}:00 America/New_York run.`
        );
      }

      ensureDispatched(sha, dispatchedAt);
      const { red, pending } = evaluate(sha);
      if (red.length) {
        const list = red.map((item) => `- ${item}`).join("\n");
        fail(`Checks failed on ${sha.slice(0, 9)}; not merging:\n\n${list}`);
      }
      if (!pending.length) {
        mergeAndRelease(pr, sha);
        finish(
          `Merged ${pr.url} (${highest} release) and started the production release.`
        );
      }
      const waiting = pending.join(", ");
      if (waiting !== lastWaiting) {
        console.log(`Waiting on: ${waiting}`);
        lastWaiting = waiting;
      }
    }

    if (Date.now() > deadline) {
      fail(`Timed out after ${TIMEOUT_MINUTES} minutes waiting on ${pr.url}.`);
    }
    await sleep(POLL_SECONDS * 1000);
  }
}

await main();
