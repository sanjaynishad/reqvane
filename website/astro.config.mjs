import starlight from '@astrojs/starlight'
import { defineConfig } from 'astro/config'

// pages.yml passes SITE_URL and SITE_BASE; GitHub Actions sets GITHUB_REPOSITORY.
const repository = process.env.GITHUB_REPOSITORY
const repoUrl = process.env.REQVANE_REPO ?? (repository && `https://github.com/${repository}`)

export default defineConfig({
  site: process.env.SITE_URL || undefined,
  base: process.env.SITE_BASE || '/',
  trailingSlash: 'always',
  devToolbar: { enabled: false },
  vite: { define: { 'import.meta.env.REQVANE_REPO': JSON.stringify(repoUrl ?? '') } },
  integrations: [
    starlight({
      title: 'Reqvane',
      description: 'Run and test Postman collections in a lightweight desktop app.',
      logo: {
        light: '../assets/brand/wordmark.svg',
        dark: '../assets/brand/wordmark-dark.svg',
        replacesTitle: true,
      },
      favicon: '/favicon.svg',
      social: repoUrl ? [{ icon: 'github', label: 'GitHub', href: repoUrl }] : [],
      ...(repoUrl ? { editLink: { baseUrl: `${repoUrl}/edit/main/website/` } } : {}),
      customCss: ['./src/styles/fonts.css', './src/styles/starlight.css'],
      components: { SocialIcons: './src/components/DocsNav.astro' },
      sidebar: [
        {
          label: 'Start here',
          items: [{ slug: 'docs' }, { slug: 'docs/import' }, { slug: 'docs/requests' }],
        },
        {
          label: 'Guides',
          items: [
            { slug: 'docs/environments' },
            { slug: 'docs/checks-and-scripts' },
            { slug: 'docs/running' },
            { slug: 'docs/linked-files' },
            { slug: 'docs/ai-tools' },
            { slug: 'docs/export' },
          ],
        },
        {
          label: 'Reference',
          items: [
            { slug: 'docs/shortcuts' },
            { slug: 'docs/troubleshooting' },
            { slug: 'security' },
            { slug: 'contributing' },
          ],
        },
      ],
    }),
  ],
})
