# @flareapp/nextjs

Next.js plugin for [Flare](https://flareapp.io) that uploads client and server sourcemaps after each production build. It works with Turbopack and webpack.

## Installation

```bash
npm install @flareapp/nextjs
```

## Quick start

Wrap your Next.js config with `withFlareSourcemaps` in `next.config.mjs`:

```js
import { withFlareSourcemaps } from '@flareapp/nextjs';

export default withFlareSourcemaps(
    {
        // your normal Next.js config
    },
    {
        apiKey: process.env.FLARE_KEY,
    },
);
```

This will:

- Enable `productionBrowserSourceMaps` and `experimental.serverSourceMaps`, unless you set them to `false`.
- Upload the client, server and edge sourcemaps to Flare after each `next build`.
- Put the sourcemap version in your bundles, so Flare can match each error to its sourcemaps.
- Remove the client `.map` files from the build output. The server maps stay on disk.

On Next.js 15.4 and later, the upload runs in the `compiler.runAfterProductionCompile` hook, and the version comes from `compiler.define`. This works with Turbopack, the default bundler since Next.js 16, and with `next build --webpack`. If you already use these options, the plugin keeps your values.

On older versions of Next.js, the plugin adds `@flareapp/webpack` to the webpack config instead.

## Options

| Option             | Type      | Default                              | Description                                     |
| ------------------ | --------- | ------------------------------------ | ----------------------------------------------- |
| `apiKey`           | `string`  | (required)                           | Your Flare API key                              |
| `apiEndpoint`      | `string`  | `https://flareapp.io/api/sourcemaps` | Sourcemap upload endpoint                       |
| `version`          | `string`  | random UUID                          | Sourcemap version identifier                    |
| `removeSourcemaps` | `boolean` | `true`                               | Delete the client `.map` files after upload     |
| `runInDevelopment` | `boolean` | `false`                              | Upload in development builds (Next.js < 15.4)   |
| `publicPath`       | `string`  | `<assetPrefix or basePath>/_next/`   | Override the public path prepended to filenames |

After the upload, the plugin deletes the client `.map` files, so browsers cannot download your source code:

- A map that uploaded is deleted.
- A map that no bundle names (for example a CSS map) is deleted. It can never upload.
- A map with a failed upload stays, so you can try again.

Without an `apiKey`, the plugin does not turn on `productionBrowserSourceMaps`.

## Error tracking

For catching and reporting React errors in your Next.js app, use `@flareapp/react` alongside this plugin:

```bash
npm install @flareapp/js @flareapp/react
```

## Compatibility

- Next.js 13+
- Turbopack builds need Next.js 15.4+

## Documentation

Full documentation is available at [flareapp.io/docs/javascript/general/resolving-bundled-code](https://flareapp.io/docs/javascript/general/resolving-bundled-code).

## License

The MIT License (MIT). Please see [License File](../../LICENSE.md) for more information.
