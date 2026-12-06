import files from './files.json' with { type:'json' };
import defaults from './defaults.json' with { type:'json' };
import { commerceRecipe } from '../commerce/index.mjs';

const product = { id: 'pool', name: 'Pool', files, defaults };
const previous = commerceRecipe({ ...product, version: '1.2.26', commit: '4d4a689ed0523169a06daf98a33579098c1ca7ec' });

export default {
  ...commerceRecipe({ ...product, version: '1.3.0', commit: '6bf5190b964a00f5a14f122070122d0e72b824be' }),
  previousReleases: [{ ...previous, nativePackSha256: 'eacda3f5bd0e03c64fd7cd6c966ee8759f924bf06cd828b204c3fe9eaae6f6af' }],
};
