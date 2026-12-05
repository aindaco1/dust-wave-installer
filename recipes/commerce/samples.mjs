import { writeFile } from '../files.mjs';
import { yaml } from './config.mjs';

const note = 'Sample content — replace before launch.';
const image = '/assets/images/defaults/mark.svg';
const mark = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 240"><title>Sample studio mark</title><rect width="320" height="240" fill="#ebe7d8"/><circle cx="95" cy="120" r="50" fill="#6958a3"/><path d="M150 170l48-100 48 100z" fill="#b44a36"/></svg>\n';

async function record(root, file, fields) {
  await writeFile(root, file, '---\n' + yaml(fields) + '---\n' + note + '\n');
}

export async function seed(root, id) {
  await writeFile(root, image.slice(1), mark);
  if (id === 'pool') {
    await record(root, '_campaigns/sample-field-journal.md', {
      layout: 'campaign', title: 'Sample field journal', slug: 'sample-field-journal',
      sample: true, test_only: true, start_date: '2026-01-01', goal_deadline: '2099-12-31',
      goal_amount: 500, charged: false, hero_image: image, hero_image_wide: image,
      creator_image: image, creator_name: 'Sample studio', short_blurb: note,
      long_content: [{ type: 'text', body: 'A fictional pocket guide to observing shapes outdoors. ' + note }],
      tiers: [
        { id:'digital', name:'Sample digital guide', price:5, category:'digital', description:note, image },
        { id:'print', name:'Sample printed guide', price:15, category:'physical', limit_total:12, remaining:12, description:note, image },
      ],
      diary_entries: [{ date:'2026-01-01', title:'Sample prototype', body:'The first folded proof is ready.' }],
    });
    return;
  }
  const entries = [
    ['field-notes','Sample field notes','physical',10,{
      inventory_tracking:true, inventory:6, variants:[
        { id:'natural', label:'Natural', sku:'sample-natural', price:10, inventory:3 },
        { id:'violet', label:'Violet', sku:'sample-violet', price:10, inventory:3 },
      ],
    }],
    ['drawing-exercise','Sample drawing exercise','digital',3,{download:{file_key:'samples/drawing-exercise.txt',filename:'drawing-exercise.txt',delivery:'signed_link'}}],
    ['studio-tour','Sample studio tour','ticket',5,{event_details:{starts_at:'2099-04-18T14:00:00Z',venue:'Sample studio',address:'Example venue',ticket_delivery:'qr',ics:true}}],
  ];
  for (const [key,title,type,price,extra] of entries) {
    await record(root, '_products/sample-' + key + '.md', {
      title, product_name:title, name:title, identifier:'sample-' + key, sku:'sample-' + key,
      status:'active', sample:true, public:true, type, fulfillment_type:type, price, image,
      image_alt:'Two abstract studio shapes', store_collection:'catalog', description:note, ...extra,
    });
  }
  await writeFile(root,'starter-assets/drawing-exercise.txt', 'Sample drawing exercise\n\nDraw a circle and triangle using two contrasting colors.\n');
}
