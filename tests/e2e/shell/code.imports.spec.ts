/**
 * The import screen's walk (A2d.1, A2d.3, A2d.7, A2d.8): the job at /code?import=<id> in its four states, on a desktop
 * and a phone, with axe; then the landed project's secrets, analysis and report (a section accepted, one dropped) and
 * "Import again"; and the form's blocks step (every AI vendor, a domain, every registry), whose choice reaches the job
 * and keeps the analysis off with its reason. Against the mock backend; the server half is
 * scripts/verify/project-import.ts.
 */
import { paths } from '../../../src/app/route-paths.ts';
import { AI_VENDOR_IDS } from '../../../src/api/contract/index.ts';
import { CODE_IMPORT_NEW, CODE_IMPORT_PARAM } from '../../../src/features/code/params.ts';
import { SAMPLE_IMPORT_JOB } from '../../../src/mocks/imports.mock.ts';
import { expect, test } from '../fixtures.ts';
import { en, featureEnabled, fill, STATES } from './support.ts';

const copy = en.code.imports;
const url = (mock: string): string =>
  `${paths.route('code')}?${new URLSearchParams({ [CODE_IMPORT_PARAM]: SAMPLE_IMPORT_JOB.id, mock }).toString()}`;

test.describe('code · imports', () => {
  test.skip(!featureEnabled('code'), 'the code feature is disabled in config/features.ts');

  for (const state of STATES) {
    test(`job · ${state}`, async ({ page, scenario, a11y, cspViolations }, info) => {
      await scenario.gotoPath(url(`getCodeImport:${state}`));
      const region = page.getByRole('region', { name: copy.regionLabel, exact: true });
      await expect(region).toHaveAttribute('aria-busy', state === 'loading' ? 'true' : 'false', { timeout: 15_000 });
      if (state === 'error') await expect(region.getByRole('alert').first()).toContainText(copy.job.errorTitle);
      if (state === 'empty') await expect(region.getByText(copy.job.emptyTitle)).toBeVisible();
      if (state === 'populated') {
        await expect(region.getByRole('listitem', { name: 'storefront' })).toBeVisible();
        await expect(region.getByRole('listitem', { name: 'billing-api' }).getByRole('progressbar')).toBeVisible();
      }
      await cspViolations.ignoringScreenshotArtifacts(() =>
        page.screenshot({ path: info.outputPath(`import-${state}.png`), fullPage: true }),
      );
      if (state !== 'loading') await a11y.expectNoViolations();
    });
  }

  test('report: secrets, analysis, a section accepted and one dropped, then import again', async ({
    page,
    scenario,
    a11y,
    cspViolations,
  }, info) => {
    await scenario.gotoPath(url('populated'));
    const landed = page.getByRole('listitem', { name: 'storefront' });
    await expect(landed).toBeVisible({ timeout: 15_000 });
    await expect(landed.getByText(copy.job.historyImported)).toBeVisible();
    await expect(
      landed.getByText(fill(copy.job.secrets.item, { name: 'GITHUB_TOKEN', foundAt: 'scripts/release.ts:14' })),
    ).toBeVisible();
    await landed.getByRole('button', { name: copy.job.analysis.title }).click();
    await expect(landed.getByText(copy.job.analysis.role.architect)).toBeVisible();
    await landed.getByRole('button', { name: copy.report.title }).click();
    const memories = landed.getByRole('listitem', { name: copy.report.section.memories });
    await expect(memories).toBeVisible();
    await memories.getByRole('checkbox', { name: fill(copy.report.include, { title: 'preference' }) }).click();
    await memories.getByRole('button', { name: copy.report.accept }).click();
    await expect(memories.getByText(copy.report.decision.accepted)).toBeVisible();
    const hooks = landed.getByRole('listitem', { name: copy.report.section.hooks });
    await hooks.getByRole('button', { name: copy.report.drop }).click();
    await expect(hooks.getByText(copy.report.decision.dropped)).toBeVisible();
    await cspViolations.ignoringScreenshotArtifacts(() =>
      page.screenshot({ path: info.outputPath('import-report.png'), fullPage: true }),
    );
    await a11y.expectNoViolations();
    await landed.getByRole('button', { name: copy.job.reimport.open }).click();
    await landed.getByRole('radio', { name: new RegExp(copy.form.git) }).check();
    await landed
      .getByRole('textbox', { name: new RegExp(`^${copy.form.url}`) })
      .fill('https://git.example.com/acme/storefront.git');
    await landed.getByRole('button', { name: copy.job.reimport.submit }).click();
    await expect(page).toHaveURL(new RegExp(`${CODE_IMPORT_PARAM}=(?!${SAMPLE_IMPORT_JOB.id})`));
    await cspViolations.ignoringScreenshotArtifacts(() =>
      page.screenshot({ path: info.outputPath('import-again.png'), fullPage: true }),
    );
  });

  test('form: the blocks step, chosen before any AI runs, reaches the job', async ({
    page,
    scenario,
    a11y,
    cspViolations,
  }, info) => {
    await scenario.gotoPath(
      `${paths.route('code')}?${new URLSearchParams({ [CODE_IMPORT_PARAM]: CODE_IMPORT_NEW }).toString()}`,
    );
    const blocks = copy.blocks;
    await page.getByRole('textbox', { name: new RegExp(`^${copy.form.name}`) }).fill('vault');
    await page.getByRole('radio', { name: new RegExp(copy.form.git) }).check();
    await page
      .getByRole('textbox', { name: new RegExp(`^${copy.form.url}`) })
      .fill('https://git.example.com/acme/vault.git');
    await expect(page.getByText(blocks.none)).toBeVisible({ timeout: 15_000 });
    const vendors = page.getByRole('group', { name: blocks.vendors });
    for (const vendor of AI_VENDOR_IDS) {
      await vendors.getByRole('checkbox', { name: en.code.dataTrail.vendors[vendor] }).check();
    }
    await page.getByRole('checkbox', { name: blocks.webSearch }).check();
    // A domain outside the grammar is said, and the import does not start.
    const domains = page.getByRole('textbox', { name: new RegExp(`^${blocks.domains}`) });
    await domains.fill('example.org not_a_domain');
    await expect(page.getByText(fill(blocks.domainsInvalid, { value: 'not_a_domain' }))).toBeVisible();
    await page.getByRole('button', { name: copy.form.submit }).click();
    await expect(page).toHaveURL(new RegExp(`${CODE_IMPORT_PARAM}=${CODE_IMPORT_NEW}`));
    await domains.fill('example.org');
    await page.getByRole('checkbox', { name: blocks.everyRegistry }).check();
    await expect(page.getByRole('textbox', { name: new RegExp(`^${blocks.registries}`) })).toHaveCount(0);
    await expect(page.getByText(fill(blocks.summary, { count: AI_VENDOR_IDS.length + 3 }))).toBeVisible();
    await cspViolations.ignoringScreenshotArtifacts(() =>
      page.screenshot({ path: info.outputPath('import-blocks.png'), fullPage: true }),
    );
    await a11y.expectNoViolations();
    await page.getByRole('button', { name: copy.form.submit }).click();
    await expect(page).toHaveURL(new RegExp(`${CODE_IMPORT_PARAM}=(?!${CODE_IMPORT_NEW})`));
    const landed = page.getByRole('listitem', { name: 'vault' });
    await expect(landed).toBeVisible({ timeout: 15_000 });
    const vendorLabel = fill(en.code.dataTrail.blockLabel, {
      kind: en.code.dataTrail.kinds['ai-vendor'],
      value: en.code.dataTrail.vendors.anthropic,
    });
    await expect(landed.getByText(vendorLabel, { exact: false })).toBeVisible();
    await landed.getByRole('button', { name: copy.job.analysis.title }).click();
    await expect(landed.getByText(copy.job.analysis.offBlocked)).toBeVisible();
    await expect(landed.getByText('anthropic is blocked for this project.', { exact: false })).toBeVisible();
    await cspViolations.ignoringScreenshotArtifacts(() =>
      page.screenshot({ path: info.outputPath('import-blocked-job.png'), fullPage: true }),
    );
    await a11y.expectNoViolations();
  });
});
