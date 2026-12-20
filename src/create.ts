#!/usr/bin/env node
import { spawnSync } from "node:child_process"
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { basename, join, resolve } from "node:path"
import type { Manifest } from "./api.js"

const usage = "npx github:NotchEngine/plugin-sdk my-plugin [--skip-install]"

export function createProject(dir: string, install: boolean) {
  const folder = basename(dir)
  const slug = folder.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 46) || "my-plugin"
  if (existsSync(dir)) {
    if (!lstatSync(dir).isDirectory() || readdirSync(dir).length) throw new Error("Choose a new or empty directory")
  } else {
    mkdirSync(dir, { recursive: true })
  }
  const template = join(import.meta.dirname, "..", "template")
  for (const entry of readdirSync(template)) {
    cpSync(join(template, entry), join(dir, entry), { recursive: true, force: false, errorOnExist: true })
  }
  const metadata = join(dir, "package.json")
  const manifest = join(dir, "manifest.json")
  const pkg = JSON.parse(readFileSync(metadata, "utf8"))
  const plugin: Manifest = JSON.parse(readFileSync(manifest, "utf8"))
  pkg.name = slug
  plugin.id = "dev.example." + slug
  plugin.name = slug.split("-").map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(" ")
  plugin.repository = "example/" + slug
  writeFileSync(metadata, JSON.stringify(pkg, null, 2) + "\n")
  writeFileSync(manifest, JSON.stringify(plugin, null, 2) + "\n")
  writeFileSync(join(dir, ".gitignore"), "node_modules/\n*.pem\n*.key\n*.notchplugin\n.DS_Store\n", { flag: "wx" })

  console.log("Created", dir)
  if (install) {
    const npm = process.env.npm_execpath
    const args = ["install", "--no-audit", "--no-fund"]
    const result = npm && basename(npm) === "npm-cli.js"
      ? spawnSync(process.execPath, [npm, ...args], {cwd: dir, stdio: "inherit"})
      : spawnSync("npm", args, {cwd: dir, stdio: "inherit"})
    if (result.status !== 0) throw new Error("Project created. Run npm install in the new directory to retry.")
  }
  console.log(install ? "Run npm test or npm run dev inside the project." : "Run npm install and npm test inside the project.")
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  if (args[0] === "create") args.shift()
  const targets = args.filter(arg => arg !== "--skip-install")
  if (args.includes("--help") || args.includes("-h")) {
    console.log(usage)
  } else if (targets.length !== 1 || !targets[0] || targets[0].startsWith("-")) {
    console.error(usage)
    process.exitCode = 1
  } else {
    try {
      createProject(resolve(targets[0]), !args.includes("--skip-install"))
    } catch (error) {
      console.error(error instanceof Error ? error.message : error)
      process.exitCode = 1
    }
  }
}
