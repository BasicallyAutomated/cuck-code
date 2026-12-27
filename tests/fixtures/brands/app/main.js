// Minimal brand-plugin fixture app: imports every virtual module in the same order as src/main.tsx.
import 'virtual:brand-tokens.css';
import 'virtual:brand-fonts';
import { iconUrl, logoUrl } from 'virtual:brand-assets';

document.getElementById('root')?.setAttribute('data-brand-art', `${iconUrl} ${logoUrl}`);
