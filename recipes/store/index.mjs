import files from './files.json' with { type:'json' };
import defaults from './defaults.json' with { type:'json' };
import { commerceRecipe } from '../commerce/index.mjs';

export default commerceRecipe({
  id:'store', name:'Store', version:'1.3.13', commit:'550c318b8fe2d3613aeda9736bfa39487877b362', files, defaults,
});
