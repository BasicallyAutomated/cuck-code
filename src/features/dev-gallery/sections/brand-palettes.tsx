/**
 * The "Brand palettes: charts and code" gallery section: the chart palette in slot order (each slot in light and
 * dark with its contrast pairs on the chart surfaces), and every syntax-highlighting scope painted in its own colour
 * on the code background in both schemes, with a highlighted sample and each scope's contrast. Read from the active
 * brand (brand-shared.tsx). Specimens go above the anchor.
 */
import { t } from '../../../copy/index.ts';
import {
  CodeBlock,
  ContrastList,
  Disclosure,
  Grid,
  SchemeScope,
  Stack,
  Text,
  TokenScale,
  type ContrastItem,
} from '@cuckcode/ui';
import { GallerySection, Specimen } from '../GallerySection.tsx';
import {
  CHART_SERIES,
  chartRef,
  chartToken,
  echoedRole,
  pairOf,
  SCHEMES,
  SYNTAX_SCOPES,
  syntaxClass,
  syntaxRef,
  type Scheme,
} from '../brand-data.ts';
import { shortSample } from '../code-sample.tsx';
import { schemeLabel, useBrandView, type BrandView } from '../brand-view.ts';
import { SchemePair } from './brand-shared.tsx';

function ChartPalette({ view }: { readonly view: BrandView }) {
  return (
    <TokenScale
      label={t('gallery.brandPalettes.chartCaption')}
      items={CHART_SERIES.map((slot) => {
        const value = view.brand.color.chart[slot];
        const echo = echoedRole(value);
        return {
          id: slot,
          title: t('gallery.brandPalettes.slot', { slot }),
          token: chartToken(slot),
          ...(echo === undefined ? {} : { note: t('gallery.brand.echo', { role: echo }) }),
          children: (
            <SchemePair
              token={chartToken(slot)}
              valueOf={(scheme) => pairOf(view.brand, value)[scheme]}
              contrastRef={chartRef(slot)}
              view={view}
            />
          ),
        };
      })}
    />
  );
}

/** Every scope's name, one per line, in that scope's colour: the legend of the brand's code colours. */
const SCOPES_CODE = SYNTAX_SCOPES.join('\n');
const scopeLines = SYNTAX_SCOPES.flatMap((scope, index) => [
  <span key={scope} className={syntaxClass(scope)}>
    {scope}
  </span>,
  index < SYNTAX_SCOPES.length - 1 ? '\n' : '',
]);

function SyntaxScheme({ scheme, view }: { readonly scheme: Scheme; readonly view: BrandView }) {
  const pairs: ContrastItem[] = SYNTAX_SCOPES.flatMap((scope) => view.contrast.pairsFor(syntaxRef(scope), scheme));
  return (
    <SchemeScope scheme={scheme} label={schemeLabel(scheme)}>
      <Stack gap="2">
        <Text size="xs" weight="semibold" tone="muted">
          {schemeLabel(scheme)}
        </Text>
        <CodeBlock
          language={t('gallery.brandPalettes.scopesLanguage')}
          code={SCOPES_CODE}
          collapsedLines={SYNTAX_SCOPES.length}
        >
          {scopeLines}
        </CodeBlock>
        <Disclosure
          lazy
          showLabel={t('gallery.brandPalettes.showPairs', { count: SYNTAX_SCOPES.length })}
          hideLabel={t('gallery.brandPalettes.hidePairs')}
        >
          <ContrastList label={t('gallery.brandPalettes.pairs', { scheme: schemeLabel(scheme) })} items={pairs} />
        </Disclosure>
      </Stack>
    </SchemeScope>
  );
}

function SyntaxSample() {
  const sample = shortSample();
  return (
    <Grid minColumn="md" gap="2">
      {SCHEMES.map((scheme) => (
        <SchemeScope key={scheme} scheme={scheme} label={schemeLabel(scheme)}>
          <CodeBlock language={t('gallery.code.language')} code={sample.code}>
            {sample.highlighted}
          </CodeBlock>
        </SchemeScope>
      ))}
    </Grid>
  );
}

export function BrandPalettesSection() {
  const view = useBrandView();
  return (
    <GallerySection name="brand-palettes" title={t('gallery.brandPalettes.title')}>
      <Specimen caption={t('gallery.brandPalettes.chartCaption')}>
        <Text as="p" size="sm" tone="muted">
          {t('gallery.brandPalettes.chartNote')}
        </Text>
        <ChartPalette view={view} />
      </Specimen>
      <Specimen caption={t('gallery.brandPalettes.syntaxCaption')}>
        <Text as="p" size="sm" tone="muted">
          {t('gallery.brandPalettes.syntaxNote')}
        </Text>
        <Grid minColumn="md" gap="2">
          {SCHEMES.map((scheme) => (
            <SyntaxScheme key={scheme} scheme={scheme} view={view} />
          ))}
        </Grid>
      </Specimen>
      <Specimen caption={t('gallery.brandPalettes.sampleCaption')}>
        <SyntaxSample />
      </Specimen>
      {/* @gen:specimens:brand-palettes */}
    </GallerySection>
  );
}
