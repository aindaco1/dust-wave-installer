import { createHash } from 'node:crypto';

const image = (leaf, alt) => ({ src: '/assets/media/' + leaf, alt, caption: '', decorative: false });

export function starterCatalogs(settings) {
  const published = {
    schemaVersion: 1, demo: false,
    profile: {
      name: settings.name, intro: 'Selected work and writing.', bio: [],
      email: '', instagram: '', imdb: '', portrait: '', url: settings.siteUrl,
    },
    entries: [], categories: [], tags: [],
  };
  const catalog = structuredClone(published);
  catalog.demo = true;
  catalog.profile.bio = 'Sample biography. Introduce yourself and the work you make before publishing.';
  catalog.categories.push({ id: 'studies', slug: 'studies', label: 'Studies' });
  const cover = image('sample-tiles.png', 'Blue tiles arranged on a warm yellow ground');
  const detail = image('sample-detail.png', 'A close arrangement of orange and green tiles');
  catalog.entries = [
    { id: 'sample-tile-study', slug: 'sample-tile-study', title: 'Sample project · Tile study',
      kind: 'project', status: 'draft', sample: true, year: 2026, date: '2026-01-15',
      role: '', credits: '', intro: 'Sample content — replace before launch.', cover,
      categories: ['studies'], tags: [], blocks: [
        { type: 'gallery', images: [cover, detail] },
      ] },
    { id: 'sample-studio-note', slug: 'sample-studio-note', title: 'Sample writing · A studio note',
      kind: 'post', status: 'draft', sample: true, year: 2026, date: '2026-01-16',
      role: '', credits: '', intro: 'A sample writing entry.', cover: { src: '', alt: '', caption: '' },
      categories: [], tags: [], blocks: [
        { type: 'text', body: 'Sample content — replace before launch. Use this space for an essay or a note about your process.' },
      ] },
  ];
  const text = JSON.stringify(published, null, 2) + '\n';
  const basePublishedRevision = createHash('sha1')
    .update('blob ' + Buffer.byteLength(text) + '\0').update(text).digest('hex');
  return { published: text, draft: { catalog, basePublishedRevision } };
}
