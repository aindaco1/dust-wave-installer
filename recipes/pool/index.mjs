import files from './files.json' with { type:'json' };
import defaults from './defaults.json' with { type:'json' };
import { commerceRecipe } from '../commerce/index.mjs';

export default commerceRecipe({
  id:'pool', name:'Pool', version:'1.2.26', commit:'4d4a689ed0523169a06daf98a33579098c1ca7ec', files, defaults,
});
