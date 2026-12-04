# Website-prototype-

## Cloudflare Pages Deployment Configuration

In **Cloudflare Dashboard -> Workers & Pages -> `website-alphatails` -> Settings -> Builds & deployments**:
- **Build command:** `npm run build:pages`
- **Build output directory:** `dist`
- **CI CSS staleness check:** `npm run check:css` (also enforced in `.github/workflows/ci.yml`)
