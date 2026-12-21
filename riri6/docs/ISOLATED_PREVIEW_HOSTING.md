# RiRi 6.0 Isolated Preview Hosting

## Safety rule

The repository's existing GitHub Pages site is currently published from the `main` branch at the project root. Do not switch that existing Pages site to GitHub Actions for RiRi 6.0: doing so could replace the RiRi 5.0 site.

RiRi 6.0 previews must use a separate hosting project and separate hostname. Do not change, deploy, or bind the production Worker `riri-ai-backend`.

## Static preview directories

- Studio: `riri6/apps/studio/index.html`
- Business HQ: `riri6/apps/business-hq/index.html`

Both are standalone development-preview HTML pages. They are not complete production-connected applications.

## Cloudflare Pages setup (owner action)

Create a **new Cloudflare Pages project** dedicated to RiRi 6.0 preview. Do not reuse or edit the existing RiRi 5.0 Pages project or production Worker.

Connect repository `Rishiriya927/riri-ai-studio-` and set:

- Production branch: `riri-6.0-development`
- Build command: leave empty (static HTML)
- Build output directory: `riri6/apps`

The output directory above exposes the app paths:
- `/studio/` (if the project root is configured to publish the Studio folder separately)
- `/business-hq/`

For the simplest separate preview project, publish a small staging root containing the two app folders as `studio/index.html` and `business-hq/index.html`. Do not change the existing GitHub Pages configuration.

After Cloudflare assigns the new project's `pages.dev` hostname, verify both routes before sharing links.

## Limitations

These pages are currently UI previews. Do not enter production credentials or assume backend features are connected. Configure only isolated development API resources after their separation and access controls have been verified.
