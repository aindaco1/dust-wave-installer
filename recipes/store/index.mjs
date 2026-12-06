import files from './files.json' with { type:'json' };
import defaults from './defaults.json' with { type:'json' };
import { commerceRecipe } from '../commerce/index.mjs';

const product = { id: 'store', name: 'Store', files, defaults };
const previous = commerceRecipe({ ...product, version: '1.3.13', commit: '550c318b8fe2d3613aeda9736bfa39487877b362' });

export default {
  ...commerceRecipe({ ...product, version: '1.4.0', commit: '1b38e41ed6d0b5d75265d1abb883818bc9c8ded5', platformPin: '99da55e03b43c60c9d6630d485cbb91f229aed77' }),
  previousReleases: [{ ...previous, nativePackSha256: '20392f306c79cc238ff68fbc6f2e489d9032f4e93acab18d0cfbce035a046cfa' }],
};
