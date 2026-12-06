import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { copyFiles, writeFile } from '../files.mjs';
import { siteConfig, workerConfig, yaml } from './config.mjs';
import { seed } from './samples.mjs';
import { neutralFollowup } from './followup.mjs';

const template = new URL('./templates/', import.meta.url);
const originalPlatformPin = 'fc1362794c8ee244aa1d912658ecbc7f8246ec71';
const jekyllPin = '351281a5aec60fa85653a3d23391e66fb860aae6';
const binary = /\.(?:woff2|bin)$/;
const placeholder = '/assets/images/defaults/mark.svg';

function neutralSource(file, text) {
  if (file === 'LICENSE' || file === '.gitmodules' || file.endsWith('LICENSE.inter.txt') || file.endsWith('LICENSE-Inter.txt')) return text;
  let value = neutralFollowup(file,text)
    .replaceAll(/https:\/\/(?:pool|shop)\.dustwave\.xyz/g, 'https://site.invalid')
    .replaceAll(/https:\/\/(?:pledge|checkout)\.dustwave\.xyz/g, 'https://worker.invalid')
    .replaceAll(/\b[A-Z0-9._+-]+@(?:[a-z]+\.)?dustwave\.xyz/gi, 'owner@example.invalid')
    .replaceAll(/(?:pool|shop)\.dustwave\.xyz/g, 'site.invalid')
    .replaceAll("'aindaco1'", "''")
    .replaceAll(/\/assets\/(?:images\/(?:defaults\/(?:dust-wave-square|favicon)\.png|logo\.svg)|icons\/favicon\.png)/g, placeholder)
    .replaceAll(/gambado-sans-(?:regular|forte)\.bin/g, 'inter-roman.bin')
    .replaceAll(/Gambado Sans Forte, Gambado Sans, Inter|Gambado Sans|gambado-sans/g, 'Inter')
    .replaceAll(/hand-relations/g, 'sample-field-journal')
    .replaceAll(/Fronteras T-Shirt/g, 'Sample field notes')
    .replaceAll(/'dustwave'|"dustwave"/g, "'catalog'")
    .replaceAll(/Dust Wave merch, prints, tickets, downloads, and event registration\./g, 'Browse the shop.')
    .replaceAll(/Mercancía, impresiones, boletos, descargas y registro para eventos de Dust Wave\./g, 'Explora la tienda.')
    .replaceAll(/Dust Wave/g, 'Independent studio')
    .replaceAll('87120','00000');
  if (file === 'worker/src/index.js') {
    value = value.replace(/function (admin(?:Store)?PreviewFontHead)\(\) \{[\s\S]*?\n\}/, "function $1() { return ''; }")
      .replace("if (path.startsWith('/test/') && getAppMode(env) !== 'test')", "if (path.startsWith('/test/'))");
  }
  if (file === '_includes/share-platform-icon.html') {
    value = value.split('\n').filter(line => !line.includes('icon_image_path')).join('\n');
  }
  if (file === 'assets/main.scss') value += '\n.campaign-share__icon-wrap .campaign-share__icon { display: block; }\n';
  if (file === '_includes/cart-runtime-head.html') {
    value = value.split('\n').filter(line => !line.includes('typekit.net')).join('\n');
  }
  if (file.startsWith('_layouts/') && value.includes('<body')) {
    value = value.replace(/<body\b[^>]*>/, "$&\n{% if site.starter_sample %}<p role=\"note\">{{ site.description | escape }}</p>{% endif %}");
  }
  if (/(?:[a-z0-9-]+\.)?dustwave\.xyz|jogo\.workers\.dev|hoj2yet|\b(?:pk_live|sk_live|rk_live)_[A-Za-z0-9]{10,}|0x4AAAA|buy\.stripe\.com|709 Haines|alonso@|Barela|Fronteras T-Shirt|sexpot/i.test(value)) {
    throw new Error('Unreviewed upstream customization in ' + file);
  }
  return value;
}

