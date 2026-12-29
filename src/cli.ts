#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, watch, writeFileSync } from "node:fs"
import { applyInputs, inputEntry } from "./inputs.js"
import { createProject } from "./create.js"
import { dirname, join, resolve } from "node:path"
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from "node:crypto"
import { createRequire } from "node:module"
import { spawnSync } from "node:child_process"
import type { KeyObject } from "node:crypto"
import type { Fixture, Manifest, Page } from "./api.js"
import { buildSync } from "esbuild"
import { Script } from "node:vm"
import assert from "node:assert/strict"
import { resolveSettings, validateManifest, validatePage } from "./validate.js"

const [command, target = ".", key, output, flag] = process.argv.slice(2)
const dir = resolve(target)
const read = (name: string) => readFileSync(join(dir, name), "utf8")
function publicKey(privateKey: KeyObject) {
  const { x } = createPublicKey(privateKey).export({ format: "jwk" })
  assert(x)
  return Buffer.from(x, "base64url").toString("base64")
}

const require = createRequire(import.meta.url)
const compiler = join(dirname(require.resolve("typescript/package.json")), "bin", "tsc")

function build() {
  const manifest: Manifest = JSON.parse(read("manifest.json"))
  if (existsSync(join(dir, "inputs.json"))) applyInputs(manifest, JSON.parse(read("inputs.json")))
  if (existsSync(join(dir, "translations.json"))) manifest.translations = JSON.parse(read("translations.json"))
  validateManifest(manifest, process.argv.includes("--official"))
  const inputs = manifest.inputs ?? []
  const transforms = inputs.map(p => "inputs/" + p.id + ".ts")
  // Keep the type environment independent of local DOM and Node declarations.
  const check = spawnSync(process.execPath, [compiler, "--ignoreConfig", "--noEmit", "--strict",
    "--noUncheckedIndexedAccess", "--exactOptionalPropertyTypes", "--verbatimModuleSyntax",
    "--target", "ES2022", "--module", "preserve", "--moduleResolution", "bundler",
    "--lib", "ES2022", "--types", "@notchengine/plugin-sdk", "main.ts", ...transforms
  ], { cwd: dir, stdio: "inherit" })

  if (check.error) throw check.error
  if (check.status !== 0) throw new Error("TypeScript check failed")

  return { manifest, source: bundle('import { render } from "./main.ts"; globalThis.render = render'),
    ...(inputs.length ? {transform: bundle(inputEntry(inputs))} : {}) }
}

function bundle(contents: string) {
  const result = buildSync({
    stdin: {
      contents,
      resolveDir: dir,
      sourcefile: "entry.js"
    },
    absWorkingDir: dir,
    bundle: true,
    platform: "neutral",
    target: "es2022",
    format: "iife",
    charset: "utf8",
    legalComments: "inline",
    write: false,
    metafile: true,
    logLevel: "silent"
  })
  assert(Object.values(result.metafile.outputs).every(o => o.imports.length === 0))
  const source = result.outputFiles[0]!.text
  assert(Buffer.byteLength(source) <= 131072 && !source.includes("\0"))
  new Script('"use strict";\n' + source, { filename: "main.js" })
  return source
}

// For the author's own code only. The host uses a separate sandboxed runtime.
function test() {
  const { manifest, source, transform } = build()
  if (transform) {
    const fixtures: {input: unknown, expected: unknown}[] = JSON.parse(read("transform-fixtures.json"))
    assert(fixtures.length)
    for (const {input, expected} of fixtures) {
      const script = new Script(transform + "\nJSON.stringify(render(" + JSON.stringify(input) + "))")
      const output = script.runInNewContext({}, {timeout: 100, microtaskMode: "afterEvaluate"})
      assert.deepEqual(JSON.parse(output), expected)
    }
    console.log(fixtures.length, "transform fixtures passed")
  }
  for (const fixture of JSON.parse(read("fixtures.json")) as Fixture[]) {
    const input = { ...fixture.input, settings: resolveSettings(manifest, fixture.input.settings) }
    const script = new Script('"use strict";\n' + source + "\nJSON.stringify(render(" + JSON.stringify(input) + "))", { filename: "main.ts" })
    const start = performance.now()
    const result = script.runInNewContext({}, { timeout: 100, microtaskMode: "afterEvaluate" })
    assert(Buffer.byteLength(result) <= 65536)
    const page: Page = JSON.parse(result)
    validatePage(page)
    assert.equal(page.rows.length, fixture.rows)
    if (fixture.expected) assert.deepEqual(page, fixture.expected)
    console.log((performance.now() - start).toFixed(2) + " ms", result)
  }
}

function main() {
  switch (command) {
    case "create":
      assert(process.argv[3], "Give a project directory")
      createProject(dir, false)
      break
    case "keygen": {
      assert(process.argv[3], "Give a private key path outside the repository")
      mkdirSync(dirname(dir), { mode: 0o700, recursive: true })
      const { privateKey } = generateKeyPairSync("ed25519")
      writeFileSync(dir, privateKey.export({ type: "pkcs8", format: "pem" }), { flag: "wx", mode: 0o600 })
      console.log(publicKey(privateKey))
      break
    }
    case "dev": {
      const run = () => { try { test() } catch (error) { console.error(error instanceof Error ? error.message : error) } }
      let timeout: ReturnType<typeof setTimeout> | undefined
      run()
      watch(dir, { recursive: true }, (_, file) => {
        if (!file || /(^|\/)(node_modules|\.git)\//.test(file) || !/\.(ts|json)$/.test(file)) return
        clearTimeout(timeout)
        timeout = setTimeout(run, 120)
      })
      break
    }
    case "check": build(); break
    case "test": test(); break
    case "pack": {
      assert(key && output && (!flag || flag === "--official"), "pack <folder> <key.pem> <file.notchplugin> [--official]")
      // Packaging never executes plugin code in the signing process.
      const payload = Buffer.from(JSON.stringify(build()))
      const privateKey = createPrivateKey(readFileSync(key))
      assert.equal(privateKey.asymmetricKeyType, "ed25519")
      const data = Buffer.from(JSON.stringify({
        payload: payload.toString("base64"),
        signature: sign(null, payload, privateKey).toString("base64")
      }))
      assert(data.length <= 262144)
      writeFileSync(output, data)
      console.log("Public key", publicKey(privateKey))
      console.log("SHA-256", createHash("sha256").update(data).digest("hex"))
      break
    }
    default:
      throw new Error("Use create, check, dev, test, keygen or pack")
  }
}

try { main() } catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
}
