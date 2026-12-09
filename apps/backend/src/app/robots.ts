import type { MetadataRoute } from 'next';

const siteUrl = (process.env.NEXT_PUBLIC_APP_URL || 'https://feasibilityadvisor.pk').replace(/\/$/, '');

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: [
          '/admin',
          '/admin/',
          '/account',
          '/account/',
          '/api',
          '/api/',
          '/auth',
          '/auth/',
          '/login',
          '/login/',
          '/reset-password',
          '/reset-password/',
          '/update-password',
          '/update-password/',
          '/wizard',
          '/wizard/',
          '/projects',
          '/projects/',
        ],
      },
    ],
    sitemap: `${siteUrl}/sitemap.xml`,
    host: siteUrl,
  };
}
