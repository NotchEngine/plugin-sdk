# NotchEngine Plugin SDK

Create a TypeScript plugin with Node.js 24.2 or later and npm.

```sh
npx github:NotchEngine/plugin-sdk my-plugin
cd my-plugin
npm test
npm run dev
```

The command creates a project and installs its dependencies. Pass `--skip-install` to generate only the files. A nonempty directory is never overwritten. To pin the generator, use `npx github:NotchEngine/plugin-sdk#v1.0.0 my-plugin`.

Edit `main.ts`, declare permissions and settings in `manifest.json`, and update `fixtures.json` to test your page locally. Replace the example publisher and numeric GitHub IDs before signing. Run previews only for code you trust.

[Settings](docs/guide.md#settings) · [Selectable groups](docs/guide.md#selectable-groups) · [Types](src/api.ts) · [Publishing](docs/guide.md#publish-a-repository) · [Examples](https://github.com/NotchEngine/plugins)

## SDK development

Run `npm ci` and `npm test` in this checkout. The SDK uses strict TypeScript and bundles plugin modules with esbuild.
