/**
 * The code editor (CodeMirror 6) and the terminal (xterm.js) under the production CSP (`style-src 'self'`, no nonce:
 * config/csp.ts), on the e2e build the preview server serves with the real security headers. Both libraries style
 * themselves at run time; tools/vite-plugin-csp-styles moves those styles onto adopted constructed stylesheets.
 * This spec proves it end to end: no `<style>` element, no CSP violation (the `cspViolations` fixture fails any
 * test that provokes one), and the runtime styles really apply (the editor's own layout, the brand's syntax
 * colours, the terminal's theme colours), and both still take input.
 */
import { gallery as copy } from '../../../src/copy/en/gallery.ts';
import { expect, test, type ScenarioFixture } from '../fixtures.ts';
import type { Page } from '@playwright/test';
import { openGallery } from './open.ts';

async function openSection(page: Page, scenario: ScenarioFixture, section: string) {
  const gallery = await openGallery(page, scenario, section);
  return gallery.locator(`[data-gallery-section="${section}"]`);
}

/** The colour a token resolves to on this page (through a probe element, as the browser computes it). */
function tokenColor(page: Page, token: string): Promise<string> {
  return page.evaluate((name) => {
    const probe = document.createElement('span');
    probe.style.color = `var(${name})`;
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, token);
}

test.describe('code surfaces under the production CSP', () => {
  test('the code editor styles itself through adopted sheets, highlights with the brand tokens and takes input', async ({
    page,
    scenario,
    cspViolations,
  }) => {
    const section = await openSection(page, scenario, 'coding-editor');
    const editor = section.locator('.cm-editor').first();
    await expect(editor).toBeVisible();
    // CodeMirror's base theme makes the editor a flex box; unstyled it would be a block.
    await expect(editor).toHaveCSS('display', 'flex');
    // Syntax: the brand's scope classes, coloured exactly like CodeBlock's.
    const keyword = editor.locator('.syn-keyword').first();
    await expect(keyword).toBeVisible();
    await expect(keyword).toHaveCSS('color', await tokenColor(page, '--color-syntax-keyword'));

    const content = section.getByRole('textbox').first();
    await content.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' // typed under CSP');
    await expect(content).toContainText('// typed under CSP');

    const styles = await page.evaluate(() => ({
      elements: document.querySelectorAll('style').length,
      adopted: document.adoptedStyleSheets.length,
    }));
    expect(styles.elements, 'no <style> element: the CSP would block it').toBe(0);
    expect(styles.adopted, 'CodeMirror mounted its styles as a constructed sheet').toBeGreaterThan(0);
    await cspViolations.settle();
    expect(cspViolations.list()).toEqual([]);
  });

  test('the terminal renders themed output and takes input, with no inline style element', async ({
    page,
    scenario,
    cspViolations,
  }) => {
    const section = await openSection(page, scenario, 'coding-terminal');
    const terminal = section.locator('.xterm').first();
    await expect(terminal).toBeVisible();
    const rows = terminal.locator('.xterm-rows');
    await expect(rows).not.toBeEmpty();
    // The DOM renderer's theme rule (an adopted sheet now) sets the rows' colour from the brand's code foreground.
    await expect(rows).toHaveCSS('color', await tokenColor(page, '--color-code-fg'));

    // The sample shell echoes each line typed into it (xterm's input is a named textarea).
    await section.getByRole('textbox', { name: copy.codingTerminal.terminal.label }).focus();
    await page.keyboard.type('csp ok');
    await page.keyboard.press('Enter');
    await expect(rows).toContainText(copy.codingTerminal.terminal.echo.replace('{line}', 'csp ok'));

    const styles = await page.evaluate(() => ({
      elements: document.querySelectorAll('style').length,
      adopted: document.adoptedStyleSheets.length,
    }));
    expect(styles.elements, 'no <style> element: the CSP would block it').toBe(0);
    expect(styles.adopted, 'xterm wrote its theme into constructed sheets').toBeGreaterThan(0);
    await cspViolations.settle();
    expect(cspViolations.list()).toEqual([]);
  });
});