export function commerceRecipe({id, name, version, commit, files, defaults, platformPin = originalPlatformPin}) {
  const url = 'https://github.com/aindaco1/' + id + '.git';
  const recipe = {
    id, name, version, source: {url, commit},
    sparse: files.map(file => '/' + file),
    gitlinks: {
      'shared/dust-wave-platform': { url:'https://github.com/aindaco1/dust-wave-platform.git', commit:platformPin },
      'shared/dust-wave-jekyll-template': { url:'https://github.com/aindaco1/dust-wave-jekyll-template.git', commit:jekyllPin },
    },
    content(file) {
      const roots = id === 'pool' ? '(?:_campaigns|_campaign_drafts)' : '_products';
      if (file.split('/').some(part => !part || part === '.' || part === '..')) return false;
      return new RegExp('^' + roots + '/[a-zA-Z0-9_-]+\\.md$').test(file)
        || /^(?:es\/)?terms\.md$/.test(file)
        || (id === 'pool' && /^(?:es\/)?(?:about|creator-campaign-checklist)\.md$/.test(file))
        || (id === 'store' && file === 'starter-assets/drawing-exercise.txt')
        || /^assets\/(?:images|audio|videos)\/(?:products|campaigns|uploads|add-ons|campaign-add-ons|defaults)\/[a-zA-Z0-9_./-]+\.(?:png|webp|jpe?g|gif|avif|mp3|wav|m4a|ogg|flac|mp4|m4v|mov|webm)$/i.test(file);
    },
    configuration(settings) {
      const site = siteConfig(recipe, settings, defaults);
      site.starter_sample = true;
      return {
        '_config.yml': yaml(site),
        'worker/wrangler.jsonc': JSON.stringify(workerConfig(recipe, settings), null, 2) + '\n',
      };
    },
    async materialize({sourceDir,targetDir,settings}) {
      const copy = files.filter(file => binary.test(file) || ['.gitmodules','LICENSE','Gemfile.lock','worker/package-lock.json'].includes(file));
      await copyFiles(sourceDir,targetDir,copy);
      for (const file of files.filter(file => !copy.includes(file))) {
        const raw = await readFile(path.join(sourceDir,file), 'utf8');
        if (file === 'scripts/sync-worker-config.rb') {
          const methods = ['format_decimal','format_int','csv_value','admin_users_json','build_mirror_values'].map(name => {
            const match = raw.match(new RegExp('^def ' + name + '\\([^]*?^end$', 'm'));
            if (!match) throw new Error('Upstream configuration mapping changed: ' + name);
            return match[0];
          });
          const adapter = await readFile(new URL('worker-config.rb',template),'utf8');
          await writeFile(targetDir,file, "require 'yaml'\nrequire 'json'\nrequire 'date'\n" + methods.join('\n\n') + '\n' + adapter);
        } else {
          const source = neutralSource(file,raw);
          await writeFile(targetDir,file, file === '.gitignore' ? source + '\nworker/wrangler.deploy.json\nworker/src/generated/\n' : source);
        }
      }
      for (const [file, value] of Object.entries(recipe.configuration(settings))) {
        await writeFile(targetDir, file, value);
      }
      const worker = JSON.parse(await readFile(path.join(sourceDir,'worker/package.json'),'utf8'));
      worker.scripts = { dev:'wrangler dev --config wrangler.deploy.json', deploy:'wrangler deploy --config wrangler.deploy.json', check:'wrangler deploy --config wrangler.deploy.json --dry-run' };
      await writeFile(targetDir,'worker/package.json',JSON.stringify(worker,null,2) + '\n');
      for (const [from,to] of Object.entries({
        'stage-site.mjs':'scripts/stage-site.mjs', 'worker-entry.mjs':'worker/entry.mjs', 'prepare-worker.mjs':'scripts/prepare-worker.mjs',
        'media-optimization.yml':'.github/workflows/media-optimization.yml', 'deploy.yml':'.github/workflows/deploy.yml', 'worker.yml':'.github/workflows/worker.yml', 'README.md':'README.md',
      })) {
        let content = await readFile(new URL(from,template),'utf8');
        if (from === 'worker-entry.mjs') {
          const entry = files.includes('worker/build-entry.mjs') ? './.wrangler/pool-entry.mjs' : './src/index.js';
          content = content.replaceAll('__PRODUCT_ENTRY__', entry);
        }
        await writeFile(targetDir,to,content);
      }
      await writeFile(targetDir,'terms.md','---\nlayout: default\npermalink: /terms/\n---\n# Sample terms\n\nReplace this page with your policies before launch.\n');
      await writeFile(targetDir,'es/terms.md','---\nlayout: default\nlang: es\npermalink: /es/terms/\n---\n# Condiciones de muestra\n\nReemplace esta página antes del lanzamiento.\n');
      if (id === 'pool') {
        for (const [key,title] of Object.entries({'about':'About this project','creator-campaign-checklist':'Creator checklist'})) {
          await writeFile(targetDir,key + '.md','---\nlayout: default\npermalink: /' + key + '/\n---\n# ' + title + '\n\nSample content — replace before launch.\n');
          await writeFile(targetDir,'es/' + key + '.md','---\nlayout: default\nlang: es\npermalink: /es/' + key + '/\n---\nContenido de muestra. Reemplácelo antes del lanzamiento.\n');
        }
      }
      await seed(targetDir,id);
    }
  };
  return recipe;
}
