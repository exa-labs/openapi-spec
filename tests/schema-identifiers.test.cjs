const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");

function run(file) {
  const result = spawnSync(
    process.execPath,
    [require.resolve("tsx/cli"), path.join(root, "validate-openapi.ts"), file],
    { cwd: root, encoding: "utf8" }
  );
  assert.ifError(result.error);
  return { status: result.status, output: result.stdout + result.stderr };
}

function withSpec(schemas, callback) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openapi-validator-"));
  try {
    const file = path.join(dir, "spec.json");
    const spec = {
      openapi: "3.1.0",
      info: { title: "Test", version: "1.0.0" },
      paths: {
        "/test": {
          get: {
            responses: {
              "200": {
                description: "OK",
                content: {
                  "application/json": {
                    schema: { $ref: "#/components/schemas/" + Object.keys(schemas)[0] },
                  },
                },
              },
            },
          },
        },
      },
      components: { schemas },
    };
    fs.writeFileSync(file, JSON.stringify(spec));
    callback(run(file));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

for (const file of ["exa-openapi-spec.yaml", "exa-websets-spec.yaml"]) {
  test(file + " passes validation", () => {
    const result = run(path.join(root, file));
    assert.equal(result.status, 0, result.output);
  });
}

for (const keyword of ["id", "$id"]) {
  test("reports duplicate " + keyword + " identifiers in union branches", () => {
    withSpec(
      {
        Monitor: {
          oneOf: [
            { type: "object", [keyword]: "Monitor", required: ["url"], properties: { url: { type: "string" } } },
            { type: "object", [keyword]: "Monitor", required: ["urls"], properties: { urls: { type: "array" } } },
          ],
        },
      },
      (result) => {
        assert.equal(result.status, 1, result.output);
        assert.match(result.output, /Duplicate schema identifier 'Monitor'/);
        assert.match(result.output, /Monitor\.oneOf\[1\]/);
      }
    );
  });
}

test("accepts distinct identifiers and instance data with repeated id fields", () => {
  const sample = { id: "same", nested: [{ id: "same" }, { id: "same" }] };
  withSpec(
    {
      Monitor: {
        type: "object",
        properties: {
          id: { type: "string" },
          default: { type: "string" },
          examples: { type: "string" },
        },
        example: sample,
        examples: [sample],
        default: sample,
        oneOf: [
          { type: "object", $id: "https://example.com/one" },
          { type: "object", $id: "https://example.com/two" },
        ],
      },
    },
    (result) => assert.equal(result.status, 0, result.output)
  );
});

test("preserves the URL monitor requirement to specify url or urls", () => {
  const yaml = require("js-yaml");
  const spec = yaml.load(fs.readFileSync(path.join(root, "exa-openapi-spec.yaml"), "utf8"));
  for (const name of ["UrlMonitor", "CreateUrlMonitorParameters", "CreateUrlMonitorResponse"]) {
    const branches = spec.components.schemas[name].oneOf;
    assert.equal(branches.length, 2);
    assert.ok(branches[0].required.includes("url"));
    assert.ok(!branches[0].required.includes("urls"));
    assert.ok(branches[1].required.includes("urls"));
    assert.ok(!branches[1].required.includes("url"));
    for (const branch of branches) {
      assert.equal(branch.additionalProperties, false);
    }
  }
});
