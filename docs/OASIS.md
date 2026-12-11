# OASIS

OASIS images are recipes for the software of the period PC: a manifest names the world a program needs, the machine, and layers fetched from where their authors published them. MIRAGE runs them.

OASIS has its own repositories since 2026-12-11:

- [jfrelat-lab/oasis](https://github.com/jfrelat-lab/oasis): the format ([its docs/OASIS.md](https://github.com/jfrelat-lab/oasis/blob/main/docs/OASIS.md)), the `oasis` command, the pages and the site, [oasis-images.pages.dev](https://oasis-images.pages.dev).
- [jfrelat-lab/oasis-images](https://github.com/jfrelat-lab/oasis-images): the hub, one manifest per image.

What stays here is the machine's side: reading and running an image, as Docker's engine unpacks one. That is `src/oasis-layers.js`, `oasis-web.js`, `oasis-docker.js`, `oasis-home.js` and `oasis-components.js` in a page, `src/prism/layer.js` for a `prism` layer, and `tools/oasis.mjs` in Node. They read the hub through `tools/oasis-hub.mjs`: `$OASIS_IMAGES`, else a checkout of oasis-images beside MIRAGE's. MIRAGE's tests and tools that run images need that checkout:

```bash
git clone https://github.com/jfrelat-lab/oasis-images ../oasis-images
```
