#!/usr/bin/env node
import { type Manifest, type Permissions } from "./api.js"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import assert from "node:assert/strict"
import { createHash, createPrivateKey, createPublicKey, sign, verify } from "node:crypto"
import { validateManifest } from "./validate.js"

interface Asset {
  file: string
  digest: string
  description: string
  source: string
}

interface RepositoryConfiguration {
  repository: string
  /** Shown in the app and on the page instead of the GitHub name. */
  name?: string
  description?: string
  /** Translations of the name and the description, by language tag. */
  translations?: Record<string, Record<string, string>>
  sequence: number
  expires: number
  revoked: string[]
  packages: Asset[]
}

// Generate both the signed in-app catalog and the static browsing page.
// The only inputs are reviewed release assets, metadata and the publisher key.
const [assets, pem] = process.argv.slice(2)
assert(assets && pem, "Usage: notch-repository <assets> <key.pem>")
const config: RepositoryConfiguration = JSON.parse(readFileSync("repository-config.json", "utf8"))
const {repository, name, description: about, translations, sequence, expires, revoked} = config
const text = (value: unknown, max: number) =>
  typeof value === "string" && Boolean(value.trim()) && Buffer.byteLength(value) <= max && !/[\p{Cc}\p{Cf}]/u.test(value)
const privateKey = createPrivateKey(readFileSync(pem))
const publicKey = createPublicKey(privateKey)
assert.equal(publicKey.asymmetricKeyType, "ed25519")
const { x } = publicKey.export({ format: "jwk" })
assert(x)
const key = Buffer.from(x, "base64url").toString("base64")
const official = key === "IVjWvH3B9quyR6d09ZyHTbVBZir4I4EIw3PpkWvCSAA="
assert(Number.isSafeInteger(sequence) && sequence > 0 && expires > Date.now() / 1000)
assert(/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9_][A-Za-z0-9._-]{0,99}$/.test(repository))
// The official publisher is the NotchEngine organization, signing with its own key.
assert.equal(official, repository.toLowerCase().startsWith("notchengine/"), "The NotchEngine organization and its key go together")
assert(name === undefined || text(name, 48))
assert(about === undefined || text(about, 320))
for (const [locale, entries] of Object.entries(translations ?? {})) {
  assert(/^[a-zA-Z-]{2,24}$/.test(locale))
  for (const [source, value] of Object.entries(entries)) assert((source === name || source === about) && text(value, 512))
}
assert(Object.keys(translations ?? {}).length <= 32)
assert(Array.isArray(revoked) && revoked.every(d => /^[a-f0-9]{64}$/.test(d)))
assert(config.packages.length <= 256)
const seen = new Set()
const bundles = new Map<string, Buffer>()
const packages = config.packages.map(({file, digest, description}) => {
  assert(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}\.notchplugin$/.test(file))
  const data = readFileSync(join(assets, file))
  assert(data.length <= 262144 && createHash("sha256").update(data).digest("hex") === digest)
  const envelope = JSON.parse(data.toString('utf8'))
  const payload = Buffer.from(envelope.payload, "base64")
  assert(verify(null, payload, publicKey, Buffer.from(envelope.signature, "base64")))
  const {manifest, source}: {manifest: Manifest, source: string} = JSON.parse(payload.toString('utf8'))
  assert(!seen.has(manifest.id) && !revoked.includes(digest))
  seen.add(manifest.id)
  assert(manifest.repository === repository && Buffer.byteLength(source) <= 131072)
  assert.equal(official, manifest.id.startsWith("com.boar.notch."))
  if (official) assert.equal(manifest.ownerID, 371162063)
  validateManifest(manifest, official)
  assert(typeof description === "string" && Buffer.byteLength(description) <= 320 && description.trim() && !/[\p{Cc}\p{Cf}]/u.test(description))
  const downloadURL = "packages/" + manifest.id + "-v" + manifest.version + ".notchplugin"
  if (existsSync(downloadURL)) {
    assert(readFileSync(downloadURL).equals(data), "Package changed without a version bump")
  }
  bundles.set(downloadURL, data)
  return {manifest, downloadURL, digest, key, description}
})
const metadata = {...(name !== undefined && {name}), ...(about !== undefined && {description: about}), ...(translations && {translations})}
const payload = Buffer.from(JSON.stringify({repository, ...metadata, sequence, expires, revoked, packages}))
const result = JSON.stringify({key, payload: payload.toString("base64"), signature: sign(null, payload, privateKey).toString("base64")})
assert(Buffer.byteLength(result) <= 524288)

const escape = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;")
const sections: Record<keyof Permissions, string> = {
  activity: "App activity", files: "Local files", network: "HTTPS requests", accounts: "Saved sign-ins",
  services: "Command-line tools", system: "System status"
}
const origin = "https://github.com/" + repository
const [owner, project] = repository.split("/")
const listURL = "https://" + owner!.toLowerCase() + ".github.io/" + project + "/repository.json"

function card({manifest, description}: typeof packages[number], i: number) {
  const {source} = config.packages[i]!
  assert(/^[A-Za-z0-9_-]+$/.test(source))
  const permissions = Object.entries(manifest.permissions).map(([kind, targets]) => {
    const names = targets.map((value: string) => manifest.inputs?.find(p => p.id === value)?.name ?? value)
    return '<li><b>' + sections[kind as keyof Permissions] + '</b><br>' + escape(names.join(", ")) + '</li>'
  }).join("")
  return '<article id="' + manifest.id + '"><div class="body"><div class="heading"><h2>' +
    escape(manifest.name) + '</h2><span class="version">v' + manifest.version + '</span></div><p>' + escape(description) +
    '</p><div class="links"><details><summary>Permissions</summary><ul>' + (permissions || '<li>No data access</li>') +
    '</ul></details><a aria-label="View ' + escape(manifest.name) + ' source" href="' + origin + '/tree/main/' + source + '">View source ↗</a></div></div></article>'
}
const template = readFileSync(join(import.meta.dirname, "..", "site.html"), "utf8")
const page = template.replaceAll("{{title}}", escape(name ?? repository.split("/")[0] + " plugins"))
  .replace("{{heading}}", escape(name ?? "Plugin library")).replace("{{about}}", () => about ? "<p>" + escape(about) + "</p>" : "")
  .replaceAll("{{list}}", listURL).replaceAll("{{encodedList}}", encodeURIComponent(listURL))
  .replaceAll("{{origin}}", origin).replaceAll("{{owner}}", repository.split("/")[0]!)
  .replace("{{count}}", String(packages.length)).replace("{{cards}}", () => packages.map(card).join("\n") || "<p>No plugins available.</p>")
mkdirSync("packages", {recursive: true})
for (const [path, bytes] of bundles) if (!existsSync(path)) writeFileSync(path, bytes, {flag: "wx"})
writeFileSync("index.html", page)
writeFileSync("repository.json", result)
writeFileSync(".nojekyll", "")
console.log("Generated the website and signed repository", repository, "at sequence", sequence)
