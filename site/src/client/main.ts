/**
 * The site module: the brand's tokens and fonts, the site's styles, and the two behaviours that need script (the
 * theme toggle, the search results). Every page's content renders without it.
 */
import 'virtual:site-tokens.css';
import 'virtual:site-fonts';
import '../styles/base.css';
import '../styles/layout.css';
import '../styles/components.css';
import '../styles/docs.css';
import { initSearch } from './search.ts';
import { initThemeToggle } from './theme.ts';

initThemeToggle();
void initSearch();
